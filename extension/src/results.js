/* Menswear Index — scan results (extension page).
 *
 * Shows the listings the content script collected across several Vinted or Yoox result pages
 * (storage key mi-scan-<id>), live while the scan runs. Three views:
 *   Listings  every listing, filtered and sorted, each with its brand score and deal score
 *   Brands    one row per brand: score, listings here, price spread, best deal
 *   Saved     listings starred here, kept across scans
 * On Vinted the deal score (market.js) weighs the brand score against the listing's total price compared with
 * that brand's typical price on Vinted, from the extension's own price history. On Yoox (listings marked
 * `retail`) it weighs the brand score against the discount off the RRP, as the badges do (content.js).
 * Hidden brands, saved listings and the price filter are kept in storage (mi-muted, mi-saved, mi-results-prefs).
 */
const api = globalThis.browser ?? globalThis.chrome;
const AGG_KEY = 'mi-agg';
const DATA_KEY = 'mi-data';
const SETTINGS_KEY = 'mi-settings';
const SAVED_KEY = 'mi-saved';
const MUTED_KEY = 'mi-muted';
const DEFAULT_SITE = 'https://menswear-index.pages.dev';

const PREFS_KEY = 'mi-results-prefs';
const MARKET = globalThis.MIMarket;
const FILTER_OFF = 40; // the score sliders' lowest stop means no minimum
const PAGE = 120; // listings drawn at a time

const BANDS = [
  [80, '#173c70', '#fff'],
  [75, '#3963a1', '#fff'],
  [70, '#b5cde7', '#161514'],
  [65, '#dcd9d3', '#161514'],
  [60, '#e7c0bc', '#161514'],
  [55, '#a74541', '#fff'],
  [0, '#722426', '#fff'],
];
const TIERS = [
  ['atelier', 'Atelier', '$$$$$'],
  ['luxury', 'Luxury', '$$$$'],
  ['premium', 'Premium', '$$$'],
  ['accessible', 'Accessible', '$$'],
  ['mainstream', 'Mainstream', '$'],
];
const TIER_SYMBOL = Object.fromEntries(TIERS.map(([id, , s]) => [id, s]));

// The RRP deal score, the same as the badges' (content.js): the brand score moved half as far as the discount's
// distance from the brand's buy-at threshold (0.9 discount points per score point), and at most 15 up.
const DEAL_RATE = 0.9;
const DEAL_WEIGHT = 0.5;
const DEAL_MAX_GAIN = 15;
const rrpGain = (brand, discount) => (DEAL_WEIGHT * (discount - brand.buyAt)) / DEAL_RATE;
const rrpDeal = (brand, discount) =>
  discount == null || discount <= 0 ? null : Math.round(Math.max(0, Math.min(100, brand.composite + Math.min(DEAL_MAX_GAIN, rrpGain(brand, discount)))) * 10) / 10;
/** Whether this tab shows a retailer's scan (Yoox), priced against the RRP rather than Vinted's price history. */
const retailScan = () => !!agg?.retail;
const MODES = [
  ['listings', 'Listings'],
  ['brands', 'Brands'],
  ['saved', 'Saved'],
];
const SORTS = {
  items: [
    ['deal', 'Deal score, high to low'],
    ['score', 'Brand score, high to low'],
    ['price-asc', 'Total price, low to high'],
    ['price-desc', 'Total price, high to low'],
    ['favourites', 'Most favourited'],
    ['newest', 'Newest listed first'],
    ['oldest', 'Oldest listed first'],
    ['order', 'Page order'],
  ],
  brands: [
    ['deal', 'Best deal score'],
    ['score', 'Brand score, high to low'],
    ['count', 'Most listings'],
    ['median', 'Median total, low to high'],
  ],
};

