/* Menswear Index — background (MV3 service worker in Chrome, event page in Firefox).
 *
 * Keeps the brand lookup in storage.local: seeded from the copy bundled with
 * the extension on install, then refreshed daily from the extension.json
 * published in the public GitHub repo (or another data address set in the
 * popup), a static file, so there is no API to run or pay for.
 */
// market.js is loaded first by the manifest in Firefox; Chrome's service worker imports it here
if (typeof importScripts === 'function' && !globalThis.MIMarket) importScripts('market.js');
const api = globalThis.browser ?? globalThis.chrome;
const DATA_KEY = 'mi-data';
const STATUS_KEY = 'mi-status';
const SETTINGS_KEY = 'mi-settings';
const ALARM = 'mi-daily-sync';
// the data file is the one published in the public GitHub repo, refreshed with every push; the site address is for badge links
const DATA_URL = 'https://raw.githubusercontent.com/Moxxham/fashionbrandranking/main/public/extension.json';
const DEFAULTS = { endpoint: 'https://menswear-index.pages.dev', dataUrl: DATA_URL, enabled: true, showProvisional: false, sites: {}, spotlight: 0 };

const valid = (d) => d && d.v === 1 && Array.isArray(d.brands) && d.brands.length > 100 && Array.isArray(d.brands[0]) && Array.isArray(d.dimensions);

async function settings() {
  const got = await api.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULTS, ...(got[SETTINGS_KEY] || {}) };
}

const newer = (a, b) => Date.parse(a?.generatedAt || 0) > Date.parse(b?.generatedAt || 0);

/** Use the copy bundled with the extension when storage is empty or holds older data (e.g. after an update). */
async function seedFromBundle() {
  const got = await api.storage.local.get([DATA_KEY, STATUS_KEY]);
  const res = await fetch(api.runtime.getURL('data/brands.json'));
  const data = await res.json();
  if (!valid(data)) return;
  if (valid(got[DATA_KEY]) && !newer(data, got[DATA_KEY])) return;
  const prev = got[STATUS_KEY] || {};
  await api.storage.local.set({
    [DATA_KEY]: data,
    [STATUS_KEY]: { source: 'bundled', count: data.brands.length, generatedAt: data.generatedAt, syncedAt: null, lastError: prev.lastError, lastAttempt: prev.lastAttempt, url: prev.url },
  });
}

async function sync() {
  const { dataUrl } = await settings();
  const url = dataUrl || DATA_URL;
  const prev = (await api.storage.local.get(STATUS_KEY))[STATUS_KEY] || {};
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!valid(data)) throw new Error('unexpected data format');
    // never replace newer data (e.g. a freshly bundled copy) with an older published file
    const cur = (await api.storage.local.get(DATA_KEY))[DATA_KEY];
    if (valid(cur) && newer(cur, data)) {
      await api.storage.local.set({ [STATUS_KEY]: { ...prev, lastError: null, lastAttempt: Date.now(), checkedAt: Date.now(), url } });
      return { ok: true, count: cur.brands.length, older: true };
    }
    await api.storage.local.set({
      [DATA_KEY]: data,
      [STATUS_KEY]: { source: 'remote', count: data.brands.length, generatedAt: data.generatedAt, syncedAt: Date.now(), url },
    });
    return { ok: true, count: data.brands.length };
  } catch (e) {
    // fetch() reports DNS failures, offline and CORS problems all as a bare TypeError ("Failed to fetch")
    const host = new URL(url).host;
    const error = e instanceof TypeError ? `couldn’t reach ${host}. Check the site is deployed at that address.` : String(e.message || e);
    await api.storage.local.set({ [STATUS_KEY]: { ...prev, lastError: error, lastAttempt: Date.now(), url } });
    return { ok: false, error };
  }
}

