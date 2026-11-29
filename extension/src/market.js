/* Menswear Index — market prices and the deal score (shared by background, content script and results page).
 *
 * Every Vinted listing the extension sees is saved in the extension's IndexedDB (database mi-market): the Vinted
 * country site it was seen on (vinted.co.uk, vinted.fr, …: each is its own market, and their histories never mix), brand,
 * category (read from the title, or from the search it was found in), condition, item price and the price with
 * Vinted's buyer-protection fee. From that history the background builds a "typical price" for each brand in
 * each category (the median total): about 30 categories, so a brand's T-shirts, denim jackets, parkas, boots and
 * trainers each have their own. Prices are never compared across categories.
 *
 * Price score (the Vinted deal score; shown as "Price score") = brand score + a price adjustment + a condition adjustment.
 * A listing far below typical (over 40% for a widely counterfeited brand, over 70% for any) is flagged "unusually
 * cheap" instead, and its price adjusts nothing.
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
  const MIN_FAMILY = 20; // listings of a tier in a family (all outerwear, say) before that can, more weakly
  const PRIOR_WEIGHT = 6; // how many listings the tier median is worth when blended with the brand's
  const PRICE_RATE = 17;
  const PRICE_CAP = 15;
  const FULL_CONFIDENCE = 12; // brand listings (or 4× as many tier listings) for the full price effect
  const CHEAP_RISK = 0.6; // a counterfeit-risk brand under 60% of typical is flagged, not scored up
  const CHEAP_ANY = 0.3; // any brand under 30% of typical is flagged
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
  // Prices are only ever compared within a category: a brand's T-shirts against its T-shirts, its denim jackets
  // against its jackets. Categories are fine-grained (a parka and a denim jacket differ, as do boots and trainers)
  // and grouped into families, which only serve as a last-resort prior for the tier (see dealFor).
  // Matched against the folded title (lower case, accents removed), in order: the first match wins, so
  // "suit jacket" is a blazer, "puffer jacket" a coat, "polo shirt" a polo and "denim jacket" a jacket.
  const CATEGORIES = [
    // [id, label, family, pattern]
    ['boots', 'Boots', 'footwear', /\b(boots?|chelsea boot|chukkas?|stiefel|bottes|bottines|stivali|botas|buty za kostk)\b/],
    ['trainers', 'Trainers', 'footwear', /\b(trainers?|sneakers?|running shoes|tennis shoes|skate shoes|baskets|zapatillas|turnschuhe|sneaker)\b/],
    ['sandals', 'Sandals', 'footwear', /\b(sandals?|sliders?|slides|flip flops?|espadrilles?|sandalen|sandales|sandali)\b/],
    ['shoes', 'Shoes', 'footwear', /\b(shoes?|loafers?|brogues?|derbys?|derbies|oxford shoes|moccasins?|boat shoes|deck shoes|mules|slippers?|monk straps?|chaussures|mocassins|schuhe|halbschuhe|scarpe|zapatos|buty)\b/],
    ['bags', 'Bags', 'bags', /\b(bags?|backpacks?|rucksacks?|totes?|holdalls?|duffle bag|briefcases?|satchels?|messenger|weekender|sac|tasche|rucksack|borsa|zaino|mochila|bolso)\b/],
    ['hats', 'Hats & caps', 'accessories', /\b(hats?|caps?|beanies?|bucket hat|beret|fedora|panama|flat cap|bonnet|casquette|mutze|kappe|cappello|berretto|gorra|sombrero)\b/],
    ['scarves', 'Scarves & gloves', 'accessories', /\b(scarf|scarves|gloves?|mittens|snood|neck warmer|echarpe|schal|handschuhe|sciarpa|guanti|bufanda|guantes)\b/],
    ['belts', 'Belts', 'accessories', /\b(belts?|ceinture|gurtel|cintura|cinturon)\b/],
    ['wallets', 'Wallets', 'accessories', /\b(wallets?|card holder|cardholder|card case|money clip|portefeuille|geldborse|portafoglio|cartera)\b/],
    ['ties', 'Ties', 'accessories', /\b(ties|tie|bow tie|pocket square|cravate|krawatte|cravatta|corbata)\b/],
    ['eyewear', 'Sunglasses', 'accessories', /\b(sunglasses|glasses|spectacles|frames|eyewear|lunettes|sonnenbrille|occhiali|gafas)\b/],
    ['socks', 'Socks', 'accessories', /\b(socks?|chaussettes|socken|calzini|calcetines)\b/],
    ['trousers', 'Trousers', 'bottoms', /\b(suit trousers|suit pants|tailored trousers|dress trousers)\b/],
    ['blazers', 'Blazers', 'tailoring', /\b(blazers?|suit jacket|sports? jacket|sport coat|dinner jacket|smoking jacket|sakko|veston)\b/],
    ['suits', 'Suits', 'tailoring', /\b(suits?|tuxedo|two piece|three piece|morning suit|costume|anzug|completo|traje|garnitur)\b/],
    ['waistcoats', 'Waistcoats', 'tailoring', /\b(waistcoats?|gilet de costume|weste|gilet elegante|chaleco)\b/],
    ['gilets', 'Gilets', 'outerwear', /\b(gilets?|bodywarmer|body warmer|(down|puffer|quilted|fleece|padded) vest|doudoune sans manches)\b/],
    ['coats', 'Coats & parkas', 'outerwear', /\b(coats?|overcoat|topcoat|parkas?|puffers?|puffer jacket|down jacket|padded jacket|trench|peacoat|pea coat|duffle|raincoat|mac|manteau|doudoune|mantel|daunenjacke|cappotto|piumino|abrigo|plumifero)\b/],
    ['fleeces', 'Fleeces', 'outerwear', /\b(fleeces?|polaire|fleecejacke|pile)\b/],
    ['tracksuits', 'Tracksuits & track tops', 'tops', /\b(tracksuits?|track suit|track top|track jacket|shell suit|survetement|trainingsanzug|tuta)\b/],
    ['jackets', 'Jackets', 'outerwear', /\b(jackets?|bombers?|harrington|blousons?|anoraks?|windbreakers?|windcheaters?|shell|smocks?|chore|trucker|veste|jacke|giacca|giubbotto|chaqueta|cazadora|kurtka)\b/],
    ['knitwear', 'Knitwear', 'tops', /\b(knit|knitted|knitwear|jumpers?|sweaters?|cardigans?|pullovers?|merino|cashmere|lambswool|turtleneck|roll neck|rollneck|pull|strick|strickjacke|maglione|maglia|jersey de punto|sweter)\b/],
    ['sweats', 'Sweatshirts & hoodies', 'tops', /\b(sweatshirts?|hoodies?|hooded|hoody|crewneck sweat|zip up|quarter zip|sweat|sudadera|felpa|kapuzenpullover|bluza)\b/],
    ['polos', 'Polos', 'tops', /\b(polo shirts?|polos?)\b/],
    ['tees', 'T-shirts', 'tops', /\b(t shirts?|tees?|tshirts?|long sleeve top|vest top|tank top|singlet|camiseta|maglietta|koszulka)\b/],
    ['shirts', 'Shirts', 'tops', /\b(shirts?|overshirts?|oxford|flannel|button down|chemise|hemd|camicia|camisa|koszula)\b/],
    ['swimwear', 'Swimwear', 'bottoms', /\b(swim shorts|swimming shorts|swim trunks|trunks|swimwear|board ?shorts|badehose|costume da bagno|banador)\b/],
    ['jeans', 'Jeans', 'bottoms', /\b(jeans|jean|denim|selvedge|vaqueros|dzinsy)\b/],
    ['shorts', 'Shorts', 'bottoms', /\b(shorts|bermudas?)\b/],
    ['trousers', 'Trousers', 'bottoms', /\b(trousers|chinos?|pants|slacks|joggers|cargos?|cords|corduroys|track pants|pantalon|pantalons|hose|pantaloni|pantalones|spodnie)\b/],
  ];
  const CATEGORY_LABEL = Object.fromEntries([...CATEGORIES.map(([id, label]) => [id, label]), ['other', 'Other']]);
  const FAMILY = Object.fromEntries(CATEGORIES.map(([id, , family]) => [id, family]));

  /** The category in a text, with the brand name taken out first ("Polo Ralph Lauren shirt" is a shirt); null if none. */
  function categoryIn(text, brandName) {
    let t = ` ${fold(text)} `;
    const b = fold(brandName);
    if (b) t = t.replace(` ${b} `, ' ');
    for (const [id, , , re] of CATEGORIES) if (re.test(t)) return id;
    return null;
  }

  /**
   * The listing's category: from its title, else from where it was found (the search words or the Vinted
   * category page, e.g. "jumpers sweaters"), else "other". Listings in "other" get no deal score.
   */
  /** Category clues in a Vinted address: the search words and the category page's name (/catalog/79-jumpers-sweaters). */
  function hintFromUrl(url) {
    try {
      const u = new URL(url);
      const slugs = [...u.pathname.matchAll(/\/catalog\/\d+-([a-z0-9-]+)/gi)].map((m) => m[1].replace(/-/g, ' '));
      return [u.searchParams.get('search_text') || '', ...slugs].join(' ').trim();
    } catch {
      return '';
    }
  }

  const categorise = (title, brandName, hint) => categoryIn(title, brandName) ?? (hint ? categoryIn(hint, brandName) : null) ?? 'other';

  /* ---------- clothing only (methodology v1.2) ---------- */
  // Footwear and accessories are outside the index, so the extension skips their listings: no badge, no deal score,
  // no scan, no price history. A listing is footwear or an accessory when its title names one and no garment, or
  // when its title names nothing and the page it is on (a "trainers" category, a search for "bags") does.
  const GARMENT_FAMILIES = new Set(['tops', 'bottoms', 'outerwear', 'tailoring']);
  const OUT_FAMILIES = { footwear: 'footwear', bags: 'accessory', accessories: 'accessory' };
  // words that describe a material or detail, not a garment: "denim sneakers" is footwear, "tie-dye tee" a T-shirt
  const NOT_A_GARMENT = /\b(denim|selvedge|merino|cashmere|lambswool|knit|knitted|flannel|oxford|fleece|corduroys?|cords|pile|shell|sweat|hooded|suede|leather|canvas|mesh)\b/g;
  const NOT_FOOTWEAR = /\b(boot ?cut|bootleg)\b/g; // jeans
  const GENERIC_GARMENTS = /\b(clothing|clothes|apparel|sportswear|casualwear|menswear|tailoring|kits?|knits|outerwear|shells|dusters?|wetsuits?|jerseys?|uniforms?|workwear|loungewear|nightwear|underwear|boxers?|briefs)\b/;
  const NOT_ACCESSORY = /\b(tie ?dye|tie ?front|cap sleeves?|bag(gy|gies))\b/g;
  // trainer models a title often names without saying "trainers"
  const SHOE_MODELS =
    /\b(air max|air force 1|af1|dunk (low|high)|air jordan|jordan (1|3|4|5|6|11) (low|mid|high|retro)|yeezy|samba|gazelle|spezial|stan smith|superstar|campus 00s|handball spezial|chuck taylor|chuck 70|all star|old skool|sk8 hi|new balance [0-9]{3,4}r?|nb [0-9]{3,4}|gel (kayano|lyte|nyc|1130)|speedcross|xt 6|cortez|vomero|ultraboost|nmd|wallabees?|desert boots?|chelsea boots?|1460|6 inch)\b/;
  // more footwear and accessory words, in the languages of the retail sites (Yoox shows Italian item types)
  const MORE_SHOES = /\b(stivaletti|polacchini|mocassini|stringate|ciabatte|infradito|zoccoli|decollete|clogs?|espadrillas)\b/;
  const MORE_ACCESSORIES = /\b(borse|zaini|portafogli|cappelli|cinture|sciarpe|cravatte|orologi|orologio|watch(es)?|montre|uhr|reloj|necklaces?|bracelets?|cufflinks|earrings?|umbrellas?|key ?rings?|phone case|bum bag|fanny pack)\b/;

  function outOfScope(text, brandNames = []) {
    let t = ` ${fold(text)} `;
    // the brand's own name is not an item: "Polo Ralph Lauren" names no polo shirt
    for (const n of brandNames) { const b = fold(n); if (b) t = t.split(` ${b} `).join(' '); }
    t = t.replace(NOT_FOOTWEAR, ' ').replace(NOT_ACCESSORY, ' ');
    const garments = t.replace(NOT_A_GARMENT, ' ');
    // a garment named anywhere makes it clothing (socks count as clothing), including generic words for clothes
    if (GENERIC_GARMENTS.test(garments)) return { clothing: true };
    if (CATEGORIES.some(([id, , family, re]) => (GARMENT_FAMILIES.has(family) || id === 'socks') && re.test(garments))) return { clothing: true };
    for (const [id, , family, re] of CATEGORIES) if (OUT_FAMILIES[family] && id !== 'socks' && re.test(t)) return { out: OUT_FAMILIES[family] };
    if (SHOE_MODELS.test(t) || MORE_SHOES.test(t)) return { out: 'footwear' };
    if (MORE_ACCESSORIES.test(t)) return { out: 'accessory' };
    return null;
  }
  /** 'footwear' | 'accessory' when a listing is outside the index, else null (clothing, or can't tell). brandNames: the listing's brand and aliases, left out of the test. */
  function nonClothing(title, hint, brandNames = []) {
    const own = outOfScope(title || '', brandNames);
    if (own) return own.out ?? null;
    const page = hint ? outOfScope(hint, brandNames) : null;
    return page?.out ?? null;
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
  // the postage estimate for one Vinted site (postage differs between countries sharing a currency), else for its currency
  const postageFor = (currency, settings, market) => {
    const p = settings?.postage;
    if (typeof p === 'number' && p >= 0) return p;
    if (market && p && typeof p === 'object' && typeof p[market] === 'number') return p[market];
    if (p && typeof p === 'object' && typeof p[currency] === 'number') return p[currency];
    return DEFAULT_POSTAGE[currency] ?? 0;
  };
  /* ---------- markets: each Vinted country site on its own ---------- */
  /** The Vinted country site in an address or host name ("https://www.vinted.co.uk/items/1" -> "vinted.co.uk"), or "". */
  function marketOf(urlOrHost) {
    let host = String(urlOrHost || '');
    try {
      if (host.includes('/')) host = new URL(host).hostname;
    } catch {
      return '';
    }
    return (host.toLowerCase().match(/vinted\.[a-z.]+$/) || [])[0] || '';
  }
  // listings saved before markets were recorded: the site follows from the currency, except the euro, which many share
  const LEGACY_MARKET = { GBP: 'vinted.co.uk', PLN: 'vinted.pl', CZK: 'vinted.cz', HUF: 'vinted.hu', RON: 'vinted.ro', USD: 'vinted.com', SEK: 'vinted.se', DKK: 'vinted.dk' };
  const listingMarket = (item) => item.market || marketOf(item.url) || LEGACY_MARKET[item.currency] || '';

  const brandKeyOf = (brandId, brandName) => (brandId ? `id:${brandId}` : `raw:${fold(brandName) || '-'}`);

  /** The record saved for a listing. */
  function observation(item, now = Date.now()) {
    const withFee = withFeeOf(item);
    const market = listingMarket(item);
    if (!item.id || !(withFee > 0) || !market) return null;
    return {
      id: `${market}:${item.id}`, // the same listing seen on two country sites counts once in each
      market,
      brandId: item.brandId || null,
      brandName: item.brandName || '',
      brandKey: brandKeyOf(item.brandId, item.brandName),
      title: (item.title || '').slice(0, 120),
      // where it was found (search words, Vinted category page), used when the title names no category
      hint: (item.hint || '').slice(0, 80),
      cat: categorise(item.title, item.brandName, item.hint),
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

  /** Listings saved before markets were recorded: give each its Vinted site (from its currency), or drop it if that can't be told. */
  async function migrateObservations() {
    const db = await openDb();
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    store.openCursor().onsuccess = (e) => {
      const c = e.target.result;
      if (!c) return;
      const row = c.value;
      if (!row.market) {
        c.delete();
        const market = LEGACY_MARKET[row.currency];
        const id = `${market}:${row.id}`;
        if (market) store.get(id).onsuccess = (g) => g.target.result || store.put({ ...row, id, market });
      }
      c.continue();
    };
    await done(tx);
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

  /**
   * Median price-with-fee and count, per currency, for: brand + category (b), tier + category (t), tier + family (f)
   * and category (c). Categories are worked out again from each saved title on every build, so a better
   * categoriser applies to the whole history. Listings whose category can't be told ("other") are left out.
   */
  function buildStats(rows, tierOf) {
    const cutoff = Date.now() - WINDOW_DAYS * 864e5;
    const groups = { b: new Map(), t: new Map(), f: new Map(), c: new Map() };
    const markets = {};
    const push = (m, k, v) => (m.has(k) ? m.get(k).push(v) : m.set(k, [v]));
    const cats = {};
    let count = 0;
    let uncategorised = 0;
    for (const r of rows) {
      if (!(r.withFee > 0) || r.seenAt < cutoff || !r.market) continue;
      const cat = categorise(r.title, r.brandName, r.hint);
      if (cat === 'other') {
        uncategorised++;
        continue;
      }
      if (OUT_FAMILIES[FAMILY[cat]] && cat !== 'socks') continue; // shoes and accessories are outside the index (v1.2)
      count++;
      cats[cat] = (cats[cat] || 0) + 1;
      markets[r.market] = (markets[r.market] || 0) + 1;
      // every key starts with the market, so one Vinted site's prices never set another's typical price
      const cur = `${r.market}|${r.currency || '?'}`;
      push(groups.b, `${cur}|${r.brandKey}|${cat}`, r.withFee);
      const tier = r.brandId ? tierOf(r.brandId) : null;
      if (tier) {
        push(groups.t, `${cur}|${tier}|${cat}`, r.withFee);
        push(groups.f, `${cur}|${tier}|${FAMILY[cat]}`, r.withFee);
      }
      push(groups.c, `${cur}|${cat}`, r.withFee);
    }
    const out = (m) => Object.fromEntries([...m].map(([k, v]) => [k, [round2(median(v)), v.length]]));
    return { v: 3, builtAt: Date.now(), count, uncategorised, cats, markets, windowDays: WINDOW_DAYS, b: out(groups.b), t: out(groups.t), f: out(groups.f), c: out(groups.c) };
  }

  /* ---------- the deal score ---------- */
  /**
   * listing: { score, tier, brandId, brandName, title, hint?, condition, price, total?, currency }
   * Returns { deal, total, typical, n, nTier, basis, priceAdj, condAdj, cat } or null: when the category can't be
   * told from the title or where it was found, or when there isn't enough history for that brand and category.
   *
   * The typical price is always for the listing's own category. In order of preference:
   *   brand + category                       (the brand's own T-shirts, say)
   *   blended with tier + category           while the brand has few listings there (Premium T-shirts)
   *   or, if that is thin too, tier + family (Premium tops), as a weaker prior with less confidence
   * A brand's prices in other categories are never used.
   */
  function dealFor(listing, stats, settings) {
    if (listing.score == null || !stats?.b) return null;
    const withFee = withFeeOf(listing);
    if (!(withFee > 0)) return null;
    const market = listingMarket(listing);
    if (!market || stats.v !== 3) return null; // stats from before markets were kept apart don't count
    const cur = `${market}|${listing.currency || '?'}`;
    const cat = categorise(listing.title, listing.brandName, listing.hint);
    if (cat === 'other') return null;
    const postage = postageFor(listing.currency || '?', settings, market);
    const B = stats.b[`${cur}|${brandKeyOf(listing.brandId, listing.brandName)}|${cat}`];
    const T = listing.tier ? stats.t?.[`${cur}|${listing.tier}|${cat}`] : null;
    const F = listing.tier && stats.f ? stats.f[`${cur}|${listing.tier}|${FAMILY[cat]}`] : null;
    const n = B?.[1] ?? 0;
    // the prior: the tier in this category, or failing that the tier in this family, discounted
    let prior = null;
    if ((T?.[1] ?? 0) >= MIN_TIER) prior = { median: T[0], n: T[1], weight: PRIOR_WEIGHT, worth: 1 / 4, level: 'tier' };
    else if ((F?.[1] ?? 0) >= MIN_FAMILY) prior = { median: F[0], n: F[1], weight: PRIOR_WEIGHT / 2, worth: 1 / 10, level: 'family' };
    if (n < MIN_BRAND && !prior) return null;
    const lnB = n ? Math.log(B[0] + postage) : 0;
    const lnP = prior ? Math.log(prior.median + postage) : null;
    const typical = Math.exp(lnP == null ? lnB : n ? (n * lnB + prior.weight * lnP) / (n + prior.weight) : lnP);
    const total = round2(withFee + postage);
    const confidence = clamp((n + (prior ? prior.n * prior.worth : 0)) / FULL_CONFIDENCE, 0.3, 1);
    // A price far below typical is also how a fake or a misdescribed item looks: for a widely counterfeited brand
    // (cf) more than 40% below typical, or any brand more than 70% below, the listing is flagged "unusually cheap"
    // and its price adds nothing to the score (audit F8).
    const ratio = total / typical;
    const flag = (listing.cf && ratio < CHEAP_RISK) || ratio < CHEAP_ANY ? 'cheap' : null;
    const priceAdj = flag ? 0 : clamp(PRICE_RATE * Math.log(typical / total), -PRICE_CAP, PRICE_CAP) * confidence;
    const condAdj = conditionOf(listing.condition)?.[1] ?? 0;
    const blended = prior && n < 3 * prior.weight;
    return {
      flag,
      deal: round1(clamp(listing.score + priceAdj + condAdj, 0, 100)),
      total,
      typical: round2(typical),
      n,
      nTier: prior?.n ?? 0,
      basis: n >= MIN_BRAND ? (blended ? `brand+${prior.level}` : 'brand') : prior.level,
      priceAdj: round1(priceAdj),
      condAdj,
      cat,
      family: FAMILY[cat],
    };
  }

  /* ---------- when a listing went up (Vinted) ---------- */
  // A Vinted listing's own page says when it was uploaded, only as relative words in the browser's language
  // ("Uploaded 3 hours ago", "a week ago", "il y a 2 jours", "vor einer Woche"). agoOf reads those words as
  // { ago, unit } in seconds: how long ago, and how coarse the words are (an hour, a week…); null if unreadable.
  const LISTED_PREFIX = 'mi-listed-'; // + market: { listing id: [upload time ms (0 = unknown), unit s, Vinted's words, read at ms] }
  const L = (s) => new RegExp(`(?:^|[^\\p{L}])(?:${s})(?![\\p{L}])`, 'u');
  // shortest unit first, so "an hour" is an hour before "an" can be read as French for a year
  const UNITS = [
    [1, L('s|secs?|seconds?|secondes?|sekunden?|second[oi]|segundos?|seconden|sekund\\p{L}*|sekunder|sekuntia?|másodperc\\p{L}*|secunde|δευτερόλεπτ\\p{L}*')],
    [60, L('m|mins?|minutes?|minuten?|minut[oi]|minutos?|minut\\p{L}*|minutter|minuutti\\p{L}*|perc\\p{L}*|λεπτ\\p{L}*')],
    [3600, L('h|hrs?|hours?|heures?|stunden?|or[ae]|horas?|uur|godzin\\p{L}*|hodin\\p{L}*|timm[ae]r?|timer?|tunti\\p{L}*|ór[aá]\\p{L}*|or[ăe]|sat[ai]?|ώρ\\p{L}*|valand\\p{L}*')],
    [86400, L('d|days?|jours?|tag(en)?|giorn[oi]|días?|dias?|dag(en|ar)?|dage|dni|dzień|dny|dní|dňa\\p{L}*|dni|päivä\\p{L}*|nap\\p{L}*|zi(le)?|dan[a]?|ημέρ\\p{L}*|μέρ\\p{L}*|dien\\p{L}*|dien[aų]')],
    [604800, L('w|wks?|weeks?|semaines?|wochen?|settiman[ae]|semanas?|weken|tydzień|tygodni\\p{L}*|týd\\p{L}*|týžd\\p{L}*|veck(a|or)|uge[r]?|viikko\\p{L}*|hét\\p{L}*|hete|săptămân\\p{L}*|tjed\\p{L}*|εβδομάδ\\p{L}*|savait\\p{L}*')],
    [2629800, L('mos?|months?|mois|monate?n?|mes[ei]|mes(es)?|meses|maand(en)?|miesi\\p{L}*|měsíc\\p{L}*|mesiac\\p{L}*|månad(er)?|måned(er)?|kuukau\\p{L}*|hónap\\p{L}*|lun[ăai]|mjesec\\p{L}*|μήν\\p{L}*|μήνα|mėnes\\p{L}*')],
    [31557600, L('yrs?|years?|ans?|anos?|lata|années?|jahre?n?|ann[oi]|años?|jaar|lat|rok\\p{L}*|let[yi]?|år|vuo\\p{L}*|év\\p{L}*|ani|godin\\p{L}*|χρόν\\p{L}*|έτ\\p{L}*|met\\p{L}*')],
  ];
  const JUST_NOW = L('just now|now|moments? ago|à l’instant|à l\'instant|gerade( eben)?|adesso|ahora( mismo)?|zojuist|przed chwilą|právě( teď)?|práve( teraz)?|nyss|lige nu|juuri nyt|éppen most|chiar acum|upravo( sada)?|μόλις( τώρα)?|ką tik|agora( mesmo)?');
  const YESTERDAY = L('yesterday|hier|gestern|ieri|ayer|gisteren|wczoraj|včera|vcera|igår|i går|eilen|tegnap|jučer|χθες|vakar|ontem');
  function agoOf(text) {
    const t = String(text || '').toLowerCase().trim();
    if (!t) return null;
    if (JUST_NOW.test(t)) return { ago: 0, unit: 60 };
    if (YESTERDAY.test(t)) return { ago: 86400, unit: 86400 };
    const hit = UNITS.find(([, re]) => re.test(t));
    if (!hit) return null;
    const n = parseInt((t.match(/\d+/) || [])[0], 10);
    const count = Number.isFinite(n) ? n : 1; // "a week ago", "une semaine", "vor einer Woche": one
    return { ago: count * hit[0], unit: hit[0] };
  }
  /** The entry kept for a listing read just now: [upload time, unit, Vinted's words, read at]. */
  function listedEntry(text, readAt = Date.now()) {
    const a = agoOf(text);
    return [a ? Math.round((readAt - a.ago * 1000) / 60000) * 60000 : 0, a ? a.unit : 0, String(text || '').slice(0, 40), readAt];
  }
  /** "3 h ago", "2 weeks ago": rounded no finer than the words Vinted gave (a week stays weeks, not "9 days"). */
  function since(t, unit = 0, now = Date.now()) {
    const s = Math.max(0, (now - t) / 1000);
    const r = (n, one, many) => `${Math.max(1, Math.round(n))} ${Math.max(1, Math.round(n)) === 1 ? one : many} ago`;
    if (unit >= 31557600 || s >= 2 * 31557600) return r(s / 31557600, 'year', 'years');
    if (unit >= 2629800 || s >= 60 * 86400) return r(s / 2629800, 'month', 'months');
    if (unit >= 604800 || s >= 14 * 86400) return r(s / 604800, 'week', 'weeks');
    if (unit >= 86400 || s >= 86400) return s < 2 * 86400 ? 'yesterday' : r(s / 86400, 'day', 'days');
    if (s >= 3570) return `${Math.round(s / 3600)} h ago`; // 59.5 min and up reads as an hour, not "60 min"
    return s < 60 ? 'just now' : `${Math.round(s / 60)} min ago`;
  }

  globalThis.MIMarket = {
    LISTED_PREFIX,
    agoOf,
    listedEntry,
    since,
    STATS_KEY,
    fold,
    marketOf,
    migrateObservations,
    CATEGORY_LABEL,
    FAMILY,
    categoryIn,
    hintFromUrl,
    DEFAULT_POSTAGE,
    categorise,
    nonClothing,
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