const $ = (id) => document.getElementById(id);
const plural = (n, w) => `${n.toLocaleString('en-GB')} ${w}${n === 1 ? '' : 's'}`;
const fold = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’`.]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const median = (sorted) => (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2);
// "listed within" choices, in days (0 = any)
const AGES = [[0, 'Any'], [1, '24 hours'], [3, '3 days'], [7, '7 days'], [30, '30 days'], [90, '3 months']];
/**
 * When each listing went up. Vinted's listing pages say ("Uploaded 3 hours ago"): the extension reads them in the
 * background from an open Vinted tab and keeps the dates per Vinted site (MARKET.LISTED_PREFIX + site).
 * site -> Map(listing id -> [upload time (0 = unknown), unit s, Vinted's words, read at]).
 */
let listed = new Map();
const listedFor = (it) => listed.get(MARKET.marketOf(it.url || ''))?.get(String(it.id)) ?? null;

const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

/** A small element builder: h('div', { class: 'x', onclick }, child, 'text', …). Text is always set as text. */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

let agg = null;
let items = []; // agg.items, enriched
let brands = new Map(); // index id -> brand
let saved = {}; // listing id -> listing snapshot
let muted = {}; // brand key -> display name
let siteUrl = DEFAULT_SITE;
let settings = {}; // mi-settings: the postage estimate
let stats = null; // typical prices from the price history (market.js)
const blank = () => ({ min: 0, minDeal: 0, priceMin: '', priceMax: '', q: '', rated: false, multi: false, tiers: new Set(), cats: new Set(), sizes: new Set(), conditions: new Set(), within: 0, brand: null });
let f = blank();
let mode = 'listings';
let sort = { items: 'deal', brands: 'deal' };
let limit = PAGE;

function buildBrands(data) {
  brands = new Map();
  if (!data?.brands) return;
  const dims = data.dimensions;
  for (const [id, name, , composite, rank, tier, buyAt, scores, category, provisional, meta = {}] of data.brands)
    brands.set(id, { id, name, composite, rank, tier, buyAt, scores: Object.fromEntries(dims.map((d, i) => [d, scores[i]])), category, provisional: !!provisional, counterfeit: !!meta.cf, range: [meta.lo ?? composite, meta.hi ?? composite] });
}

const keyOf = (it) => (it.brandId ? `id:${it.brandId}` : `raw:${fold(it.brandName) || '(no brand)'}`);

/** Attaches brand, brand score, total price (item + buyer protection + postage) and the deal score. */
/** hint: where the listings were found (the scan's search words and category page), for titles that name no category. */
function enrich(list, hint = '') {
  const byKey = new Map();
  for (const it of list) {
    it.brand = it.brandId ? brands.get(it.brandId) || null : null;
    it.score = it.brand?.composite ?? null;
    it.key = keyOf(it);
    it.label = it.brand?.name || it.brandName || 'No brand';
    if (hint && !it.hint) it.hint = hint;
    it.cat = MARKET.categorise(it.title, it.brandName, it.hint);
    // when it went up, from Vinted's listing page; none on a retailer
    it.listed = it.retail ? null : listedFor(it);
    it.ageAt = it.listed?.[0] > 0 ? it.listed[0] : null;
    if (it.retail) {
      // a retailer: the price shown is what you pay, and the deal score comes from the discount off the RRP
      it.totalPrice = it.price > 0 ? it.price : null;
      it.market = null;
      it.deal = it.brand ? rrpDeal(it.brand, it.discount) : null;
      if (!byKey.has(it.key)) byKey.set(it.key, []);
      byKey.get(it.key).push(it);
      continue;
    }
    const withFee = MARKET.withFeeOf(it);
    it.totalPrice = withFee > 0 ? Math.round((withFee + MARKET.postageFor(it.currency, settings, MARKET.marketOf(it.url))) * 100) / 100 : null;
    it.market = it.brand ? MARKET.dealFor({ ...it, score: it.score, tier: it.brand.tier, cf: it.brand.counterfeit }, stats, settings) : null;
    // flagged unusually cheap: no price score, so it can't top the deal ranking (it may be a fake)
    it.flag = it.market?.flag ?? null;
    it.deal = it.flag ? null : (it.market?.deal ?? null);
    if (!byKey.has(it.key)) byKey.set(it.key, []);
    byKey.get(it.key).push(it);
  }
  for (const group of byKey.values()) for (const it of group) it.groupSize = group.length;
  return list;
}

/* ------------------------------------------------------------------ */
/* Filtering and sorting                                               */
/* ------------------------------------------------------------------ */

function passes(it, { ignoreBrand = false } = {}) {
  if (muted[it.key]) return false;
  if (f.min > 0 && !(it.score >= f.min)) return false;
  if (f.minDeal > 0 && !(it.deal >= f.minDeal)) return false;
  if (f.rated && !it.brand) return false;
  if (f.within > 0 && !retailScan() && !(it.ageAt >= Date.now() - f.within * 864e5)) return false;
  if (f.multi && it.groupSize < 3) return false;
  const lo = parseFloat(f.priceMin);
  const hi = parseFloat(f.priceMax);
  // the price filter is on the total you pay: item + buyer protection + postage
  if (Number.isFinite(lo) && !(it.totalPrice >= lo)) return false;
  if (Number.isFinite(hi) && !(it.totalPrice <= hi)) return false;
  if (f.tiers.size && !(it.brand && f.tiers.has(it.brand.tier))) return false;
  if (f.cats.size && !f.cats.has(it.cat)) return false;
  if (f.sizes.size && !f.sizes.has(it.size)) return false;
  if (f.conditions.size && !f.conditions.has(it.condition)) return false;
  if (f.q) {
    const q = fold(f.q);
    if (!fold(`${it.title} ${it.label} ${it.brandName}`).includes(q)) return false;
  }
  if (!ignoreBrand && f.brand && it.key !== f.brand.key) return false;
  return true;
}

const nullsLast = (a, b, fn) => (a == null) - (b == null) || (a == null ? 0 : fn(a, b));

function sortItems(list, by) {
  const cmp = {
    // listings without enough price history rank by brand score, after those with a deal score
    deal: (a, b) => nullsLast(a.deal, b.deal, (x, y) => y - x) || nullsLast(a.score, b.score, (x, y) => y - x) || (a.totalPrice || 1e9) - (b.totalPrice || 1e9),
    score: (a, b) => nullsLast(a.score, b.score, (x, y) => y - x) || nullsLast(a.deal, b.deal, (x, y) => y - x),
    'price-asc': (a, b) => (a.totalPrice || 1e9) - (b.totalPrice || 1e9),
    'price-desc': (a, b) => (b.totalPrice || 0) - (a.totalPrice || 0),
    favourites: (a, b) => nullsLast(a.favourites, b.favourites, (x, y) => y - x),
    discount: (a, b) => nullsLast(a.discount, b.discount, (x, y) => y - x) || nullsLast(a.deal, b.deal, (x, y) => y - x),
    newest: (a, b) => nullsLast(a.ageAt, b.ageAt, (x, y) => y - x),
    oldest: (a, b) => nullsLast(a.ageAt, b.ageAt, (x, y) => x - y),
    order: (a, b) => (a.savedAt && b.savedAt ? b.savedAt - a.savedAt : a.order - b.order),
  }[by];
  return list.slice().sort(cmp);
}

function brandRows(list) {
  const rows = new Map();
  for (const it of list) {
    let r = rows.get(it.key);
    if (!r) rows.set(it.key, (r = { key: it.key, label: it.label, brand: it.brand, items: [], bestDeal: null }));
    r.items.push(it);
    if (it.deal != null && (r.bestDeal == null || it.deal > r.bestDeal)) r.bestDeal = it.deal;
  }
  for (const r of rows.values()) {
    const prices = r.items.map((i) => i.totalPrice).filter((p) => p > 0).sort((a, b) => a - b);
    r.count = r.items.length;
    r.min = prices[0] ?? null;
    r.median = prices.length ? median(prices) : null;
    r.score = r.brand?.composite ?? null;
  }
  const cmp = {
    score: (a, b) => nullsLast(a.score, b.score, (x, y) => y - x) || b.count - a.count,
    count: (a, b) => b.count - a.count || nullsLast(a.score, b.score, (x, y) => y - x),
    median: (a, b) => nullsLast(a.median, b.median, (x, y) => x - y),
    deal: (a, b) => nullsLast(a.bestDeal, b.bestDeal, (x, y) => y - x) || nullsLast(a.score, b.score, (x, y) => y - x),
  }[sort.brands];
  return [...rows.values()].sort(cmp);
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function money(v, currency) {
  if (!(v > 0)) return '—';
  if (currency) {
    try {
      return new Intl.NumberFormat('en-GB', { style: 'currency', currency, minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(v);
    } catch {
      /* unknown currency code */
    }
  }
  return v.toFixed(2);
}
const cur = () => agg?.items?.find((i) => i.currency)?.currency || '';

// whole points: scores move in 2-point steps (methodology v1.1)
const fmt = (v) => String(Math.round(v));

function scoreTile(score, title) {
  if (score == null) return h('span', { class: 'score none', title: 'Not in the index' }, '—');
  const [, bg, fg] = BANDS.find((b) => score >= b[0]);
  return h('span', { class: 'score', style: { background: bg, color: fg }, title }, fmt(score));
}

// a discount or price score: outlined, coloured by how far the price moves it from the brand score, never by the
// brand-score bands, so it can't be read as a brand rating
const DEAL_TONE = { good: ['#1d6b3a', '#eaf4ec'], bad: ['#8a2b2b', '#f8e9e7'], even: ['#5c5750', '#f1efea'] };
function dealTile(deal, brandScore, title) {
  const tone = deal - brandScore >= 1 ? 'good' : deal - brandScore <= -1 ? 'bad' : 'even';
  const [fg, bg] = DEAL_TONE[tone];
  return h('span', { class: 'score deal', style: { color: fg, background: bg, borderColor: fg }, title }, fmt(deal));
}
/** What the deal score is called here: from the RRP on retail sites, from price history on Vinted. */
const dealWord = (retail = retailScan()) => (retail ? 'Discount score' : 'Price score');

function renderRun() {
  const box = $('run');
  if (!agg) {
    box.replaceChildren(h('div', { class: 'q' }, 'No scan yet'), h('div', { class: 's' }, 'Open a Vinted search or a Yoox listings page, open the Menswear Index popup, and choose Scan.'));
    $('stop').hidden = true;
    return;
  }
  const live = agg.status === 'running' && Date.now() - agg.updatedAt < 90000;
  const of = agg.totalPages ? Math.min(agg.maxPages, agg.totalPages - agg.startPage + 1) : agg.maxPages;
  const how = agg.method === 'api' ? 'read in the background' : agg.method === 'pages' ? (agg.retail ? 'by clicking the next-page arrow' : 'by clicking the page buttons') : '';
  const state = live
    ? `Scanning page ${Math.min(agg.pagesDone + 1, of)} of ${of}${how ? `, ${how}` : ''}…`
    : agg.status === 'stopped'
      ? `Stopped after ${plural(agg.pagesDone, 'page')}`
      : agg.status === 'running'
        ? `Interrupted after ${plural(agg.pagesDone, 'page')} (the ${agg.site || 'Vinted'} tab was closed or left the search)`
        : `${plural(agg.pagesDone, 'page')} scanned${how ? `, ${how}` : ''}`;
  const rated = items.filter((i) => i.brand).length;
  const brandsSeen = new Set(items.filter((i) => i.brand).map((i) => i.key)).size;
  box.replaceChildren(
    ...[
    h('div', {}, h('a', { class: 'q', href: agg.startUrl, target: '_blank', rel: 'noopener', style: { color: 'inherit' } }, `“${agg.query}”`), h('span', { class: 's' }, ` on ${agg.site} · ${ago(agg.startedAt)}`)),
    h('div', { class: 's' }, `${state} · ${plural(items.length, 'listing')}, ${rated.toLocaleString('en-GB')} from ${plural(brandsSeen, 'brand')} in the index${agg.totalEntries ? ` · ${agg.totalEntries.toLocaleString('en-GB')} in the search` : ''}`),
    live ? h('div', { class: 'bar' }, h('i', { style: { width: `${Math.round((agg.pagesDone / of) * 100)}%` } })) : null,
    agg.error ? h('div', { class: 'err' }, agg.error) : null,
    ].filter(Boolean),
  );
  $('stop').hidden = !live;
}

function renderModes() {
  const savedCount = Object.keys(saved).length;
  $('modes').replaceChildren(
    ...MODES.map(([id, label]) => {
      const n = id === 'saved' ? savedCount : null;
      return h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(mode === id),
          onclick: () => {
            mode = id;
            limit = PAGE;
            render();
          },
        },
        n ? `${label} (${n})` : label,
      );
    }),
  );
}

function chipGroup(el, values, selected, labelOf = (v) => v) {
  el.replaceChildren(
    ...values.map(([v, n]) =>
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(selected.has(v)),
          onclick: () => {
            selected.has(v) ? selected.delete(v) : selected.add(v);
            limit = PAGE;
            render();
          },
        },
        labelOf(v),
        n != null ? h('span', { class: 'n' }, n) : null,
      ),
    ),
  );
  if (!values.length) el.replaceChildren(h('span', { class: 'hint', style: { marginTop: 0 } }, 'None yet'));
}

function counts(key) {
  const m = new Map();
  for (const it of items) if (it[key]) m.set(it[key], (m.get(it[key]) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function renderFilters() {
  $('min-value').textContent = f.min > 0 ? `${f.min}+` : 'Off';
  $('min-deal-value').textContent = f.minDeal > 0 ? `${f.minDeal}+` : 'Off';
  $('min-deal-label').textContent = `Minimum ${dealWord().toLowerCase()}`;
  // a retailer's prices are what you pay, with no buyer protection or Vinted price history
  $('postage-wrap').hidden = retailScan();
  $('price-hint').textContent = retailScan()
    ? `The price shown on ${agg.site}, before delivery. Remembered for every scan.`
    : 'What you’d pay: item, buyer protection and postage. Remembered for every scan.';
  // only this Vinted site's history counts: each country site is its own market
  const where = scanMarket() || 'this Vinted site';
  const seen = stats?.markets?.[scanMarket()] ?? 0;
  $('history').textContent = seen
    ? `Typical prices come from ${plural(seen, 'listing')} the extension has seen on ${where} in the last ${stats.windowDays} days, kept separate for each brand and category. Other Vinted countries keep their own. ${stats.uncategorised ? `Listings whose title didn’t say what they were are left out. ` : ''}They get better the more you browse and scan.`
    : `No price history for ${where} yet. Every listing you browse or scan there is added to it.`;
  const tierCounts = new Map();
  for (const it of items) if (it.brand) tierCounts.set(it.brand.tier, (tierCounts.get(it.brand.tier) || 0) + 1);
  chipGroup(
    $('tiers'),
    TIERS.filter(([id]) => tierCounts.has(id)).map(([id]) => [id, tierCounts.get(id)]),
    f.tiers,
    (id) => TIERS.find((t) => t[0] === id)[1],
  );
  chipGroup($('cats'), counts('cat'), f.cats, (c) => MARKET.CATEGORY_LABEL[c] ?? c);
  chipGroup($('sizes'), counts('size').slice(0, 30), f.sizes);
  chipGroup($('conditions'), counts('condition'), f.conditions);
  // listed within: one choice at a time (Vinted only: retailers don't say when a listing went up)
  $('age-wrap').hidden = retailScan() || !agg;
  if (!retailScan() && agg) {
    $('age-hint').textContent = datesHint();
    $('ages').replaceChildren(
      ...AGES.map(([days, label]) =>
        h(
          'button',
          {
            type: 'button',
            'aria-pressed': String(f.within === days),
            onclick: () => {
              f.within = days;
              limit = PAGE;
              render();
            },
          },
          label,
          days ? h('span', { class: 'n' }, items.filter((i) => i.ageAt >= Date.now() - days * 864e5).length) : null,
        ),
      ),
    );
  }
  const mutedKeys = Object.keys(muted);
  $('muted-wrap').hidden = !mutedKeys.length;
  $('muted').replaceChildren(
    ...mutedKeys.map((k) =>
      h(
        'div',
        {},
        h('span', {}, muted[k]),
        h(
          'button',
          {
            class: 'link',
            type: 'button',
            onclick: async () => {
              delete muted[k];
              await api.storage.local.set({ [MUTED_KEY]: muted });
            },
          },
          'Show',
        ),
      ),
    ),
  );
  $('filters').style.opacity = mode === 'saved' ? '0.5' : '';
}

function renderSort() {
  const kind = mode === 'brands' ? 'brands' : 'items';
  // a retailer's listings have an RRP discount, and no favourites count
  const list = kind === 'items' && retailScan() ? [...SORTS.items.filter(([v]) => !['favourites', 'newest', 'oldest'].includes(v)), ['discount', 'Discount off RRP, high to low']] : SORTS[kind];
  const opts = list.map(([v, label]) => [v, mode === 'saved' && v === 'order' ? 'Recently saved' : label.replace('Deal score', dealWord()).replace('deal score', dealWord().toLowerCase())]);
  if (!opts.some(([v]) => v === sort[kind])) sort[kind] = opts[0][0];
  const sel = $('sort');
  sel.replaceChildren(...opts.map(([v, label]) => h('option', { value: v }, label)));
  sel.value = sort[kind];
  sel.onchange = () => {
    sort[kind] = sel.value;
    limit = PAGE;
    render();
  };
}

async function toggleSave(it) {
  if (saved[it.id]) delete saved[it.id];
  else {
    const { brand, score, key, label, groupSize, market, deal, cat, totalPrice, ...plain } = it;
    saved[it.id] = { ...plain, savedAt: Date.now(), savedDeal: deal };
  }
  await api.storage.local.set({ [SAVED_KEY]: saved });
}

async function muteBrand(it) {
  muted[it.key] = it.label;
  await api.storage.local.set({ [MUTED_KEY]: muted });
}

function card(it) {
  const b = it.brand;
  const meta = [it.size, it.condition, it.favourites ? `♥ ${it.favourites}` : null].filter(Boolean).join(' · ');
  const when =
    it.listed && (it.listed[0] > 0 || it.listed[2])
      ? h(
          'div',
          {
            class: `when${it.ageAt >= Date.now() - 864e5 ? ' fresh' : ''}`,
            title: `Vinted's listing page said “${it.listed[2]}” when the extension read it (${new Date(it.listed[3]).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })})`,
          },
          it.ageAt ? `Listed ${MARKET.since(it.ageAt, it.listed[1])}` : it.listed[2],
        )
      : null;
  const m = it.market;
  const catName = (MARKET.CATEGORY_LABEL[it.cat] ?? it.cat).toLowerCase();
  let vs = null;
  let dealTitle;
  if (it.retail) {
    if (b && it.discount != null) {
      const ok = it.discount >= b.buyAt;
      vs = h(
        'div',
        { class: `vs ${ok ? 'good' : 'bad'}`, title: `${b.name} is worth buying at ${b.buyAt}% off RRP or more` },
        `${ok ? '✓ ' : ''}${it.discount}% off · buy at ${b.buyAt}%+`,
      );
      const adj = it.deal - it.score;
      dealTitle = `Discount score: brand score ${fmt(it.score)} ${adj >= 0 ? '+' : '−'} ${fmt(Math.abs(adj))} for ${it.discount}% off against a ${b.buyAt}% buy-at threshold${rrpGain(b, it.discount) > DEAL_MAX_GAIN ? ` (a discount adds at most ${DEAL_MAX_GAIN}, as RRPs are often inflated)` : ''}`;
    } else if (b) {
      const full = it.discount === 0;
      vs = h('div', { class: 'vs none' }, full ? `Full price · buy at ${b.buyAt}%+` : `No RRP shown, so no discount score · buy at ${b.buyAt}%+`);
      dealTitle = full ? `Full price, so no discount score. Worth buying at ${b.buyAt}% off RRP or more.` : `No discount score: the listing shows no RRP. Buy at ${b.buyAt}% off RRP or more.`;
    }
  } else if (m && it.flag) {
    const pct = Math.round(Math.abs(1 - m.total / m.typical) * 100);
    vs = h('div', { class: 'vs cheap', title: 'A price this far below typical is also how fakes and misdescribed items look, so it is not scored as a bargain.' }, `⚠ Unusually cheap: ${pct}% below typical ${money(m.typical, it.currency)}${b.counterfeit ? ' · widely faked brand' : ''}. Check it is genuine`);
    dealTitle = 'Price score withheld: unusually cheap for this brand and item type. Check the seller, photos and labels.';
  } else if (m) {
    const pct = Math.round(Math.abs(1 - m.total / m.typical) * 100);
    const tierName = TIERS.find((t) => t[0] === b.tier)[1];
    const basis = {
      tier: `${tierName} ${catName} (${m.nTier} listings; ${m.n} of ${it.label})`,
      family: `${tierName} ${m.family}, as only ${m.n} ${it.label} ${catName} listings have been seen`,
      'brand+tier': `${it.label} ${catName} (${m.n} listings), blended with ${tierName} ${catName}`,
      'brand+family': `${it.label} ${catName} (${m.n} listings), blended with ${tierName} ${m.family}`,
    }[m.basis] ?? `${it.label} ${catName} (${m.n} listings)`;
    vs = h(
      'div',
      { class: `vs ${m.total < m.typical ? 'good' : 'bad'}`, title: `Typical total for ${basis} on ${MARKET.marketOf(it.url) || 'Vinted'}. Prices are only compared within a category. Totals include buyer protection and postage.` },
      `${pct ? `${pct}% ${m.total < m.typical ? 'below' : 'above'}` : 'At'} typical ${money(m.typical, it.currency)} for ${catName}`,
    );
  } else if (b) vs = h('div', { class: 'vs none' }, it.cat === 'other' ? 'Item type unclear from the title, so no price score' : `Not enough ${it.label} ${catName} prices yet`);
  dealTitle ??= m
    ? `Price score: brand score ${fmt(it.score)} ${m.priceAdj >= 0 ? '+' : '−'} ${fmt(Math.abs(m.priceAdj))} for price against typical ${catName}${m.condAdj ? ` ${m.condAdj > 0 ? '+' : '−'} ${Math.abs(m.condAdj)} for condition` : ''}`
    : it.cat === 'other'
      ? 'No price score: the title doesn’t say what kind of item this is, and prices are only compared within a category'
      : `No price score: not enough price history for ${it.label} ${catName} yet`;
  const priceNote = it.retail
    ? it.rrp > 0
      ? `${money(it.rrp, it.currency)} RRP`
      : ''
    : it.totalPrice
      ? `${money(it.price, it.currency)} listed`
      : '';
  const priceTitle = it.retail ? (it.rrp > 0 ? `${money(it.price, it.currency)}, down from ${money(it.rrp, it.currency)}` : '') : it.totalPrice ? `${money(it.price, it.currency)} + buyer protection + postage` : '';
  const isSaved = !!saved[it.id];
  return h(
    'div',
    { class: 'card' },
    h(
      'a',
      { class: 'main', href: it.url, target: '_blank', rel: 'noopener' },
      h('div', { class: 'ph' }, it.photo ? h('img', { src: it.photo, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null),
      h(
        'div',
        { class: 'body' },
        h(
          'div',
          { class: 'top' },
          h('span', { class: 'tile' }, h('small', {}, 'Brand'), scoreTile(it.score, b ? `Brand score · rank #${b.rank.toLocaleString('en-GB')}` : '')),
          b ? h('span', { class: 'tile' }, h('small', {}, it.retail ? 'Discount' : 'Price'), it.deal != null ? dealTile(it.deal, it.score, dealTitle) : h('span', { class: 'score none', title: dealTitle }, '—')) : null,
          h('span', { class: 'price', title: priceTitle }, money(it.totalPrice ?? it.price, it.currency), h('small', {}, priceNote)),
        ),
        h('div', { class: 'bname' }, it.label, b ? h('span', { class: 'tier' }, ` ${TIER_SYMBOL[b.tier]}`) : null),
        h('div', { class: 'title', title: it.title }, it.title || ' '),
        h('div', { class: 'meta' }, meta || ' '),
        when,
        vs,
      ),
    ),
    h(
      'div',
      { class: 'actions' },
      h('button', { type: 'button', class: isSaved ? 'saved' : '', 'aria-pressed': String(isSaved), onclick: () => toggleSave(it) }, isSaved ? '★ Saved' : '☆ Save'),
      mode !== 'saved' ? h('button', { type: 'button', title: `Hide every ${it.label} listing`, onclick: () => muteBrand(it) }, 'Hide brand') : null,
      b ? h('button', { type: 'button', title: 'Open the brand dossier', onclick: () => window.open(`${siteUrl}/#brand/${encodeURIComponent(b.id)}`, '_blank', 'noopener') }, 'Dossier') : null,
    ),
  );
}

function renderGrid(list) {
  const view = $('view');
  if (!list.length) {
    view.replaceChildren(h('div', { class: 'empty' }, mode === 'saved' ? 'Nothing saved yet. Use ☆ Save on a listing to keep it here.' : items.length ? 'No listings match these filters.' : 'No listings yet.'));
    return;
  }
  const shown = list.slice(0, limit);
  view.replaceChildren(
    h('div', { class: 'grid' }, shown.map(card)),
    list.length > shown.length
      ? h(
          'div',
          { class: 'more' },
          h(
            'button',
            {
              class: 'btn ghost',
              type: 'button',
              onclick: () => {
                limit += PAGE;
                render();
              },
            },
            `Show more (${(list.length - shown.length).toLocaleString('en-GB')} left)`,
          ),
        )
      : '',
  );
}

function renderBrands(rows) {
  const c = cur();
  if (!rows.length) {
    $('view').replaceChildren(h('div', { class: 'empty' }, items.length ? 'No brands match these filters.' : 'No listings yet.'));
    return;
  }
  $('view').replaceChildren(
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Score'), h('th', {}, 'Brand'), h('th', { class: 'hide-sm' }, 'Tier'), h('th', { class: 'num' }, 'Listings'), h('th', { class: 'num' }, 'From'), h('th', { class: 'num' }, 'Median'), h('th', { class: 'num' }, retailScan() ? 'Best discount' : 'Best price'))),
      h(
        'tbody',
        {},
        rows.map((r) =>
          h(
            'tr',
            {
              tabindex: '0',
              title: `Show ${r.label} listings`,
              onclick: () => pickBrand(r),
              onkeydown: (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), pickBrand(r)),
            },
            h('td', {}, scoreTile(r.score)),
            h('td', {}, h('b', {}, r.label), r.brand ? h('span', { class: 'tier' }, ` · #${r.brand.rank.toLocaleString('en-GB')}`) : h('span', { class: 'tier' }, ' · not in the index')),
            h('td', { class: 'hide-sm' }, r.brand ? TIERS.find((t) => t[0] === r.brand.tier)[1] : '—'),
            h('td', { class: 'num' }, r.count),
            h('td', { class: 'num' }, money(r.min, c)),
            h('td', { class: 'num' }, money(r.median, c)),
            h('td', { class: 'num' }, r.bestDeal != null ? dealTile(r.bestDeal, r.score ?? r.bestDeal, `Best ${dealWord().toLowerCase()} among its listings here`) : ''),
          ),
        ),
      ),
    ),
  );
}