/* ---------- scan history (results of "Scan several pages") ---------- */
// Each scan is stored under mi-scan-<id>; mi-scans lists their summaries, newest first, and mi-agg is the
// latest one's summary. Updates are queued so scans saving at the same time can't overwrite each other's entry.
const AGG_KEY = 'mi-agg';
const SCANS_KEY = 'mi-scans';
const MAX_SCANS = 50;
const scanKey = (id) => `mi-scan-${id}`;
let scanQueue = Promise.resolve();
const queueScans = (fn) => (scanQueue = scanQueue.then(fn).catch((e) => console.warn('scan index', e)));

function indexScan(meta) {
  return queueScans(async () => {
    const list = (await api.storage.local.get(SCANS_KEY))[SCANS_KEY] || [];
    const next = [meta, ...list.filter((m) => m.id !== meta.id)].sort((a, b) => b.startedAt - a.startedAt);
    const dropped = next.splice(MAX_SCANS);
    await api.storage.local.set({ [SCANS_KEY]: next });
    if (dropped.length) await api.storage.local.remove(dropped.map((m) => scanKey(m.id)));
  });
}

function deleteScan(id) {
  return queueScans(async () => {
    const got = await api.storage.local.get([SCANS_KEY, AGG_KEY]);
    const next = (got[SCANS_KEY] || []).filter((m) => m.id !== id);
    await api.storage.local.remove(scanKey(id));
    await api.storage.local.set({ [SCANS_KEY]: next });
    if (got[AGG_KEY]?.id === id) {
      if (next[0]) await api.storage.local.set({ [AGG_KEY]: next[0] });
      else await api.storage.local.remove(AGG_KEY);
    }
  });
}

/** Earlier versions kept a single scan, with its listings, in mi-agg: move it into the history. */
async function migrateScans() {
  const a = (await api.storage.local.get(AGG_KEY))[AGG_KEY];
  if (!a || !Array.isArray(a.items)) return;
  const { items, ...meta } = a;
  const summary = { ...meta, count: items.length };
  await api.storage.local.set({ [scanKey(a.id)]: a, [AGG_KEY]: summary });
  await indexScan(summary);
}

/* ---------- brands not in the index ---------- */
// Names the sites label as a listing's brand that aren't in the data, to be scored later: { folded name: name as
// first seen }. Names only, no counts. A name leaves the list once the data has it (after a sync with new brands).
const UNKNOWN_KEY = 'mi-unknown';
const UNKNOWN_MAX = 5000;
const { fold } = globalThis.MIMarket;
let unknownQueue = Promise.resolve();
const queueUnknown = (fn) => (unknownQueue = unknownQueue.then(fn).catch((e) => console.warn('unknown brands', e)));

/**
 * Folded names the list leaves out: every scored brand's name and aliases (not provisional placeholders) and the
 * data's `skip` list, names checked and found not to be a men's clothing brand (scripts/not-brands.mjs).
 */
async function knownNames() {
  const data = (await api.storage.local.get(DATA_KEY))[DATA_KEY];
  const known = new Set(data?.skip ?? []);
  // provisional brands (row[9]) carry placeholder scores, so they stay on the list until really scored (audit F9)
  for (const row of data?.brands ?? []) if (!row[9]) for (const k of [row[1], ...(row[2] || [])]) known.add(fold(k));
  return known;
}

// A seller's item description typed in the brand field, not a brand: "Herren Jacke", "Doudoune homme",
// "Mens puffer jacket size M". Matched on the folded name; garment words in the marketplaces' languages.
const DESCRIPTION =
  /\b(jackets?|jacke[nt]?|[a-z]+jacke[nt]?|giacc(a|he|one)|giubbin[oi]|giubbott[oi]|piumin[oi]|cappott[oi]|doudounes?|manteaux?|vestes?|blousons?|chaquetas?|abrigos?|mantel|[a-z]+mantel|coats?|puffer|parkas?|hoodies?|pullovers?|sudaderas?|camisetas?|camicie|[a-z]*hemd|winterjas|herren|hombre|mens|men s|size|taille)\b/;
