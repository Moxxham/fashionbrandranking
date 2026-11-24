/* Menswear Index — background (MV3 service worker in Chrome, event page in Firefox).
 *
 * Keeps the brand lookup in storage.local: seeded from the copy bundled with
 * the extension on install, then refreshed daily from the extension.json
 * published in the public GitHub repo (or another data address set in the
 * popup), a static file, so there is no API to run or pay for.
 */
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

async function ensureAlarm() {
  if (!(await api.alarms.get(ALARM))) api.alarms.create(ALARM, { periodInMinutes: 24 * 60, delayInMinutes: 1 });
}

api.runtime.onInstalled.addListener(async () => {
  await migrateScans();
  await seedFromBundle();
  await ensureAlarm();
  sync();
});
api.runtime.onStartup?.addListener(async () => {
  await seedFromBundle();
  await ensureAlarm();
});
api.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) sync();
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
  if (msg?.type === 'mi-scan-delete' && msg.id != null) {
    deleteScan(msg.id).then(() => sendResponse(true));
    return true;
  }
  return false;
});
