const api = globalThis.browser ?? globalThis.chrome;
const SETTINGS_KEY = 'mi-settings';
const STATUS_KEY = 'mi-status';
const DATA_URL = 'https://raw.githubusercontent.com/Moxxham/fashionbrandranking/main/public/extension.json';
const DEFAULTS = { endpoint: 'https://menswear-index.pages.dev', dataUrl: DATA_URL, enabled: true, showProvisional: false, sites: {}, spotlight: 0 };
const SITES = [
  ['vinted', 'Vinted'],
  ['ssense', 'SSENSE'],
  ['grailed', 'Grailed'],
  ['farfetch', 'Farfetch'],
  ['yoox', 'Yoox'],
  ['ebay', 'eBay'],
];
const $ = (id) => document.getElementById(id);

async function getSettings() {
  const got = await api.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULTS, ...(got[SETTINGS_KEY] || {}) };
}
async function patch(change) {
  const s = await getSettings();
  await api.storage.local.set({ [SETTINGS_KEY]: { ...s, ...change } });
}

const ago = (t) => {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

async function renderStatus() {
  const st = (await api.storage.local.get(STATUS_KEY))[STATUS_KEY];
  if (!st) {
    $('status').textContent = 'No data yet.';
    return;
  }
  const built = st.generatedAt ? new Date(st.generatedAt).toLocaleDateString('en-GB') : 'unknown';
  $('status').textContent = `${(st.count || 0).toLocaleString('en-GB')} brands · data from ${built} · ${st.source === 'remote' ? `synced ${ago(st.syncedAt)}` : st.checkedAt ? `bundled copy, newer than the site’s (checked ${ago(st.checkedAt)})` : 'bundled copy (not yet synced)'}`;
  const err = st.lastError && (!st.syncedAt || st.lastAttempt > st.syncedAt);
  $('error').hidden = !err;
  if (err) $('error').textContent = `Last sync failed: ${st.lastError}`;
}

/* ---------- on this page ---------- */
const BANDS = [
  [80, '#173c70', '#fff'],
  [75, '#3963a1', '#fff'],
  [70, '#b5cde7', '#161514'],
  [65, '#dcd9d3', '#161514'],
  [60, '#e7c0bc', '#161514'],
  [55, '#a74541', '#fff'],
  [0, '#722426', '#fff'],
];
const TIER_SYMBOL = { atelier: '$$$$$', luxury: '$$$$', premium: '$$$', accessible: '$$', mainstream: '$' };
const SPOTLIGHT = [
  [0, 'Off'],
  [70, '70+'],
  [75, '75+'],
  [80, '80+'],
];
let tabId = null;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function renderPage(page) {
  const empty = $('page-empty');
  const list = $('page-list');
  if (page === undefined && tabId != null) {
    try {
      page = await api.tabs.sendMessage(tabId, { type: 'mi-page' });
    } catch {
      page = null; // no content script here (unsupported site, or the page predates the extension)
    }
  }
  renderFilter(page);
  pageState = page;
  renderAgg();
  if (!page) {
    list.hidden = true;
    $('page-count').textContent = '';
    empty.hidden = false;
    empty.textContent = 'Open a listings page on Vinted, SSENSE, Grailed, Farfetch, Yoox or eBay. If one is already open, reload it.';
    return;
  }
  const n = page.brands.length;
  const shownBrands = page.brands.filter((b) => b.shown > 0).length;
  $('page-count').textContent = !n
    ? ''
    : page.shownListings === page.listings
      ? `${plural(n, 'brand')} · ${plural(page.listings, 'listing')}`
      : `${shownBrands} of ${plural(n, 'brand')} · ${page.shownListings} of ${plural(page.listings, 'listing')} showing`;
  if (!n) {
    list.hidden = true;
    empty.hidden = false;
    empty.textContent = `No ranked brands found on this ${page.site} page yet. Scroll to load more listings.`;
    return;
  }
  empty.hidden = true;
  list.hidden = false;
  const scroll = list.scrollTop;
  list.replaceChildren(
    ...page.brands.map((b) => {
      // the tile is always the brand score; the best discount or price score here is said beside it, so a deal
      // score is never shown in the brand-score colours (brands are still ordered by it where they have one)
      const [, bg, fg] = BANDS.find((x) => b.composite >= x[0]);
      const dealKind = page.siteId === 'vinted' ? 'price score' : 'discount score';
      const top = b.rank && page.total ? Math.max(1, Math.round((b.rank / page.total) * 100)) : null;
      const li = document.createElement('li');
      const gone = b.shown === 0;
      li.className = gone ? 'gone' : '';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.title = gone ? `No ${b.name} listings showing: all hidden by a filter` : `Jump to ${b.name} on the page`;
      if (gone) btn.setAttribute('aria-disabled', 'true');
      // whether the brand still has a tile on screen
      const vis = document.createElement('span');
      vis.className = `vis ${gone ? 'off' : 'on'}`;
      vis.textContent = gone ? '' : '✓';
      vis.setAttribute('aria-label', gone ? 'Not showing' : 'Showing');
      const score = document.createElement('span');
      score.className = 'score';
      score.style.background = bg;
      score.style.color = fg;
      score.textContent = String(Math.round(b.composite));
      score.title = 'Brand score';
      const mid = document.createElement('span');
      mid.style.minWidth = '0';
      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = b.name;
      const sub = document.createElement('div');
      sub.className = 'sub';
      sub.textContent = `${b.bestDeal != null ? `Best ${dealKind} ${Math.round(b.bestDeal)} · ` : ''}${b.provisional ? 'Not ranked' : `Top ${top}%`} · ${TIER_SYMBOL[b.tier]} · ${b.shown === b.count ? plural(b.count, 'listing') : gone ? `${plural(b.count, 'listing')}, all hidden` : `${b.shown} of ${b.count} showing`}${b.provisional ? ' · provisional' : ''}`;
      mid.append(name, sub);
      const right = document.createElement('span');
      right.className = 'buy';
      right.textContent = b.buys ? `✓ ${b.buys} buy${b.buys === 1 ? '' : 's'}` : '';
      if (b.bestDiscount != null) right.title = `Best discount here: ${b.bestDiscount}% (buy at ${b.buyAt}%+)`;
      btn.append(vis, score, mid, right);
      btn.addEventListener('click', () => !gone && api.tabs.sendMessage(tabId, { type: 'mi-reveal', id: b.id }).catch(() => {}));
      li.append(btn);
      return li;
    }),
  );
  list.scrollTop = scroll;
}

/* ---------- score filter (lives in the page, so it resets when the page reloads) ---------- */
const FILTER_OFF = 40; // the slider's lowest stop means no filter
let filterSynced = false;
const sliderMin = () => Number($('filter-min').value);

function renderFilter(page) {
  $('filter').hidden = !page;
  if (!page) return;
  // take the page's current filter once, so the 2-second refresh doesn't fight the slider
  if (!filterSynced) {
    filterSynced = true;
    $('filter-min').value = String(page.filter.min > FILTER_OFF ? page.filter.min : FILTER_OFF);
    $('filter-unrated').checked = page.filter.unrated;
    $('filter-sort').checked = !!page.filter.sort;
  }
  $('filter-unrated-row').hidden = !page.unratedFilter;
  const min = sliderMin();
  $('filter-value').textContent = min > FILTER_OFF ? `${min}` : 'Off';
  const on = min > FILTER_OFF || (page.unratedFilter && $('filter-unrated').checked);
  $('filter-note').textContent = on
    ? `${plural(page.filteredOut, 'listing')} hidden. For this page only: reloading or closing the tab shows everything again.`
    : 'For this page only: reloading or closing the tab shows everything again.';
}

async function sendFilter() {
  const min = sliderMin();
  $('filter-value').textContent = min > FILTER_OFF ? `${min}` : 'Off';
  try {
    const page = await api.tabs.sendMessage(tabId, {
      type: 'mi-filter',
      min: min > FILTER_OFF ? min : 0,
      unrated: $('filter-unrated').checked,
      sort: $('filter-sort').checked,
    });
    renderPage(page);
  } catch {
    /* the page went away */
  }
}

/* ---------- scan several pages (Vinted, Yoox) ---------- */
const AGG_KEY = 'mi-agg';
let pageState = null;
let lastAgg = null; // a summary of the latest scan, without its listings
// each results tab is pinned to one scan, so opening a new scan never changes tabs already open
const resultsUrl = (id) => api.runtime.getURL(id != null ? `results.html?scan=${id}` : 'results.html');
// a run whose tab stopped reporting (closed, or navigated away) counts as interrupted
const aggLive = (a) => a?.status === 'running' && Date.now() - a.updatedAt < 90000;

function takeAgg(a) {
  lastAgg = a ? { ...a, count: a.count ?? a.items?.length ?? 0, items: undefined } : null;
}

// Yoox has no listings API, so a Yoox scan always steps through the pages in its tab
const RETAIL_HINT =
  'Collects every listing from this Yoox page and the ones after it into one list: it scrolls each page so every listing loads, then clicks the next-page arrow. There you can filter by score, price and category, compare brands, rank listings by deal score (brand score adjusted for the discount against the RRP the listing shows), and save listings. Leave the tab open while it scans.';
let vintedHint = '';

function renderAgg() {
  const supported = !!pageState?.aggregate?.supported;
  const retail = pageState?.aggregate?.site === 'yoox';
  $('agg').hidden = !supported && !lastAgg;
  const running = aggLive(lastAgg);
  $('agg-controls').hidden = !supported || running;
  $('agg-buttons-row').hidden = retail;
  vintedHint ||= $('agg-hint').textContent;
  $('agg-hint').textContent = retail ? RETAIL_HINT : vintedHint;
  $('agg-stop').hidden = !running;
  $('agg-open').hidden = !lastAgg;
  $('agg-count').textContent = lastAgg ? plural(lastAgg.count, 'listing') : '';
  if (!lastAgg) {
    $('agg-status').textContent = '';
    return;
  }
  const how =
    lastAgg.method === 'api' ? 'reading in the background' : lastAgg.method === 'pages' ? (lastAgg.retail ? 'clicking the next-page arrow' : 'clicking through the page buttons') : 'starting';
  const of = lastAgg.totalPages ? Math.min(lastAgg.maxPages, lastAgg.totalPages - lastAgg.startPage + 1) : lastAgg.maxPages;
  $('agg-status').textContent = running
    ? `Scanning page ${Math.min(lastAgg.pagesDone + 1, of)} of ${of}, ${how}…`
    : `Last scan: “${lastAgg.query}”, ${plural(lastAgg.pagesDone, 'page')}${lastAgg.status === 'stopped' ? ', stopped' : lastAgg.status === 'running' ? ', interrupted' : ''} · ${ago(lastAgg.updatedAt)}`;
  $('agg-error').hidden = !lastAgg.error;
  $('agg-error').textContent = lastAgg.error || '';
}

async function startAgg() {
  const btn = $('agg-start');
  btn.disabled = true;
  btn.textContent = 'Starting…';
  try {
    const st = await api.tabs.sendMessage(tabId, {
      type: 'mi-agg-start',
      pages: Number($('agg-pages').value),
      tabId,
      method: $('agg-buttons').checked ? 'pages' : 'auto',
    });
    if (st?.error) throw new Error(st.error);
    // a background read doesn't need this tab, so show the results; clicking through pages needs this tab, so open them behind it
    await api.tabs.create({ url: resultsUrl(st?.id), active: st?.method === 'api' });
  } catch (e) {
    $('agg-error').hidden = false;
    $('agg-error').textContent = e?.message?.includes('Receiving end') ? `Reload the ${pageState?.site || 'Vinted'} page, then try again.` : String(e?.message || e);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Scan';
  }
}

/* ---------- brands not in the index (kept by the background in mi-unknown) ---------- */
const UNKNOWN_KEY = 'mi-unknown';
const unknownNames = async () =>
  Object.values((await api.storage.local.get(UNKNOWN_KEY))[UNKNOWN_KEY] || {}).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));