function pickBrand(r) {
  f.brand = { key: r.key, label: r.label };
  mode = 'listings';
  limit = PAGE;
  render();
  window.scrollTo({ top: 0 });
}

/** The listings the current view shows, in order (also what Export CSV writes). */
function currentList() {
  if (mode === 'saved') {
    // deal scores are worked out again from the current price history, so they show whether each is still a good price
    return sortItems(enrich(Object.values(saved).map((s) => ({ ...s }))), sort.items); // each keeps the hint it was saved with
  }
  const list = items.filter((i) => passes(i));
  return sortItems(list, sort.items);
}

function render() {
  renderRun();
  renderModes();
  renderFilters();
  renderSort();
  const pill = $('brand-pill');
  pill.replaceChildren(
    f.brand && mode !== 'saved' && mode !== 'brands'
      ? h(
          'span',
          { class: 'pill' },
          f.brand.label,
          h(
            'button',
            {
              type: 'button',
              'aria-label': 'Show all brands',
              onclick: () => {
                f.brand = null;
                render();
              },
            },
            '×',
          ),
        )
      : '',
  );
  const explain = {
    listings: retailScan()
      ? `Discount score = brand score adjusted for the discount off the RRP the listing shows, measured against the brand’s buy-at threshold (the discount worth waiting for). At exactly the threshold the discount score equals the brand score; the price moves it half as far as the raw discount would, and a discount adds at most ${DEAL_MAX_GAIN}, as RRPs are often inflated. Listings without an RRP, or at full price, get no discount score. ✓ marks a listing at or past its brand’s buy-at threshold. The discount score is outlined, green above the brand score and red below, so it isn’t mistaken for a brand rating.`
      : 'Price score = brand score adjusted for price: the total you’d pay (item + buyer protection + postage) against that brand’s typical total for the same kind of item on the same Vinted country site (each keeps its own price history). Prices are only compared within a category: a brand’s T-shirts with its T-shirts, its denim jackets with its jackets, its boots with its boots. At the typical price the price score equals the brand score; half price adds about 12. Condition adds or takes a little. Listings whose title doesn’t say what they are get no price score. A listing far below typical (over 40% for a widely faked brand, over 70% for any) is marked ⚠ unusually cheap instead of being scored up: check it is genuine.',
    brands: 'Each brand in the scan, with its listings that match the filters. Click a brand to see its listings.',
    saved: 'Listings you saved, kept across scans until you remove them. Price scores are worked out again from the latest price history. Filters don’t apply here.',
  }[mode];
  $('explain').textContent = explain;
  $('explain').hidden = !explain;
  if (mode === 'brands') {
    const rows = brandRows(items.filter((i) => passes(i, { ignoreBrand: true })));
    $('count').textContent = plural(rows.length, 'brand');
    renderBrands(rows);
    return;
  }
  const list = currentList();
  $('count').textContent = plural(list.length, 'listing');
  renderGrid(list);
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

function exportCsv() {
  const list = mode === 'brands' ? sortItems(items.filter((i) => passes(i, { ignoreBrand: true })), 'score') : currentList();
  const cols = [
    ['score', (i) => i.score ?? ''],
    ['brand', (i) => i.label],
    ['in_index', (i) => (i.brand ? 'yes' : 'no')],
    ['tier', (i) => i.brand?.tier ?? ''],
    ['rank', (i) => i.brand?.rank ?? ''],
    ['title', (i) => i.title],
    ['deal_score', (i) => i.deal ?? ''],
    ['deal_kind', (i) => (i.deal == null ? '' : i.retail ? 'discount' : 'price')],
    ['flag', (i) => (i.flag === 'cheap' ? 'unusually cheap' : '')],
    ['price', (i) => (i.price > 0 ? i.price : '')],
    ['total_price', (i) => i.totalPrice ?? ''],
    ['rrp', (i) => (i.rrp > 0 ? i.rrp : '')],
    ['discount_pct', (i) => i.discount ?? ''],
    ['typical_total', (i) => i.market?.typical ?? ''],
    ['currency', (i) => i.currency],
    ['category', (i) => i.cat],
    ['size', (i) => i.size],
    ['condition', (i) => i.condition],
    ['favourites', (i) => i.favourites ?? ''],
    ['listed_at', (i) => (i.ageAt ? new Date(i.ageAt).toISOString() : '')],
    ['listed_vinted_words', (i) => i.listed?.[2] ?? ''],
    ['url', (i) => i.url],
  ];
  const cell = (v) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.map((c) => c[0]).join(','), ...list.map((i) => cols.map(([, fn]) => cell(fn(i))).join(','))].join('\n');
  const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: `menswear-index-${fold(agg?.query || 'scan').replace(/ /g, '-') || 'scan'}-${mode}.csv` });
  document.body.append(a);
  a.click();
  setTimeout(() => (URL.revokeObjectURL(a.href), a.remove()), 1000);
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