const isDescription = (k) => DESCRIPTION.test(k);

const addUnknown = (names) =>
  queueUnknown(async () => {
    const known = await knownNames();
    const list = (await api.storage.local.get(UNKNOWN_KEY))[UNKNOWN_KEY] || {};
    let changed = false;
    for (const name of names) {
      const k = fold(name);
      if (!k || known.has(k) || list[k] || isDescription(k) || Object.keys(list).length >= UNKNOWN_MAX) continue;
      list[k] = String(name).replace(/\s+/g, ' ').trim().slice(0, 60);
      changed = true;
    }
    if (changed) await api.storage.local.set({ [UNKNOWN_KEY]: list });
  });

const pruneUnknown = () =>
  queueUnknown(async () => {
    const list = (await api.storage.local.get(UNKNOWN_KEY))[UNKNOWN_KEY];
    if (!list) return;
    const known = await knownNames();
    const kept = Object.fromEntries(Object.entries(list).filter(([k]) => !known.has(k) && !isDescription(k)));
    if (Object.keys(kept).length !== Object.keys(list).length) await api.storage.local.set({ [UNKNOWN_KEY]: kept });
  });

api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[DATA_KEY]) pruneUnknown();
});

/* ---------- discounts seen on retail sites (calibration) ---------- */
// mi-discounts: { "<site>|<tier>": { n, h: [count per whole percent 0–100] } }, one count per listing. The badge
// tooltip compares a discount with these. mi-discount-seen keeps the most recent listing keys so a listing seen
// again isn't counted twice.
const DISCOUNTS_KEY = 'mi-discounts';
const DISCOUNT_SEEN_KEY = 'mi-discount-seen';
const DISCOUNT_SEEN_MAX = 20000;
const TIER_IDS = ['atelier', 'luxury', 'premium', 'accessible', 'mainstream'];
let discountQueue = Promise.resolve();

const addDiscounts = (siteId, items) =>
  (discountQueue = discountQueue
    .then(async () => {
      const got = await api.storage.local.get([DISCOUNTS_KEY, DISCOUNT_SEEN_KEY]);
      const stats = got[DISCOUNTS_KEY] || {};
      const seenList = got[DISCOUNT_SEEN_KEY] || [];
      const seen = new Set(seenList);
      let changed = false;
      for (const it of items) {
        const d = Math.round(Number(it?.d));
        const key = `${siteId}:${it?.key}`;
        if (!it?.key || !TIER_IDS.includes(it.tier) || !(d >= 1 && d <= 100) || seen.has(key)) continue;
        seen.add(key);
        seenList.push(key);
        const k = `${siteId}|${it.tier}`;
        const s = (stats[k] ??= { n: 0, h: new Array(101).fill(0) });
        s.h[d]++;
        s.n++;
        changed = true;
      }
      if (changed) await api.storage.local.set({ [DISCOUNTS_KEY]: stats, [DISCOUNT_SEEN_KEY]: seenList.slice(-DISCOUNT_SEEN_MAX) });
    })
    .catch((e) => console.warn('discounts', e)));

/* ---------- market prices (the deal score's price history) ---------- */
// Listings arrive from the content script (pages browsed and scans); they're saved to IndexedDB and the typical
// prices are rebuilt a few seconds later and published to storage, where the pages read them.
const { saveObservations, allObservations, pruneObservations, migrateObservations, buildStats, observation, STATS_KEY } = globalThis.MIMarket;
let statsTimer = 0;
let marketQueue = Promise.resolve();

async function rebuildStats() {
  const data = (await api.storage.local.get(DATA_KEY))[DATA_KEY];
  const tiers = new Map((data?.brands ?? []).map((row) => [row[0], row[5]]));
  const stats = buildStats(await allObservations(), (id) => tiers.get(id) ?? null);
  await api.storage.local.set({ [STATS_KEY]: stats });
  return stats;
}
const rebuildSoon = (ms = 4000) => {
  clearTimeout(statsTimer);
  statsTimer = setTimeout(() => rebuildStats().catch((e) => console.warn('market stats', e)), ms);
};