async function renderUnknown() {
  const n = (await unknownNames()).length;
  $('unknown-count').textContent = plural(n, 'brand');
  for (const id of ['unknown-copy', 'unknown-download', 'unknown-clear']) $(id).disabled = !n;
}

function bindUnknown() {
  const flash = (id, text, back) => {
    $(id).textContent = text;
    setTimeout(() => ($(id).textContent = back), 1200);
  };
  $('unknown-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText((await unknownNames()).join('\n'));
      flash('unknown-copy', 'Copied', 'Copy list');
    } catch {
      flash('unknown-copy', 'Couldn’t copy', 'Copy list');
    }
  });
  $('unknown-download').addEventListener('click', async () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`${(await unknownNames()).join('\n')}\n`], { type: 'text/plain' }));
    a.download = 'menswear-index-unknown-brands.txt';
    document.body.append(a);
    a.click();
    setTimeout(() => (URL.revokeObjectURL(a.href), a.remove()), 1000);
  });
  // two clicks to clear (Firefox popups can't show confirm())
  let armed = 0;
  $('unknown-clear').addEventListener('click', async () => {
    if (!armed) {
      $('unknown-clear').textContent = 'Click again to clear';
      armed = setTimeout(() => ((armed = 0), ($('unknown-clear').textContent = 'Clear')), 3000);
      return;
    }
    clearTimeout(armed);
    armed = 0;
    $('unknown-clear').textContent = 'Clear';
    await api.storage.local.set({ [UNKNOWN_KEY]: {} });
  });
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[UNKNOWN_KEY]) renderUnknown();
  });
  renderUnknown();
}