/** The listing dates kept for each Vinted site the scan and the saved listings are from. */
async function loadListed() {
  const markets = new Set([scanMarket(), ...Object.values(saved).map((s) => MARKET.marketOf(s.url || ''))].filter(Boolean));
  const keys = [...markets].map((m) => MARKET.LISTED_PREFIX + m);
  const got = keys.length ? await api.storage.local.get(keys) : {};
  listed = new Map([...markets].map((m) => [m, new Map(Object.entries(got[MARKET.LISTED_PREFIX + m] || {}))]));
}

// how the reading is going, from the Vinted tab doing it: { queued, pausedUntil, off } or { noTab }
let dateState = null;
let dateTimer = 0;
const missingDates = () => (retailScan() || !agg ? [] : items.filter((i) => !i.listed));
function datesHint() {
  const all = items.length;
  const missing = missingDates().length;
  const where = scanMarket() || 'Vinted';
  if (!all) return '';
  if (!missing) return `From each listing’s page on ${where}.`;
  const done = `${(all - missing).toLocaleString('en-GB')} of ${plural(all, 'listing')} dated.`;
  if (!dateState) return `${done} Reading the rest…`;
  if (dateState.off) return `${done} Listing dates are switched off in the extension’s settings.`;
  if (dateState.noTab) return `${done} Open any ${where} page in a tab to read the rest: the dates come from each listing’s page.`;
  if (dateState.pausedUntil > Date.now())
    return `${done} ${where} asked for a pause; reading again at ${new Date(dateState.pausedUntil).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. Listings without a date are left out when a time is chosen.`;
  const mins = Math.max(1, Math.round((missing * (dateState.gap || 6000)) / 60000));
  return `${done} Reading the rest from ${where}, one at a time (about ${mins} min). Listings without a date are left out when a time is chosen.`;
}
/** Ask an open tab of the scan's Vinted site to read the missing dates, the listings shown first. Repeats until done. */
async function askForDates() {
  clearTimeout(dateTimer);
  const missing = missingDates();
  if (!missing.length || !scanMarket()) return;
  const shown = new Set(mode === 'listings' ? currentList().slice(0, limit).map((i) => i.id) : []);
  const ids = [...missing.filter((i) => shown.has(i.id)), ...missing.filter((i) => !shown.has(i.id))].map((i) => String(i.id));
  try {
    dateState = await api.runtime.sendMessage({ type: 'mi-dates-want', market: scanMarket(), ids, prefer: agg.tabId ?? null });
  } catch {
    dateState = { noTab: true };
  }
  renderSoon();
  dateTimer = setTimeout(askForDates, dateState?.noTab || dateState?.off ? 15000 : 60000);
}