function addListings(rows) {
  marketQueue = marketQueue.then(() => saveObservations(rows.filter(Boolean))).catch((e) => console.warn('market save', e));
  return marketQueue.then(() => rebuildSoon());
}

/** Seed the price history from scans saved before it existed. */
async function seedMarketFromScans() {
  await migrateObservations(); // listings saved before each Vinted site had its own history
  const all = await api.storage.local.get(null);
  const rows = [];
  // only Vinted scans: the history holds Vinted prices, and a Yoox scan's prices are retail
  for (const [k, scan] of Object.entries(all))
    if (k.startsWith('mi-scan-') && Array.isArray(scan?.items) && !scan.retail && (scan.site ?? 'Vinted') === 'Vinted')
      for (const it of scan.items) if (!globalThis.MIMarket.nonClothing(it.title, it.hint)) rows.push(observation(it, scan.updatedAt || Date.now()));
  await addListings(rows);
  await pruneObservations();
  await rebuildStats();
}

async function ensureAlarm() {
  if (!(await api.alarms.get(ALARM))) api.alarms.create(ALARM, { periodInMinutes: 24 * 60, delayInMinutes: 1 });
}

/** Listing dates read by an earlier version (since removed): deleted. */
async function dropListingDates() {
  const keys = Object.keys(await api.storage.local.get(null)).filter((k) => k.startsWith('mi-listed-'));
  if (keys.length) await api.storage.local.remove(keys);
  await api.storage.session?.remove('mi-vinted-tabs').catch(() => {});
}

api.runtime.onInstalled.addListener(async () => {
  dropListingDates().catch(() => {});
  await migrateScans();
  seedMarketFromScans().catch((e) => console.warn('market seed', e));
  await seedFromBundle();
  await ensureAlarm();
  sync();
});
api.runtime.onStartup?.addListener(async () => {
  await seedFromBundle();
  await ensureAlarm();
});
api.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) {
    sync();
    pruneObservations().then(rebuildStats).catch(() => {});
  }
});
api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'mi-sync') {
    sync().then(sendResponse);
    return true; // async response
  }
  if (msg?.type === 'mi-scan-index' && msg.meta?.id) {
    indexScan(msg.meta).then(() => sendResponse(true));
    return true;
  }
  if (msg?.type === 'mi-market-add' && Array.isArray(msg.items)) {
    addListings(msg.items.map((it) => observation(it))).then(() => sendResponse(true));
    return true;
  }
  if (msg?.type === 'mi-discount-add' && typeof msg.site === 'string' && Array.isArray(msg.items)) {
    addDiscounts(msg.site, msg.items.slice(0, 500)).then(() => sendResponse(true));
    return true;
  }
  if (msg?.type === 'mi-open-results' && msg.id != null) {
    // a Vinted brand sweep starts its scan after reloading the tab, when the popup that would open the results has closed
    api.tabs.create({ url: api.runtime.getURL(`results.html?scan=${encodeURIComponent(msg.id)}`), active: false, ...(Number.isInteger(msg.tabId) ? { openerTabId: msg.tabId } : {}) }).then(
      () => sendResponse(true),
      () => sendResponse(false),
    );
    return true;
  }
  if (msg?.type === 'mi-unknown-add' && Array.isArray(msg.names)) {
    addUnknown(msg.names.slice(0, 500)).then(() => sendResponse(true));
    return true;
  }
  if (msg?.type === 'mi-market-rebuild') {
    rebuildStats().then(() => sendResponse(true), () => sendResponse(false));
    return true;
  }
  if (msg?.type === 'mi-scan-delete' && msg.id != null) {
    deleteScan(msg.id).then(() => sendResponse(true));
    return true;
  }
  return false;
});