function renderSpotlight(current) {
  $('spotlight').replaceChildren(
    ...SPOTLIGHT.map(([v, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.setAttribute('aria-pressed', String(current === v));
      b.addEventListener('click', async () => {
        await patch({ spotlight: v });
        renderSpotlight(v);
        setTimeout(renderPage, 400); // the page rescans when settings change
      });
      return b;
    }),
  );
}

async function init() {
  const s = await getSettings();
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id ?? null;
  renderSpotlight(s.spotlight || 0);
  bindUnknown();
  $('filter-min').addEventListener('input', sendFilter);
  $('filter-unrated').addEventListener('change', sendFilter);
  $('filter-sort').addEventListener('change', sendFilter);
  takeAgg((await api.storage.local.get(AGG_KEY))[AGG_KEY]);
  $('agg-start').addEventListener('click', startAgg);
  $('agg-open').addEventListener('click', () => api.tabs.create({ url: resultsUrl(lastAgg?.id) }));
  $('agg-stop').addEventListener('click', () => {
    api.tabs.sendMessage(lastAgg?.tabId ?? tabId, { type: 'mi-agg-stop', id: lastAgg?.id }).catch(() => {});
  });
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[AGG_KEY]) {
      takeAgg(changes[AGG_KEY].newValue);
      renderAgg();
    }
  });
  renderPage();
  // keep the list current while the popup is open (infinite scroll keeps adding listings)
  setInterval(() => renderPage(), 2000);
  $('enabled').checked = s.enabled;
  $('provisional').checked = s.showProvisional;
  $('endpoint').value = s.endpoint;
  for (const [id, name] of SITES) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = s.sites?.[id] !== false;
    box.addEventListener('change', async () => {
      const cur = await getSettings();
      await patch({ sites: { ...cur.sites, [id]: box.checked } });
    });
    label.append(box, ` ${name}`);
    $('sites').append(label);
  }
  $('enabled').addEventListener('change', (e) => patch({ enabled: e.target.checked }));
  $('provisional').addEventListener('change', (e) => patch({ showProvisional: e.target.checked }));
  $('save').addEventListener('click', async () => {
    const v = $('endpoint').value.trim().replace(/\/+$/, '');
    if (!/^https:\/\/[^/\s]+/.test(v)) {
      $('error').hidden = false;
      $('error').textContent = 'Enter the site address, starting https://';
      return;
    }
    await patch({ endpoint: v });
    $('save').textContent = 'Saved';
    setTimeout(() => ($('save').textContent = 'Save'), 1200);
  });
  $('data-url').value = s.dataUrl || DATA_URL;
  $('save-data').addEventListener('click', async () => {
    const v = $('data-url').value.trim() || DATA_URL;
    if (!/^https:\/\/[^/\s]+\/.+\.json$/.test(v)) {
      $('error').hidden = false;
      $('error').textContent = 'Enter the address of a .json file, starting https://';
      return;
    }
    $('data-url').value = v;
    await patch({ dataUrl: v });
    $('save-data').textContent = 'Saved';
    setTimeout(() => ($('save-data').textContent = 'Save'), 1200);
  });
  $('sync').addEventListener('click', async () => {
    $('sync').disabled = true;
    $('sync').textContent = 'Syncing…';
    await api.runtime.sendMessage({ type: 'mi-sync' });
    $('sync').disabled = false;
    $('sync').textContent = 'Sync now';
    renderStatus();
  });
  renderStatus();
  // data may still be seeding or syncing when the popup opens
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes[STATUS_KEY] || changes['mi-data'])) renderStatus();
  });
}
init();