function takeAgg(a) {
  agg = a?.items ? a : null;
  // clothing only (v1.2): shoes and accessories in scans made before then are left out
  const hint = MARKET.hintFromUrl(agg?.startUrl || '');
  items = agg ? enrich(agg.items.filter((i) => !MARKET.nonClothing(i.title, i.hint || hint, [i.brandName])).map((i) => ({ ...i })), hint) : [];
}

let renderTimer = 0;
const renderSoon = () => {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(render, 300);
};

function bindFilters() {
  $('min').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    f.min = v > FILTER_OFF ? v : 0;
    limit = PAGE;
    render();
  });
  $('min-deal').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    f.minDeal = v > FILTER_OFF ? v : 0;
    limit = PAGE;
    render();
  });
  const text = (id, key, remember) =>
    $(id).addEventListener('input', (e) => {
      f[key] = e.target.value;
      limit = PAGE;
      renderSoon();
      if (remember) savePrefs();
    });
  text('price-min', 'priceMin', true);
  text('price-max', 'priceMax', true);
  text('q', 'q');
  $('postage').addEventListener('change', async (e) => {
    const v = parseFloat(e.target.value);
    const currency = cur() || 'GBP';
    // kept for this Vinted site, so another country's postage (in the same currency or not) is left alone
    const postage = { ...(typeof settings.postage === 'object' ? settings.postage : {}), [scanMarket() || currency]: Number.isFinite(v) && v >= 0 ? v : MARKET.DEFAULT_POSTAGE[currency] ?? 0 };
    const cur0 = (await api.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] || {};
    await api.storage.local.set({ [SETTINGS_KEY]: { ...cur0, postage } });
  });
  for (const [id, key] of [
    ['rated', 'rated'],
    ['multi', 'multi'],
  ])
    $(id).addEventListener('change', (e) => {
      f[key] = e.target.checked;
      limit = PAGE;
      render();
    });
  $('reset').addEventListener('click', () => {
    f = blank();
    $('min').value = String(FILTER_OFF);
    $('min-deal').value = String(FILTER_OFF);
    for (const id of ['price-min', 'price-max', 'q']) $(id).value = '';
    savePrefs();
    $('rated').checked = $('multi').checked = false;
    limit = PAGE;
    render();
  });
  $('csv').addEventListener('click', exportCsv);
  $('stop').addEventListener('click', async () => {
    $('stop').disabled = true;
    try {
      if (agg?.tabId != null) await api.tabs.sendMessage(agg.tabId, { type: 'mi-agg-stop', id: agg.id });
    } catch {
      // the tab is gone: mark the scan stopped here
      if (agg) {
        const stopped = { ...agg, status: 'stopped', updatedAt: Date.now() };
        const { items: list, ...meta } = stopped;
        await api.storage.local.set({ [scanKey(agg.id)]: stopped });
        api.runtime.sendMessage({ type: 'mi-scan-index', meta: { ...meta, count: list.length } }).catch(() => {});
      }
    }
    $('stop').disabled = false;
  });
  $('scan-select').addEventListener('change', (e) => {
    location.search = `?scan=${encodeURIComponent(e.target.value)}`;
  });
  $('scan-delete').addEventListener('click', async () => {
    if (scanId == null || !confirm(`Delete the scan “${agg?.query ?? ''}”? Saved listings are kept.`)) return;
    await api.runtime.sendMessage({ type: 'mi-scan-delete', id: scanId });
    const next = scans.find((m) => m.id !== scanId);
    location.search = next ? `?scan=${next.id}` : '';
  });
}

