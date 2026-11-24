/* Menswear Index — market prices and the deal score (shared by background, content script and results page).
 *
 * Every Vinted listing the extension sees is saved in the extension's IndexedDB (database mi-market): brand,
 * category (read from the title), condition, item price and the price with Vinted's buyer-protection fee.
 * From that history the background builds a "typical price" for each brand and category (the median total),
 * and for each tier and category as a fallback, and publishes them to storage (mi-market-stats).
 *
 * Deal score = brand score + a price adjustment + a condition adjustment.
 *   total    = item + buyer protection + postage estimate (the price you actually pay)
 *   typical  = the brand's median total in that category, blended with its tier's median while the brand
 *              has few listings there (weights: n listings vs PRIOR_WEIGHT), in log space
 *   price    = 17 × ln(typical ÷ total), at most ±15: half price adds ~12, double price takes ~12 away
 *              scaled down while the history is thin
 *   at exactly the typical price, in very good condition, the deal score equals the brand score
 */
(() => {
  if (globalThis.MIMarket) return;

  const DB_NAME = 'mi-market';
  const STORE = 'listings';
  const STATS_KEY = 'mi-market-stats';
  const WINDOW_DAYS = 180; // prices older than this don't count towards typical prices
  const KEEP_DAYS = 365; // and are deleted after this
  const MIN_BRAND = 3; // listings of a brand in a category before its own median counts on its own
  const MIN_TIER = 8; // listings of a tier in a category before it can stand in for the brand
  const PRIOR_WEIGHT = 6; // how many listings the tier median is worth when blended with the brand's
  const PRICE_RATE = 17;
  const PRICE_CAP = 15;
  const FULL_CONFIDENCE = 12; // brand listings (or 4× as many tier listings) for the full price effect
  const DEFAULT_POSTAGE = { GBP: 2.99, EUR: 3.5, USD: 5, PLN: 12 };

  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const round1 = (n) => Math.round(n * 10) / 10;
  const round2 = (n) => Math.round(n * 100) / 100;
  const fold = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/['’`.]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  /* ---------- categories, read from the listing title ---------- */
  // Checked in order: the first match wins, so "suit jacket" is tailoring, "polo shirt" a polo, "denim jacket" outerwear.
  const CATEGORIES = [
    ['footwear', 'Footwear', /\b(shoes?|boots?|trainers?|sneakers?|loafers?|brogues?|derbys?|derbies|sandals?|slippers?|moccasins?|espadrilles?|mules|chaussures|baskets|schuhe|stiefel|scarpe|stivali|zapatillas|zapatos|botas|buty)\b/],
    ['bags', 'Bags', /\b(bags?|backpacks?|rucksacks?|totes?|holdalls?|duffle bag|briefcases?|satchels?|messenger|sac|tasche|rucksack|borsa|zaino|mochila|bolso)\b/],
    ['accessories', 'Accessories', /\b(hats?|caps?|beanies?|scarf|scarves|gloves?|belts?|ties|bow tie|wallets?|sunglasses|socks|cufflinks|bucket hat|snood|bonnet|casquette|mütze|cappello|gorra|cintura|ceinture|gürtel)\b/],
    ['tailoring', 'Tailoring', /\b(blazers?|suits?|sports? jacket|sport coat|dinner jacket|tuxedo|waistcoat|morning coat|costume|anzug|sakko|completo|traje|garnitur)\b/],
    ['outerwear', 'Outerwear', /\b(jackets?|coats?|parkas?|anoraks?|gilets?|bombers?|puffers?|fleeces?|windbreakers?|windcheaters?|trench|macs?|raincoats?|blousons?|harrington|smocks?|shell|overcoat|peacoat|duffle|veste|manteau|doudoune|jacke|mantel|giacca|giubbotto|cappotto|piumino|chaqueta|abrigo|cazadora|kurtka|płaszcz)\b/],
    ['knitwear', 'Knitwear', /\b(knit|knitted|knitwear|jumpers?|sweaters?|cardigans?|pullovers?|merino|cashmere|lambswool|turtleneck|roll neck|rollneck|crew neck jumper|pull|strick|pullover|maglione|maglia|cardigan|jersey de punto|sweter)\b/],
    ['sweats', 'Sweatshirts', /\b(sweatshirts?|hoodies?|hooded|hoody|crewneck sweat|zip up|quarter zip|sweat|sudadera|felpa|kapuzenpullover|bluza)\b/],
    ['polos', 'Polos', /\b(polo shirts?|polos?)\b/],
    ['tees', 'T-shirts', /\b(t ?shirts?|tees?|tshirts?|long sleeve top|vest top|tank top|camiseta|maglietta|koszulka)\b/],
    ['shirts', 'Shirts', /\b(shirts?|overshirts?|oxford|flannel|chemise|hemd|camicia|camisa|koszula)\b/],
    ['jeans', 'Jeans', /\b(jeans|denim|selvedge|jean|vaqueros|dżinsy)\b/],
    ['trousers', 'Trousers', /\b(trousers|chinos?|pants|slacks|joggers|cargos?|cords|corduroys|corduroy trousers|track pants|pantalon|pantalons|hose|pantaloni|pantalones|spodnie)\b/],
    ['shorts', 'Shorts', /\b(shorts|swim shorts|trunks|bermuda|bermudas)\b/],
  ];
  const CATEGORY_LABEL = Object.fromEntries([...CATEGORIES.map(([id, label]) => [id, label]), ['other', 'Other']]);

  /** The listing's category, from its title with the brand name taken out ("Polo Ralph Lauren shirt" is a shirt). */
  function categorise(title, brandName) {
    let t = ` ${fold(title)} `;
    const b = fold(brandName);
    if (b) t = t.replace(` ${b} `, ' ');
    for (const [id, , re] of CATEGORIES) if (re.test(t)) return id;
    return 'other';
  }

  /* ---------- condition ---------- */
  const CONDITION = [
    ['nwt', 3, /new with tags|neuf avec etiquette|neu mit etikett|nuovo con cartellino|nuevo con etiquetas|nowy z metk/],
    ['nwot', 2, /new without tags|neuf sans etiquette|neu ohne etikett|nuovo senza cartellino|nuevo sin etiquetas|nowy bez metk/],
    ['vgood', 0, /very good|tres bon|sehr gut|ottime|muy bueno|bardzo dobry/],
    ['good', -2, /good|bon etat|gut|buone|bueno|dobry/],
    ['fair', -5, /satisfactory|satisfaisant|zufriedenstellend|discrete|aceptable|zadowalaj/],
  ];
  const conditionOf = (text) => {
    const t = fold(text);
    return CONDITION.find(([, , re]) => re.test(t)) ?? null;
  };

  /* ---------- prices ---------- */
  // Vinted's buyer-protection fee where the listing doesn't show the total: a fixed 0.70 plus 5% of the price
  const protectionFee = (price) => round2(0.7 + 0.05 * price);
  /** Price including buyer protection: the listing's own figure when it has one, else the fee estimate. */
  const withFeeOf = (item) => (item.total > item.price ? item.total : item.price > 0 ? round2(item.price + protectionFee(item.price)) : NaN);
  const postageFor = (currency, settings) => {
    const p = settings?.postage;
    if (typeof p === 'number' && p >= 0) return p;
    if (p && typeof p === 'object' && typeof p[currency] === 'number') return p[currency];
    return DEFAULT_POSTAGE[currency] ?? 0;
  };
  const brandKeyOf = (brandId, brandName) => (brandId ? `id:${brandId}` : `raw:${fold(brandName) || '-'}`);

  /** The record saved for a listing. */
  function observation(item, now = Date.now()) {
    const withFee = withFeeOf(item);
    if (!item.id || !(withFee > 0)) return null;
    return {
      id: String(item.id),
      brandId: item.brandId || null,
      brandName: item.brandName || '',
      brandKey: brandKeyOf(item.brandId, item.brandName),
      title: (item.title || '').slice(0, 120),
      cat: item.cat || categorise(item.title, item.brandName),
      cond: conditionOf(item.condition)?.[0] ?? null,
      price: item.price,
      withFee,
      currency: item.currency || '',
      seenAt: now,
    };
  }

  /* ---------- IndexedDB (extension origin) ---------- */
  let dbp = null;
  function openDb() {
    dbp ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('seenAt', 'seenAt');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }
  const done = (tx) => new Promise((resolve, reject) => ((tx.oncomplete = resolve), (tx.onerror = tx.onabort = () => reject(tx.error))));

  /** Save listings, keeping when each was first seen; a re-seen listing takes its latest price. */
  async function saveObservations(rows) {
    if (!rows.length) return 0;
    const db = await openDb();
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    for (const row of rows) {
      const get = store.get(row.id);
      get.onsuccess = () => store.put({ ...row, firstSeen: get.result?.firstSeen ?? row.seenAt });
    }
    await done(tx);
    return rows.length;
  }

  async function allObservations() {
    const db = await openDb();
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).getAll();
    await done(tx);
    return req.result;
  }

  async function pruneObservations(days = KEEP_DAYS) {
    const db = await openDb();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).index('seenAt').openCursor(IDBKeyRange.upperBound(Date.now() - days * 864e5)).onsuccess = (e) => {
      const c = e.target.result;
      if (c) {
        c.delete();
        c.continue();
      }
    };
    await done(tx);
  }

  /* ---------- typical prices ---------- */
  const median = (xs) => {
    const s = xs.slice().sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };

  /** Median price-with-fee and count per brand+category, tier+category and category, per currency. */
  function buildStats(rows, tierOf) {
    const cutoff = Date.now() - WINDOW_DAYS * 864e5;
    const groups = { b: new Map(), t: new Map(), c: new Map() };
    const push = (m, k, v) => (m.has(k) ? m.get(k).push(v) : m.set(k, [v]));
    let count = 0;
    for (const r of rows) {
      if (!(r.withFee > 0) || r.seenAt < cutoff) continue;
      count++;
      const cur = r.currency || '?';
      push(groups.b, `${cur}|${r.brandKey}|${r.cat}`, r.withFee);
      const tier = r.brandId ? tierOf(r.brandId) : null;
      if (tier) push(groups.t, `${cur}|${tier}|${r.cat}`, r.withFee);
      push(groups.c, `${cur}|${r.cat}`, r.withFee);
    }
    const out = (m) => Object.fromEntries([...m].map(([k, v]) => [k, [round2(median(v)), v.length]]));
    return { v: 1, builtAt: Date.now(), count, windowDays: WINDOW_DAYS, b: out(groups.b), t: out(groups.t), c: out(groups.c) };
  }

  /* ---------- the deal score ---------- */
  /**
   * listing: { score, tier, brandId, brandName, title, condition, cat?, price, total?, currency }
   * Returns { deal, total, typical, n, nTier, basis, priceAdj, condAdj, cat } or null when there isn't enough history.
   */
  function dealFor(listing, stats, settings) {
    if (listing.score == null || !stats) return null;
    const withFee = withFeeOf(listing);
    if (!(withFee > 0)) return null;
    const cur = listing.currency || '?';
    const cat = listing.cat || categorise(listing.title, listing.brandName);
    const postage = postageFor(cur, settings);
    const B = stats.b[`${cur}|${brandKeyOf(listing.brandId, listing.brandName)}|${cat}`];
    const T = listing.tier ? stats.t[`${cur}|${listing.tier}|${cat}`] : null;
    const n = B?.[1] ?? 0;
    const nTier = T?.[1] ?? 0;
    if (n < MIN_BRAND && nTier < MIN_TIER) return null;
    const lnB = n ? Math.log(B[0] + postage) : 0;
    const lnT = nTier >= MIN_TIER ? Math.log(T[0] + postage) : null;
    const typical = Math.exp(lnT == null ? lnB : n ? (n * lnB + PRIOR_WEIGHT * lnT) / (n + PRIOR_WEIGHT) : lnT);
    const total = round2(withFee + postage);
    const confidence = clamp((n + nTier / 4) / FULL_CONFIDENCE, 0.3, 1);
    const priceAdj = clamp(PRICE_RATE * Math.log(typical / total), -PRICE_CAP, PRICE_CAP) * confidence;
    const condAdj = conditionOf(listing.condition)?.[1] ?? 0;
    return {
      deal: round1(clamp(listing.score + priceAdj + condAdj, 0, 100)),
      total,
      typical: round2(typical),
      n,
      nTier,
      basis: n >= MIN_BRAND ? (lnT != null && n < 3 * PRIOR_WEIGHT ? 'brand+tier' : 'brand') : 'tier',
      priceAdj: round1(priceAdj),
      condAdj,
      cat,
    };
  }

  globalThis.MIMarket = {
    STATS_KEY,
    CATEGORY_LABEL,
    DEFAULT_POSTAGE,
    categorise,
    conditionOf,
    protectionFee,
    withFeeOf,
    postageFor,
    brandKeyOf,
    observation,
    saveObservations,
    allObservations,
    pruneObservations,
    buildStats,
    dealFor,
  };
})();