/* ------------------------------------------------------------------ */
/* Scan history                                                        */
/* ------------------------------------------------------------------ */

// Each tab shows one scan, named in its address (results.html?scan=<id>), and keeps showing it while newer
// scans run in other tabs. Opened without one, it picks the latest scan and pins itself to it.
const SCANS_KEY = 'mi-scans';
const scanKey = (id) => `mi-scan-${id}`;
let scanId = null;
let scans = [];

function renderScanMenu() {
  const sel = $('scan-select');
  $('scan-pick').hidden = !scans.length;
  const fmtDate = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const list = scans.some((m) => m.id === scanId) || scanId == null ? scans : [{ id: scanId, query: agg?.query ?? 'This scan', count: items.length, startedAt: agg?.startedAt ?? Date.now() }, ...scans];
  sel.replaceChildren(...list.map((m) => h('option', { value: String(m.id) }, `“${m.query}” · ${plural(m.count ?? 0, 'listing')} · ${fmtDate(m.startedAt)}`)));
  if (scanId != null) sel.value = String(scanId);
}

function setTitle() {
  document.title = agg ? `“${agg.query}” · Menswear Index` : 'Menswear Index · Scan results';
}

function savePrefs() {
  api.storage.local.set({ [PREFS_KEY]: { priceMin: f.priceMin, priceMax: f.priceMax } });
}

/** The Vinted country site this scan is from (vinted.co.uk, vinted.fr, …): its prices and postage are its own. */
const scanMarket = () => MARKET.marketOf(agg?.origin || agg?.startUrl || '');

function showPostage() {
  const currency = cur() || 'GBP';
  $('postage').value = String(MARKET.postageFor(currency, settings, scanMarket()));
  $('postage-currency').textContent = scanMarket() ? `${currency}, ${scanMarket()}` : currency;
}

async function init() {
  const got = await api.storage.local.get([AGG_KEY, SCANS_KEY, DATA_KEY, SETTINGS_KEY, SAVED_KEY, MUTED_KEY, PREFS_KEY, MARKET.STATS_KEY]);
  settings = got[SETTINGS_KEY] || {};
  stats = got[MARKET.STATS_KEY] ?? null;
  const prefs = got[PREFS_KEY] || {};
  f.priceMin = prefs.priceMin ?? '';
  f.priceMax = prefs.priceMax ?? '';
  $('price-min').value = f.priceMin;
  $('price-max').value = f.priceMax;
  scans = got[SCANS_KEY] || [];
  const fromUrl = new URLSearchParams(location.search).get('scan');
  scanId = fromUrl ? Number(fromUrl) : (scans[0]?.id ?? got[AGG_KEY]?.id ?? null);
  // pin this tab to the scan it shows, so it doesn't follow newer scans (and survives a reload)
  if (!fromUrl && scanId != null) history.replaceState(null, '', `?scan=${scanId}`);
  const scan = scanId != null ? (await api.storage.local.get(scanKey(scanId)))[scanKey(scanId)] : null;
  buildBrands(got[DATA_KEY]);
  siteUrl = (got[SETTINGS_KEY]?.endpoint || DEFAULT_SITE).replace(/\/+$/, '');
  saved = got[SAVED_KEY] || {};
  muted = got[MUTED_KEY] || {};
  agg = scan?.items ? scan : null; // which Vinted site, for its listing dates
  await loadListed();
  takeAgg(scan);
  askForDates();
  bindFilters();
  showPostage();
  render();
  renderScanMenu();
  setTitle();
  if (scanId != null && !scan)
    $('view').replaceChildren(h('div', { class: 'empty' }, 'This scan is no longer stored. Choose another from the Scans menu.'));
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const mine = scanId != null && changes[scanKey(scanId)];
    // new typical prices, a changed postage estimate or new brand data: work the deal scores out again
    const restat = changes[MARKET.STATS_KEY] || changes[SETTINGS_KEY];
    if (changes[MARKET.STATS_KEY]) stats = changes[MARKET.STATS_KEY].newValue ?? null;
    if (changes[SETTINGS_KEY]) {
      settings = changes[SETTINGS_KEY].newValue || {};
      showPostage();
    }
    if (changes[DATA_KEY]) buildBrands(changes[DATA_KEY].newValue);
    if ((changes[DATA_KEY] || restat) && !mine) takeAgg(agg);
    if (mine) {
      takeAgg(mine.newValue);
      setTitle();
    }
    if (changes[SCANS_KEY]) {
      scans = changes[SCANS_KEY].newValue || [];
      renderScanMenu();
    }
    if (changes[SAVED_KEY]) saved = changes[SAVED_KEY].newValue || {};
    if (changes[MUTED_KEY]) muted = changes[MUTED_KEY].newValue || {};
    // new listing dates, read by a Vinted tab
    const dated = Object.keys(changes).filter((k) => k.startsWith(MARKET.LISTED_PREFIX) && listed.has(k.slice(MARKET.LISTED_PREFIX.length)));
    for (const k of dated) listed.set(k.slice(MARKET.LISTED_PREFIX.length), new Map(Object.entries(changes[k].newValue || {})));
    if (dated.length && !mine && !restat && !changes[DATA_KEY]) takeAgg(agg);
    if (changes[DATA_KEY] || mine || restat || changes[SAVED_KEY] || changes[MUTED_KEY] || dated.length) renderSoon();
    if (mine) askForDates(); // a running scan has added listings
  });
  // keep "x min ago" and the interrupted check current
  setInterval(renderRun, 30000);
}
init();
