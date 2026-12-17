/* Menswear Index — marketplace overlay (content script).
 *
 * Finds brand names on product grids and listings, and injects a badge with
 * the brand's index score, tier and a breakdown tooltip. Where the page shows
 * both an RRP and a sale price, the badge shows a deal score instead: the
 * index score adjusted for the discount against the brand's buy-at threshold. Badges render in shadow DOM so site CSS can't reach them;
 * a MutationObserver picks up cards added by infinite scroll. From the popup, listings scoring
 * below a chosen level can be hidden until the page reloads, and the grid sorted by score.
 * On Vinted, Yoox and Momox Fashion, the aggregate mode collects every listing across several result pages
 * for the results tab (results.html).
 */
(() => {
  'use strict';
  if (window.__menswearIndex) return;
  window.__menswearIndex = true;

  const api = globalThis.browser ?? globalThis.chrome;

  // When the extension is reloaded or updated, this copy of the script keeps running in tabs already open, cut off
  // from the extension: its calls throw "Extension context invalidated" straight away (not as a rejected promise).
  // So messages go through send(), and once the extension is gone this copy stops watching the page.
  let dead = false;
  const alive = () => {
    try {
      return !dead && !!api.runtime?.id;
    } catch {
      return false;
    }
  };
  const stopHooks = [];
  function shutdown() {
    if (dead) return;
    dead = true;
    for (const fn of stopHooks) {
      try {
        fn();
      } catch {
        /* already stopped */
      }
    }
  }
  function send(msg) {
    if (!alive()) return shutdown();
    try {
      api.runtime.sendMessage(msg).catch((e) => /context invalidated/i.test(e?.message) && shutdown());
    } catch {
      shutdown();
    }
  }
  const DATA_KEY = 'mi-data';
  const SETTINGS_KEY = 'mi-settings';
  const DEFAULT_SITE = 'https://menswear-index.pages.dev';
  const DIM_LABELS = {
    material: 'Material',
    construction: 'Construction',
    design: 'Design',
    longevity: 'Longevity',
    value: 'Value',
    reputation: 'Reputation',
    consistency: 'Consistency',
    transparency: 'Transparency',
  };
  const TIERS = {
    atelier: ['Atelier', '$$$$$'],
    luxury: ['Luxury', '$$$$'],
    premium: ['Premium', '$$$'],
    accessible: ['Accessible', '$$'],
    mainstream: ['Mainstream', '$'],
  };
  // same bands and colours as the site
  const BANDS = [
    [80, 'Exceptional', '#173c70', '#fff'],
    [75, 'Excellent', '#3963a1', '#fff'],
    [70, 'Strong', '#b5cde7', '#161514'],
    [65, 'Solid', '#dcd9d3', '#161514'],
    [60, 'Fair', '#e7c0bc', '#161514'],
    [55, 'Weak', '#a74541', '#fff'],
    [0, 'Poor', '#722426', '#fff'],
  ];
  const band = (v) => BANDS.find((b) => v >= b[0]);
  // whole points: scores move in 2-point steps, so a decimal would claim precision the data lacks (methodology v1.1)
  const fmt = (v) => String(Math.round(v));

  // A deal score sits on its own scale beside the brand score: an outlined tile coloured by how far the price moves
  // it from the brand score (green above, red below, grey within a point), never by the brand-score bands. It is
  // called the discount score on retail sites (from the RRP) and the price score on Vinted (from price history).
  const DEAL_TONE = {
    good: ['#1d6b3a', '#eaf4ec'],
    bad: ['#8a2b2b', '#f8e9e7'],
    even: ['#5c5750', '#f1efea'],
    cheap: ['#7a4f00', '#fbf1dc'],
  };
  const toneOf = (deal, brandScore) => (deal - brandScore >= 1 ? 'good' : deal - brandScore <= -1 ? 'bad' : 'even');

  // Discount score: the index score adjusted for the price paid, only where the page shows the RRP.
  // The buy-at formula moves the threshold 0.9 discount points per index point, so the
  // price-adjusted score is index + (discount - threshold) / 0.9. RRPs are often inflated, so
  // the deal score is weighted towards the brand: it averages the index score with that
  // price-adjusted score (so the price moves it half as far either way), and a discount can add
  // at most DEAL_MAX_GAIN. At exactly the threshold the deal score equals the index score.
  const DEAL_RATE = 0.9;
  const DEAL_WEIGHT = 0.5;
  const DEAL_MAX_GAIN = 15;
  const dealGain = (brand, discount) => (DEAL_WEIGHT * (discount - brand.buyAt)) / DEAL_RATE;
  // At full price (0% off) there is no discount to score: the listing keeps the brand score and says "Full price",
  // rather than dropping ~30 points into the red as if full price were a bad buy.
  const dealScore = (brand, discount) =>
    discount == null || discount <= 0
      ? null
      : Math.round(Math.max(0, Math.min(100, brand.composite + Math.min(DEAL_MAX_GAIN, dealGain(brand, discount)))) * 10) / 10;
  // (on Vinted, which shows no RRPs, the deal score comes from the price history instead: see market.js)

  /* ------------------------------------------------------------------ */
  /* Sites                                                               */
  /* ------------------------------------------------------------------ */

  // Brand-label elements common across retailers (exact-match only).
  const GENERIC_LABEL =
    '[itemprop="brand"],[data-testid*="brand" i],[data-test*="brand" i],[class*="brandName" i],[class*="brand-name" i],[class*="designerName" i],[class*="designer-name" i]';

  /**
   * label: elements whose whole text is a brand name.
   * card:  product cards; the brand is read from structured data, a "Brand:" title
   *        attribute, an exact-text leaf, or the start of a listing title.
   * title: listing-title elements whose text starts with the brand (eBay).
   * fullPrice: the site sells new at retail, so a lone unstruck price is the RRP (0% off).
   *        Only where verified on real markup; resale sites never qualify.
   * item:  the grid cell around each listing, hidden whole by the score filter so the grid closes
   *        up. Only where verified on real markup; elsewhere the filter hides the card itself.
   * deal:  how the deal score is worked out, each site on its own, never from another site's prices:
   *        'rrp'     a retailer selling new: the listing's own discount off the RRP it shows, against the
   *                  brand's buy-at threshold (a threshold for buying new at a discount)
   *        'history' Vinted: the listing's price against typical prices on that same Vinted country site
   *                  (vinted.co.uk, vinted.fr, …), from listings the extension has seen there (market.js)
   *        null      resale without a price history (Grailed, eBay): no deal score. A struck-through price
   *                  there is the seller's earlier asking price, not an RRP, so the buy-at threshold doesn't apply.
   */
  const SITES = [
    { id: 'vinted', name: 'Vinted', host: /(^|\.)vinted\.[a-z.]+$/, label: '[data-testid$="--description-title"]', card: null, title: null, item: '[data-testid="grid-item"]', deal: 'history' },
    { id: 'ssense', name: 'SSENSE', host: /(^|\.)ssense\.com$/, label: '', card: 'a[href*="/product/"]', title: null, fullPrice: true, deal: 'rrp' },
    { id: 'grailed', name: 'Grailed', host: /(^|\.)grailed\.com$/, label: '[class*="designer" i]', card: 'a[href*="/listings/"]', title: null, deal: null },
    // Momox Fashion (checked on the live site, November 2026): a Shopify shop of second-hand clothes, one domain with
    // country paths (/de-at, /de-eu, /fr-fr). Each listing is a <product-card data-item-brand="…"
    // data-item-category-2="titlecat_clothing|titlecat_accessoires|…">, the brand shown in
    // <p class="product-title"><strong data-title>. Its struck-through price is Momox's own earlier price for a used
    // piece, not an RRP, so no discount score: resale, like Grailed.
    {
      id: 'momox',
      name: 'Momox Fashion',
      host: /(^|\.)momoxfashion\.com$/,
      label: 'product-card [data-title]',
      card: 'product-card',
      title: null,
      deal: null,
      brandAttr: 'data-item-brand',
      scope: { attr: 'data-item-category-2', clothing: 'titlecat_clothing' },
      // "Scan several pages": the grid is drawn in the browser (fetched pages hold no listings), so the scan reads
      // each card's data-item-* attributes and clicks the page bar's next control, a <div data-page="N"> that turns
      // the page in place (?page=N). Recommendation sliders on the page also hold product cards: only the grid counts.
      scan: {
        cards: 'collection-grid product-card',
        next: 'collection-pagination .collection-next-page',
        pages: 'collection-pagination [data-page]',
        current: 'collection-pagination [data-selected="true"]',
      },
    },
    // Farfetch also sells pre-owned pieces in the same grids: those get no RRP deal score (see preOwned)
    { id: 'farfetch', name: 'Farfetch', host: /(^|\.)farfetch\.com$/, label: '[data-component="ProductCardBrandName"],[data-component="ProductBrand"]', card: 'a[href*="/shopping/"]', title: null, deal: 'rrp' },
    // Yoox (checked on the live site, November 2026): <article data-variant="16406867HF"><a href="/it/16406867HF/item">
    // … <span class="item-data"><div><strong>BURBERRY</strong><span>Giubbotti</span></div> and prices tagged
    // data-ta="current-price", "retail-price" (the RRP) and "minimum-price" (the EU 30-day low, not an RRP)
    {
      id: 'yoox',
      name: 'Yoox',
      host: /(^|\.)yoox\.com$/,
      label: '[class*="brand" i],.item-data strong',
      card: 'a[href*="/item"]',
      title: null,
      deal: 'rrp',
      prices: { now: '[data-ta="current-price"]', rrp: '[data-ta="retail-price"]' },
      itemType: '.item-data strong ~ span:not(.mi-badge-host)', // the badge sits right after the brand
    },
    // END. (checked on the live site, December 2026): a Shopify shop since 2026; the German store is /en-eu/ in euros
    // (the old /de/ paths are gone). Each listing is <li class="ais-Hits-item"><article class="prd-Card"> with no brand
    // element: the brand starts the title, <h3 class="prd-Card_Title">Stone Island Nylon Metal EcoNyl Down Vest</h3>.
    // On sale: <s class="prd-Price_RegularPrice"> (the RRP) and <span class="prd-Price_SalePrice">; at full price only
    // <span class="prd-Price">€390</span>, so a lone price is the RRP.
    {
      id: 'end',
      name: 'END.',
      host: /(^|\.)endclothing\.com$/,
      label: '',
      card: 'li.ais-Hits-item',
      title: '.prd-Card_Title',
      item: 'li.ais-Hits-item',
      fullPrice: true,
      deal: 'rrp',
      prices: { now: '.prd-Price_SalePrice', rrp: '.prd-Price_RegularPrice' },
    },
    // TK Maxx (checked on the live German site, December 2026; tkmaxx.de redirects to tkmaxx.com/de/de/): each listing
    // is <li class="c-product-grid__item"><a class="c-product-card"> with the brand in
    // <div class="c-product-card__text--brand"><strong> WILLIAM HUNT </strong>, the price in
    // .c-product-card__price-val and the RRP as <span class="c-product-card__rrp"> UVP <span>1.170,00 €</span></span>.
    // When TK Maxx has cut its own price, the price is .c-product-card__sale-price, with its earlier price struck
    // through (.c-product-card__was-price): that is TK Maxx's own price, not an RRP, so the discount is still
    // measured against the UVP. An off-price store: a listing without a UVP is not "full price", so no fullPrice.
    {
      id: 'tkmaxx',
      name: 'TK Maxx',
      host: /(^|\.)tkmaxx\.(com|de)$/,
      label: '.c-product-card__text--brand strong',
      card: 'a.c-product-card',
      title: null,
      item: 'li.c-product-grid__item',
      deal: 'rrp',
      prices: { now: '.c-product-card__price-val, .c-product-card__sale-price', rrp: '.c-product-card__rrp' },
      // "Scan several pages": TK Maxx has no page bar. Its "Mehr anzeigen" button (<div class="c-load-more">
      // <button class="load-more-btn">) adds the next 72 listings to the same grid, under a count ("Du hast 72 von
      // 445 Produkten gesehen"), so the scan clicks it and reads each new batch of cards.
      more: { button: '.c-load-more .load-more-btn', count: '.c-load-more .result-count-text', link: 'a.c-product-card', id: /\/p\/(\d+)/, name: '.c-product-card__text--label', photo: 'img.c-product-card__thumbnail' },
    },
    // Zalando (checked on the live German site, December 2026): class names are generated, so only the structure is
    // relied on. Each listing is an <article> in a grid <li>; its <header> holds <h3><span>Calvin Klein</span>
    // <span>3 PACK - Kurze Boxershorts - black</span></h3> and a <section> of prices, each a <p>: the price ("ab
    // 33,85 €"), then any reference price with its label, struck through, and a percentage. "Regulärer Preis" /
    // "Regular price" is the regular price, used as the RRP. "Medianpreis" (the median price of the last month) and
    // the 30-day low are neither an RRP nor what you pay, so they are ignored, and a card showing only those has no
    // discount (not "full price"). A lone price is full price.
    {
      id: 'zalando',
      name: 'Zalando',
      host: /(^|\.)zalando\.[a-z.]+$/,
      label: 'article header h3 > span:first-child',
      card: 'article',
      title: null,
      item: 'li:has(article header h3)',
      fullPrice: true,
      deal: 'rrp',
    },
    // About You (checked on the live German site, December 2026): each listing is <li data-testid="productTileTracker-…">
    // with the brand in [data-testid="brandName"], the name in "productName", the price in "finalPrice" and, on sale,
    // the earlier price in "originalPrice" ("Originally: € 59.99" / "Ursprünglich"), used as the RRP. The unlabelled
    // "last lowest price" beside it is the 30-day low and isn't read. A lone price is full price.
    {
      id: 'aboutyou',
      name: 'About You',
      host: /(^|\.)aboutyou\.[a-z.]+$/,
      label: '[data-testid="brandName"]',
      card: 'li[data-testid^="productTileTracker"]',
      title: null,
      item: 'li[data-testid^="productTileTracker"]',
      fullPrice: true,
      deal: 'rrp',
      prices: { now: '[data-testid="finalPrice"]', rrp: '[data-testid="originalPrice"]' },
      // "Scan several pages": no page bar. The grid grows by 30 listings each time an empty marker under it
      // (<div data-testid="loadTriggerIntersectionObserver">) comes into view, so the scan scrolls it into view
      // and reads each new batch. ?page=N returns the first 30 again, so pages can't be fetched.
      more: {
        trigger: '[data-testid="loadTriggerIntersectionObserver"]',
        link: 'li[data-testid^="productTileTracker"] a[href*="/p/"]',
        id: /-(\d+)(?:[?#]|$)/,
        name: '[data-testid="productName"]',
        photo: 'img',
      },
    },
    // Lounge by Zalando (members only; read from a saved logged-in page, zalando-lounge.de/articles/categories/…,
    // 17 December 2026): each listing is <li id="article-IC142F0M7-K11-0"> holding a [data-testid="lux-article-card"].
    // Its link holds the brand, followed by a screen-reader-only span with the model, type and colour
    // (<span>Icepeak<span class="sr-only">- BYHALIA - Softshelljacke - dunkelblau</span></span>), which is left out
    // when the brand is read. Prices: "UVP <span class="line-through">99,99 €</span>", used as the RRP, then the
    // bold reduced price <span class="text-function-100">57,90 €</span>; footnote marks sit in <sup>s outside both.
    {
      id: 'lounge',
      name: 'Lounge by Zalando',
      host: /(^|\.)zalando-lounge\.[a-z.]+$/,
      label: '[data-testid="article-card-content"] > a > span:first-child',
      card: '[data-testid="lux-article-card"]',
      title: null,
      item: 'li[id^="article-"]',
      fullPrice: true,
      deal: 'rrp',
      prices: { now: 'div.font-bold > span.text-function-100', rrp: 'span.line-through' },
      heading: '[data-testid="campaign-header"] h3, [data-testid="breadcrumbs-wrapper"] [data-testid="last-item"]',
      // "Scan several pages": no page bar or button; 60 more listings load when the end of the grid is reached, so
      // the scan scrolls the last listing into view, then to the bottom of the page. The total is "628 Artikel".
      more: {
        trigger: 'li[id^="article-"]:last-of-type',
        bottom: true,
        total: '[data-testid="tags-wrapper"] [role="status"], #sub-header-mobile',
        link: 'li[id^="article-"] a[href*="/articles/"]',
        id: /\/articles\/([A-Z0-9]+-[A-Z0-9]+)/i,
        name: 'a[href*="/articles/"] .sr-only',
        photo: 'img',
      },
    },
    // Slam Jam (checked on the live site, slamjam.com/en-de/, 17 December 2026): a Shopify shop. Each listing is
    // <li class="product-grid__item"> with the brand in <p class="vendor">. Its <div class="price"> gets the class
    // price--on-sale when reduced: then the price is .price__sale .price-item--sale ("€299,00 EUR (35%)") and the
    // RRP the struck .price__sale s.price-item--regular. At full price only .price__regular shows; the hidden sale
    // block then holds a struck "€0,00" placeholder, which is never read.
    {
      id: 'slamjam',
      name: 'Slam Jam',
      host: /(^|\.)slamjam\.com$/,
      label: 'p.vendor',
      card: 'li.product-grid__item',
      title: null,
      item: 'li.product-grid__item',
      fullPrice: true,
      deal: 'rrp',
      prices: {
        now: '.price--on-sale .price__sale .price-item--sale, .price:not(.price--on-sale) .price__regular .price-item--regular',
        rrp: '.price--on-sale .price__sale s.price-item--regular',
      },
    },
    {
      id: 'ebay',
      name: 'eBay',
      host: /(^|\.)ebay\.[a-z.]+$/,
      deal: null,
      label: '',
      card: 'li.s-item, li.s-card, .s-item, .s-card',
      title: '.s-item__title, .s-card__title, .x-item-title__mainTitle, h1.x-item-title',
    },
  ];
  const site = SITES.find((s) => s.host.test(location.hostname));
  if (!site) return;

  /* ------------------------------------------------------------------ */
  /* Matching                                                            */
  /* ------------------------------------------------------------------ */

  const fold = (s) =>
    String(s)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/['’`.]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  // Brand names that are also everyday words: matched only where the page labels
  // the text as a brand, never by scanning card text or listing titles.
  const COMMON = new Set(
    'on next gap head hope folk lee arena element elements baker money industry spin noir reason valor faded malibu helium hera apollo curated cos mango market wilson rebel legends closed frame closure sunflower blend hunter champion express theory crew vince coach guess bench animal patrick rhythm insight former quasi hockey hype luke mida berna premise fawn reserved ale antigua antler armada atoms bark barracuda bather beams bianco blenders boast bodega bonsai brokers buff calibre castro challenger chapeau cherokee chums commas commoners copa cyclone date diverse doppler druids fanatics flexi frau fulton furor gerry gilbert giro gotcha grasshoppers grinders held henderson herringbone highlander holden homage hydrogen icicle incarnation ingram janus kipling knox laredo lexington lumberjack madness madras mains merlin monos morrison myths outil oxbow painkiller parkside pedro peerless pistil planks pronounce quay ramsey reef richards rifle roadster roar royalties rusty sibling silhouette skins snipe snitch stafford swims think topper troubadour tween unrecorded velour victoria westbury woodland zephyr blackstone barrett saddlebred hathaway holloway dobbs delong bowen george lauren essentials picture result review crane craft scott revolution surplus puffa maul imperial guru disclaimer joseph ombre freddy pioneer analog addict childish mystic dope minimum suitable smog signum anvil markup messagerie morris collusion carrera gas arte scotch russell richmond lois gipsy blanco bonobo creeks def sinner whistler yakuza cat caterpillar h2o ftp heine ragman humor calamar calliope sonrisa palto gaudi bermudes mousqueton censured bexley martes bonfire komodo parlez'.split(
      ' ',
    ),
  );
  // multi-word names that are also everyday phrases
  for (const p of ['being human', 'hot topic', 'plan b', 'first ascent', 'junk food', 'family first', 'free country', 'the executive', 'outdoor products', 'sense of place', 'wild country', 'five ten', 'more mile', 'mad rock', 'fresh service', 'retro brand', 'far afield', 'native youth', 'town team', 'blue marble', 'blue industry', 'la paz', 'white sand', 'white stag', 'the mountain', 'first down', 'field and stream', 'honor the gift', 'just don', 'just hype', 'space available', 'night addict', 'the idle man', 'king apparel', 'soft goat', 'rock creek', 'rock experience', 'red bridge', 'key largo', 'sea ranch', 'sea barrier', 'sun valley', 'blue inc', 'best mountain', 'peak mountain', 'north bend', 'north ridge', 'silver creek', 'canadian classics', 'canadian peak', 'american college', 'american retro', 'new man', 'bee inspired', 'mac in a sac', 'crane sports', 'result urban', 'my brand', 'service works', 'hi gear', 'port and company', 'the stronghold', 'studio total', 'club of gents', 'cross jeans', 'gentleman farmer', 'maison standards', 'another influence', 'twisted soul', 'original marines', 'urban classics', 'public possession', 'reclaimed vintage', 'the couture club', 'terrace cult', 'atlas for men', 'in extenso'])
    COMMON.add(p);

  let index = new Map(); // folded name/alias -> brand
  let settings = { enabled: true, showProvisional: false, sites: {}, endpoint: DEFAULT_SITE, spotlight: 0 };
  let total = 0; // ranked brands: provisional placeholders aren't ranked
  let maxKeyWords = 1;
  // folded names and aliases of every scored brand. Provisional brands are left out on purpose: their scores are
  // placeholders, so their names go to the unscored-brands list like any other brand still to be scored (audit F9).
  let known = new Set();

  function buildIndex(data) {
    const map = new Map();
    total = data.ranked ?? data.brands.filter((r) => !r[9]).length;
    const dims = data.dimensions;
    maxKeyWords = 1;
    known = new Set();
    const rankKey = (r) => r ?? Infinity;
    for (const row of data.brands) {
      const [id, name, aliases, composite, rank, tier, buyAt, scores, category, provisional, meta = {}] = row;
      if (!provisional) for (const k of [name, ...aliases]) known.add(fold(k));
      if (provisional && !settings.showProvisional) continue;
      const brand = {
        id,
        name,
        composite,
        rank,
        tier,
        buyAt,
        scores: Object.fromEntries(dims.map((d, i) => [d, scores[i]])),
        category,
        provisional: !!provisional,
        range: [meta.lo ?? composite, meta.hi ?? composite],
        sourced: !!meta.src,
        licensed: !!meta.lic,
        era: meta.era ?? null,
        counterfeit: !!meta.cf,
        undifferentiated: !!meta.und,
        neutralBuild: !!meta.nb, // no build evidence: build published at the neutral score (v1.2)
        evidenceBuild: !!meta.be, // build scored from recorded evidence
        movedFrom: meta.mv ?? null, // moved from footwear or accessories: rated on its clothing only
        clothingReview: !!meta.cr, // best known for shoes or accessories: rated on its clothing
      };
      const keys = [name, ...aliases].map(fold).filter(Boolean);
      keys.forEach((k, i) => {
        // a brand's own name beats another brand's alias; otherwise the higher-ranked brand keeps the key
        const prev = map.get(k);
        if (!prev || (i === 0 && !prev.own) || (prev.own === (i === 0) && rankKey(prev.brand.rank) > rankKey(rank))) map.set(k, { brand, own: i === 0 });
        maxKeyWords = Math.max(maxKeyWords, k.split(' ').length);
      });
    }
    index = map;
  }

  const lookup = (text, { allowCommon }) => {
    const k = fold(text);
    if (!k || k.length > 60) return null;
    const hit = index.get(k);
    if (!hit) return null;
    if (!allowCommon && (COMMON.has(k) || k.length < 3)) return null;
    return hit.brand;
  };

  /* ------------------------------------------------------------------ */
  /* Brands not in the index                                             */
  /* ------------------------------------------------------------------ */

  // A name the site labels as a listing's brand that isn't in the data goes to a list in storage (mi-unknown,
  // kept by the background), to be scored later. Only names: no counts. The popup copies or downloads the list.
  const NOT_BRANDS = new Set(
    [
      'other', 'others', 'other brand', 'other brands', 'autre', 'autres', 'autre marque', 'andere', 'andere marke', 'altro', 'altre marche', 'otro', 'otra marca', 'otros', 'overig', 'inne',
      'unbranded', 'no brand', 'no label', 'without brand', 'unknown', 'unknown brand', 'brand', 'brands', 'designer', 'designers', 'generic', 'none', 'n a', 'na',
      'handmade', 'homemade', 'hand made', 'custom', 'vintage', 'fait main', 'handgemacht', 'fatto a mano', 'hecho a mano',
      'sans marque', 'ohne marke', 'senza marca', 'sin marca', 'geen merk', 'bez marki', 'bez znacky', 'marque inconnue',
      'new', 'sale', 'sold', 'new arrival', 'new season', 'exclusive', 'sponsored', 'promoted',
    ].map(fold),
  );
  const unknownSeen = new Set();
  let unknownBatch = [];
  let unknownTimer = 0;

  /** Notes a labelled brand name that isn't in the data. */
  function noteUnknown(text) {
    const name = String(text || '').replace(/\s+/g, ' ').trim();
    const k = fold(name);
    if (!k || !known.size || known.has(k) || unknownSeen.has(k)) return;
    unknownSeen.add(k);
    // something that reads as a name: 2-40 characters, a letter in it, at most 5 words, not a price, size or label
    if (name.length < 2 || name.length > 40 || !/\p{L}/u.test(name) || k.split(' ').length > 5) return;
    if (NOT_BRANDS.has(k) || /%|^\W*\d+\W*$/.test(name) || looksLikePrice(cleanPrice(name))) return;
    unknownBatch.push(name);
    if (!unknownTimer)
      unknownTimer = setTimeout(() => {
        unknownTimer = 0;
        const names = unknownBatch;
        unknownBatch = [];
        send({ type: 'mi-unknown-add', names });
      }, 2000);
  }

  /** Longest brand name the text starts with ("Barbour Bedale wax jacket" -> Barbour). */
  function lookupPrefix(text) {
    const words = fold(text).split(' ').slice(0, maxKeyWords);
    for (let n = words.length; n > 0; n--) {
      const k = words.slice(0, n).join(' ');
      const hit = index.get(k);
      if (hit && !COMMON.has(k) && k.length >= 3) return hit.brand;
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Prices                                                              */
  /* ------------------------------------------------------------------ */

  // a short text that is a number with a currency marker, allowing a few stray characters around it
  const PRICE_RE = /^[^\d]{0,5}\d[\d.,\s]*[^\d]{0,5}$/;
  const CURRENCY_RE = /[£$€¥]|\b(?:usd|gbp|eur|chf|sek|dkk|nok|pln|zł|kr|kč|ft|lei)\b/i;
  // words a price may carry in the same element ("NOW £ 46", "RRP £298", "£ 298 (-84%)"), stripped before reading it
  const PRICE_WORDS = /^(?:now|sale price|sale|our price|price|rrp|was|reference price|ref\.? price|original price|originally|ursprünglich|retail price|list price|regular price|regulärer preis|uvp|statt|ab|from)\s*:?\s*/i;
  const PRICE_PCT = /\s*\(?\s*[-−–]?\s*\d{1,2}\s*%\s*\)?\s*$/; // "(-84%)", "-25%", or Slam Jam's "(35%)"
  const cleanPrice = (t) => t.trim().replace(PRICE_WORDS, '').replace(PRICE_PCT, '');
  const looksLikePrice = (t) => PRICE_RE.test(t) && CURRENCY_RE.test(t);
  const isLeaf = (el) => el.childElementCount === 0;
  // a price the page calls the RRP in words, without striking it through (Yoox: "Reference price £ 298", "Prezzo retail € 1.990"),
  // in English, Italian, French, German, Spanish and Dutch
  const RRP_LABEL =
    /\b(?:rrp|was|reference price|ref\.? price|original price|retail price|list price|regular price|compare at|uvp|statt|prezzo retail|prezzo di listino|prezzo originale|prezzo consigliato|prix de vente conseill[ée]|prix d'origine|prix initial|prix retail|ursprünglich|unverbindliche preisempfehlung|precio original|precio de venta recomendado|pvpr|adviesprijs|oorspronkelijke prijs)\b/i;
  // the EU's "lowest price in the last 30 days", and Zalando's "median price" of the last month: shown beside sale
  // prices, but neither the RRP nor what you pay
  const LOW30_LABEL = /lowest price|30[- ]?(?:day|gg|giorni|jours|tage|días|dagen)|prezzo più basso|prix le plus bas|niedrigste[rn]? preis|precio más bajo|laagste prijs|median|mittelpreis|prix médian|prezzo mediano|precio medio/i;
  const low30 = (el) => {
    for (let n = el, d = 0; n && d < 3; n = n.parentElement, d++) {
      if (n.matches?.('[data-ta="minimum-price"]')) return true;
      // the label belongs to this price only within a block holding no other price (Zalando: <p>Medianpreis: 44,95 €
      // -25%</p> beside <p>ab 33,85 €</p>, whose shared parent holds both)
      if (d > 0 && (n.textContent.match(PRICE_COUNT) || []).length > 1) return false;
      if (d > 0 && n.textContent.length <= 60 && LOW30_LABEL.test(n.textContent)) return true;
    }
    return false;
  };
  const PRICE_COUNT = /[£$€¥]\s?\d|\d[\d.,]*\s?(?:€|kr|zł|eur|usd|gbp)\b/gi;
  function labelledRrp(el) {
    if (RRP_LABEL.test(el.textContent)) return true;
    for (let n = el, d = 0; n && d < 3; n = n.parentElement, d++) {
      // a label just before the price, or before the block holding it
      const prev = n.previousElementSibling;
      if (prev && prev.textContent.length <= 30 && !/\d/.test(prev.textContent) && RRP_LABEL.test(prev.textContent)) return true;
      // a small block holding this price and its label, and no other price
      if (d > 0 && n.textContent.length <= 40 && (n.textContent.match(PRICE_COUNT) || []).length === 1 && RRP_LABEL.test(n.textContent)) return true;
    }
    return false;
  }

  function parseAmount(text) {
    let t = text.replace(/[^\d.,]/g, '');
    if (!t) return NaN;
    const lastComma = t.lastIndexOf(',');
    const lastDot = t.lastIndexOf('.');
    if (lastComma >= 0 && lastDot >= 0) {
      // both: the later one is the decimal point
      t = lastComma > lastDot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, ''); // 1.234,56 / 1,234.56
    } else if (lastComma >= 0 || lastDot >= 0) {
      // one kind: thousands when it repeats or has exactly three digits after it (£1,000, €1.290), else the decimal point (€12,50)
      const sep = lastComma >= 0 ? ',' : '.';
      const thousands = t.split(sep).length > 2 || t.length - t.lastIndexOf(sep) - 1 === 3;
      t = thousands ? t.split(sep).join('') : t.replace(sep, '.');
    }
    return parseFloat(t);
  }

  // an RRP is struck through by markup, by computed style, or by a class name that says so
  const WAS_CLASS = /line-?through|strike|old-?price|was-?price|original-?price|price-?before|retail-?price/i;
  const struck = (el) =>
    !!el.closest('s, del, strike') ||
    /line-through/.test(getComputedStyle(el).textDecorationLine || '') ||
    [el, el.parentElement].some((n) => n && WAS_CLASS.test(`${n.className || ''} ${n.getAttribute?.('data-test') || ''} ${n.getAttribute?.('data-testid') || ''}`));

  /**
   * Discount (%) when the card shows an RRP (struck through, or labelled "RRP", "Was",
   * "Reference price" and so on) and a lower current price. On a
   * full-price retailer, a single unstruck price is the RRP itself, so 0. Otherwise null.
   */
  /** The prices shown inside an element, each marked as an RRP (struck through or labelled) or not. */
  function pricesIn(node) {
    // a site that tags its prices (Yoox): read exactly those, whatever language the labels are in
    const tagged = site.prices && node.querySelector?.(site.prices.now);
    if (tagged) {
      // the innermost element holding just a price, else the tagged element itself when its text reads as one after
      // its label is taken off (END.: <s class="prd-Price_RegularPrice"><span hidden>Regular price</span>€55</s>)
      const priceLeaf = (el) =>
        (el && [el, ...el.querySelectorAll('*')].reverse().find((e) => isLeaf(e) && looksLikePrice(cleanPrice(e.textContent)))) ||
        (el && looksLikePrice(cleanPrice(el.textContent.replace(/\s+/g, ' '))) ? el : null);
      return [
        [priceLeaf(tagged), false],
        [priceLeaf(node.querySelector(site.prices.rrp)), true],
      ]
        .filter(([el]) => el)
        .map(([el, was]) => ({ el, value: parseAmount(cleanPrice(el.textContent)), was }))
        .filter((p) => p.value > 0);
    }
    // a 30-day low or median price is kept as a reference (ref), which is neither the RRP nor the price
    return [...node.querySelectorAll('span, div, p, s, del, strong, b, ins, mark, em')]
      .filter((el) => isLeaf(el) && el.textContent.trim().length <= 32 && looksLikePrice(cleanPrice(el.textContent)))
      .map((el) => (low30(el) ? { el, value: parseAmount(cleanPrice(el.textContent)), was: false, ref: true } : { el, value: parseAmount(cleanPrice(el.textContent)), was: struck(el) || labelledRrp(el) }))
      .filter((p) => p.value > 0);
  }

  function readDiscount(from) {
    let node = from;
    for (let depth = 0; depth < 7 && node && node !== document.body; depth++, node = node.parentElement) {
      const prices = pricesIn(node);
      if (!prices.length) continue;
      const was = prices.filter((p) => p.was).map((p) => p.value);
      const now = prices.filter((p) => !p.was && !p.ref).map((p) => p.value);
      if (!now.length) return null;
      // one price and nothing struck through: full price on a retailer, unknown anywhere else
      // (two different unstruck prices could be a sale we failed to read, so they stay unknown; so does a price
      // shown against only a 30-day low or median price: reduced, but from no RRP)
      if (!was.length) return site.fullPrice && new Set(now).size === 1 && !prices.some((p) => p.ref) ? 0 : null;
      const rrp = Math.max(...was);
      const cur = Math.min(...now);
      if (!(cur < rrp)) return null;
      return Math.round((1 - cur / rrp) * 100);
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* UI                                                                  */
  /* ------------------------------------------------------------------ */

  const siteUrl = () => (settings.endpoint || DEFAULT_SITE).replace(/\/+$/, '');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const BADGE_CSS = `
    :host { all: initial; }
    button { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; gap: 4px; height: 18px; padding: 0 5px 0 0;
      font: 600 10.5px/1 Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: #161514; background: #fbfaf7;
      border: 1px solid #b3ada1; border-radius: 2px; cursor: pointer; white-space: nowrap; letter-spacing: 0; }
    button:focus-visible { outline: 2px solid #161514; outline-offset: 1px; }
    .score { display: inline-flex; align-items: center; height: 100%; padding: 0 4px; font-variant-numeric: tabular-nums; }
    .tier { color: #5c5750; font-weight: 500; }
    .sep { color: #8a8478; font-weight: 500; margin: 0 -2px; }
    .score + .sep { margin-left: 0; }
    .verdict { font-weight: 600; }
    .buy { color: #173c70; } .wait { color: #722426; } .full { color: #5c5750; font-weight: 500; }
    .deal { display: inline-flex; align-items: center; height: 14px; padding: 0 3px; border: 1px solid; border-radius: 2px; font-variant-numeric: tabular-nums; }
    .prov { opacity: .6; }
  `;

  function makeBadge(brand, discount, market, cat, why) {
    const host = document.createElement('span');
    host.className = 'mi-badge-host';
    host.style.cssText = 'all:initial;display:inline-block;vertical-align:middle;margin:0 0 0 6px;position:relative;z-index:2;line-height:0;';
    const root = host.attachShadow({ mode: 'open' });
    // the brand score: a filled tile in its band's colour; a deal score: an outlined tile in its own tones
    const tile = (v) => `<span class="score" style="background:${band(v)[2]};color:${band(v)[3]}">${fmt(v)}</span>`;
    const dealTile = (text, tone) => `<span class="deal" style="color:${DEAL_TONE[tone][0]};background:${DEAL_TONE[tone][1]};border-color:${DEAL_TONE[tone][0]}">${text}</span>`;
    const tier = `<span class="tier">${TIERS[brand.tier][1]}</span>`;
    const name = esc(brand.name);
    let inner;
    let aria;
    if (market?.flag === 'cheap') {
      // Vinted, far below the typical price: not scored as a bargain, since that is also how fakes look
      inner = `${tile(brand.composite)}${tier}${dealTile('⚠ Check', 'cheap')}`;
      aria = `${name} scores ${fmt(brand.composite)}; unusually cheap at ${market.total.toFixed(2)} total against a typical ${market.typical.toFixed(2)}: check it is genuine`;
    } else if (market) {
      // Vinted: the brand score, then the price score from this site's price history
      inner = `${tile(brand.composite)}<span class="sep">→</span>${dealTile(fmt(market.deal), toneOf(market.deal, brand.composite))}${tier}`;
      aria = `${name} scores ${fmt(brand.composite)}; price score ${fmt(market.deal)} at ${market.total.toFixed(2)} total against a typical ${market.typical.toFixed(2)}`;
    } else {
      // retail: with an RRP discount, the discount score and a verdict; at full price, the brand score and "Full price"
      const deal = dealScore(brand, discount);
      if (deal != null) {
        const verdict = discount >= brand.buyAt ? '<span class="verdict buy">✓ Buy</span>' : '<span class="verdict wait">Wait</span>';
        inner = `${tile(brand.composite)}<span class="sep">→</span>${dealTile(fmt(deal), toneOf(deal, brand.composite))}${tier}${verdict}`;
        aria = `${name} scores ${fmt(brand.composite)}; discount score ${fmt(deal)} at ${discount}% off, against a buy-at threshold of ${brand.buyAt}%`;
      } else if (discount === 0) {
        inner = `${tile(brand.composite)}${tier}<span class="verdict full">Full price</span>`;
        aria = `${name} scores ${fmt(brand.composite)}, ${band(brand.composite)[1]}; full price, buy at ${brand.buyAt}% off or more`;
      } else {
        inner = `${tile(brand.composite)}${tier}`;
        aria = `${name} scores ${fmt(brand.composite)}, ${band(brand.composite)[1]}`;
      }
    }
    root.innerHTML = `<style>${BADGE_CSS}</style><button type="button" class="${brand.provisional ? 'prov' : ''}" aria-label="Menswear Index: ${aria}">${inner}</button>`;
    const btn = root.querySelector('button');
    const show = () => tooltip.show(btn, brand, discount, market, cat, why);
    btn.addEventListener('mouseenter', show);
    btn.addEventListener('focus', show);
    btn.addEventListener('mouseleave', () => tooltip.hide());
    btn.addEventListener('blur', () => tooltip.hide());
    // badges sit inside product links: don't follow them, open the dossier instead
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      window.open(`${siteUrl()}/#brand/${encodeURIComponent(brand.id)}`, '_blank', 'noopener');
    });
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart']) btn.addEventListener(t, (e) => e.stopPropagation());
    return host;
  }

  /** One shared tooltip on <body>, so card overflow:hidden can't clip it. */
  const tooltip = (() => {
    let host, root, box, hideTimer;
    const css = `
      :host { all: initial; }
      .tip { position: fixed; z-index: 2147483647; width: 264px; padding: 12px 14px; background: #fbfaf7; color: #161514; border: 1px solid #161514;
        box-shadow: 0 8px 24px rgba(0,0,0,.18); font: 12px/1.4 Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; pointer-events: none; }
      .name { font-size: 14px; font-weight: 600; margin: 0 0 2px; }
      .meta { color: #5c5750; font-size: 11px; margin: 0 0 8px; }
      .head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
      .head:has(+ .head) { margin-bottom: 6px; }
      .score { font-size: 15px; font-weight: 600; padding: 3px 6px; font-variant-numeric: tabular-nums; }
      .band { font-size: 11px; color: #5c5750; }
      .dims { display: grid; grid-template-columns: 82px 1fr 22px; gap: 3px 8px; align-items: center; font-size: 11px; }
      .bar { height: 4px; background: #dcd7cd; } .bar i { display: block; height: 100%; background: #3a3834; }
      .num { text-align: right; font-variant-numeric: tabular-nums; }
      .buy { margin-top: 10px; padding-top: 8px; border-top: 1px solid #dcd7cd; font-size: 11.5px; }
      .ok { color: #173c70; font-weight: 600; } .no { color: #722426; font-weight: 600; }
      .foot { margin-top: 8px; font-size: 10.5px; color: #5c5750; }
      .prov { margin-top: 6px; font-size: 10.5px; color: #722426; }
      .deal { font-size: 15px; font-weight: 600; padding: 2px 5px; border: 1px solid; font-variant-numeric: tabular-nums; }
      .note { margin-top: 6px; font-size: 10.5px; color: #3a3834; }
      .undiff { grid-column: 1 / -1; font-size: 10px; color: #5c5750; margin: -1px 0 2px; }
      .ctx { margin-top: 4px; color: #5c5750; font-size: 10.5px; }
    `;
    function ensure() {
      if (host?.isConnected) return;
      host = document.createElement('div');
      host.style.cssText = 'all:initial;position:fixed;top:0;left:0;z-index:2147483647;';
      root = host.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>${css}</style><div class="tip" hidden></div>`;
      box = root.querySelector('.tip');
      document.body.appendChild(host);
    }
    function show(anchor, b, discount, market, cat, why) {
      ensure();
      clearTimeout(hideTimer);
      const [, label, bg, fg] = band(b.composite);
      const [tierName, tierSym] = TIERS[b.tier];
      const cheap = market?.flag === 'cheap';
      const ds = cheap ? null : market ? market.deal : dealScore(b, discount);
      const dealName = market ? 'Price score' : 'Discount score';
      // the four build dimensions, when scored as one judgement, show as one bar (audit F2)
      const bar = (labelText, v) => `<span>${labelText}</span><span class="bar"><i style="width:${v}%"></i></span><span class="num">${v}</span>`;
      const BUILD = ['material', 'construction', 'longevity', 'consistency'];
      const buildNote = b.neutralBuild
        ? 'Not yet assessed from evidence: shown at the neutral score, not inferred from price'
        : 'Material, construction, longevity and consistency not yet assessed separately';
      const dims = b.neutralBuild || b.undifferentiated
        ? bar('Build quality', Math.round(BUILD.reduce((s, d) => s + b.scores[d], 0) / BUILD.length)) +
          `<span class="undiff">${buildNote}</span>` +
          ['design', 'value', 'reputation', 'transparency'].map((d) => bar(DIM_LABELS[d], b.scores[d])).join('')
        : Object.keys(DIM_LABELS)
            .map((d) => bar(DIM_LABELS[d], b.scores[d]))
            .join('');
      const off = discount >= b.buyAt ? `<span class="ok">✓ ${discount}% off</span>` : `<span class="no">${discount}% off</span>`;
      const gap =
        ds >= 100
          ? 'capped at 100'
          : discount != null && dealGain(b, discount) > DEAL_MAX_GAIN
            ? `${DEAL_MAX_GAIN} above the brand score, the most a discount can add (RRPs are often inflated)`
            : `${fmt(Math.abs(ds - b.composite))} ${ds >= b.composite ? 'above' : 'below'} the brand score`;
      // how this discount compares with the discounts this browser has seen for the same tier on this site
      const ctx = discount > 0 && !why ? discountContext(b.tier, discount) : null;
      const money = (v) => v.toFixed(2);
      const catName = (c) => (MARKET?.CATEGORY_LABEL[c] ?? c).toLowerCase();
      const marketText = () => {
        const basis =
          market.basis === 'tier'
            ? `${TIERS[b.tier][0]} ${catName(market.cat)} (${market.nTier} listings; only ${market.n} of ${esc(b.name)})`
            : market.basis === 'family'
              ? `${esc(b.name)} ${catName(market.cat)}, estimated from ${TIERS[b.tier][0]} ${market.family} (only ${market.n} ${catName(market.cat)} listings of ${esc(b.name)} so far)`
              : `${esc(b.name)} ${catName(market.cat)} (${market.n} listing${market.n === 1 ? '' : 's'}${market.basis === 'brand+tier' ? `, blended with ${TIERS[b.tier][0]} ${catName(market.cat)}` : market.basis === 'brand+family' ? `, blended with ${TIERS[b.tier][0]} ${market.family}` : ''})`;
        const cheaper = market.total < market.typical;
        const pct = Math.round(Math.abs(1 - market.total / market.typical) * 100);
        const where = MARKET.marketOf(location.hostname) || 'Vinted';
        if (cheap)
          return `<b>Unusually cheap:</b> ${money(market.total)} total, ${pct}% below the typical ${money(market.typical)} for ${basis} on ${where}. ${b.counterfeit ? `${esc(b.name)} is widely faked on resale sites, so a price this low isn’t scored as a bargain.` : 'A price this far below typical isn’t scored as a bargain.'} Check the seller, photos and labels before buying.`;
        return `<b>${money(market.total)}</b> total, ${pct ? `${pct}% ${cheaper ? 'below' : 'above'}` : 'in line with'} the typical ${money(market.typical)} for ${basis} on ${where}. Totals include buyer protection and postage.${market.condAdj ? ` Condition ${market.condAdj > 0 ? 'adds' : 'takes'} ${Math.abs(market.condAdj)}.` : ''}`;
      };
      const deal = market
        ? marketText()
        : site.id === 'vinted'
          ? cat === 'other'
            ? 'No price score: the title doesn’t say what kind of item this is, and prices are only compared within a category (a brand’s T-shirts with its T-shirts, its jackets with its jackets).'
            : `Not enough price history yet for ${esc(b.name)} ${cat ? catName(cat) : 'in this category'}. The price score appears once the extension has seen a few more.`
          : why === 'resale'
            ? `No discount score on ${site.name}: it’s resale, and a struck-through price here is the seller’s earlier asking price, not an RRP. The buy-at threshold (<b>${b.buyAt}%</b> off RRP) is for buying new.`
            : why === 'preowned'
              ? `Pre-owned, so no discount score: the buy-at threshold (<b>${b.buyAt}%</b> off RRP) is for buying new.`
              : discount === 0
                ? `Full price. Worth buying at <b>${b.buyAt}%</b> off RRP or more.`
                : discount == null
                  ? `No RRP on this listing, so no discount score. Buy at <b>${b.buyAt}%</b> off RRP or more.`
                  : `${off} against a ${b.buyAt}% buy-at threshold, so the discount score is ${gap}.${ctx ? `<div class="ctx">Deeper than ${ctx.pct}% of the ${ctx.n.toLocaleString('en-GB')} ${tierName} discounts this browser has seen on ${site.name}.</div>` : ''}`;
      const rel = (d) => (Math.round(d - b.composite) === 0 ? 'level with the brand score' : `${Math.round(d - b.composite) > 0 ? '+' : '−'}${Math.abs(Math.round(d - b.composite))} on the brand score`);
      const dealHead =
        ds != null
          ? `<div class="head"><span class="deal" style="color:${DEAL_TONE[toneOf(ds, b.composite)][0]};background:${DEAL_TONE[toneOf(ds, b.composite)][1]};border-color:${DEAL_TONE[toneOf(ds, b.composite)][0]}">${fmt(ds)}</span><span class="band">${dealName} · ${rel(ds)}</span></div>`
          : cheap
            ? `<div class="head"><span class="deal" style="color:${DEAL_TONE.cheap[0]};background:${DEAL_TONE.cheap[1]};border-color:${DEAL_TONE.cheap[0]}">⚠</span><span class="band">Price score withheld · check it is genuine</span></div>`
            : '';
      const topShare = b.rank ? Math.max(1, Math.round((b.rank / total) * 100)) : null;
      const range = b.range[1] - b.range[0] >= 2 ? ` · range ${fmt(b.range[0])}–${fmt(b.range[1])}` : '';
      const notes = [
        b.licensed && 'Licensed name: different makers produce it by region and decade, so quality varies more than one score can show.',
        b.movedFrom && `Rated on its clothing only: ${b.movedFrom === 'footwear' ? 'footwear' : 'accessories'} ${b.movedFrom === 'footwear' ? 'is' : 'are'} outside the index.`,
        b.evidenceBuild && 'Build scores come from recorded evidence about the clothing, not its price.',
        b.clothingReview && 'Best known for shoes or accessories: rated on its clothing only.',
        b.era && `Before and after ${b.era.until}: ${esc(b.era.note)}`,
        b.counterfeit && !cheap && site.id === 'vinted' && 'Widely faked on resale sites: be wary of prices far below the usual.',
        site.id === 'yoox' && discount > 0 && 'Outlet stock can include ranges made for outlets, which the brand score doesn’t cover.',
      ].filter(Boolean);
      box.innerHTML = `
        <p class="name">${esc(b.name)}</p>
        <p class="meta">${b.provisional ? 'Provisional, not ranked' : `Top ${topShare}% of ${total.toLocaleString('en-GB')} rated brands`} · ${tierName} ${tierSym}</p>
        ${dealHead}<div class="head"><span class="score" style="background:${bg};color:${fg}">${fmt(b.composite)}</span><span class="band">Brand score · ${label}${range}</span></div>
        <div class="dims">${dims}</div>
        <div class="buy">${deal}</div>
        ${notes.map((n) => `<div class="note">${n}</div>`).join('')}
        ${b.provisional ? '<div class="prov">Provisional: too little public information to assess; scores are placeholders.</div>' : ''}
        <div class="foot">${b.sourced ? 'Sourced assessment' : 'Editorial assessment, no sources recorded yet'} · click for the dossier</div>`;
      box.hidden = false;
      const r = anchor.getBoundingClientRect();
      const w = 264;
      const h = box.offsetHeight;
      let left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
      let top = r.bottom + 6;
      if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
      box.style.left = `${left}px`;
      box.style.top = `${top}px`;
    }
    function hide() {
      hideTimer = setTimeout(() => box && (box.hidden = true), 60);
    }
    return { show, hide };
  })();

  /* ------------------------------------------------------------------ */
  /* Scanning                                                            */
  /* ------------------------------------------------------------------ */

  const DONE = 'data-mi-done';
  /** The product card around an element: the largest ancestor (up to 6 levels) that still links to a single product. */
  function containerOf(el) {
    let card = el;
    for (let n = el, d = 0; n && n !== document.body && d < 6; n = n.parentElement, d++) {
      // links to somewhere else only: "#" buttons (wishlist hearts) don't count as a second product
      const hrefs = new Set([...n.querySelectorAll('a[href]')].map((a) => a.getAttribute('href').split(/[?#]/)[0]).filter(Boolean));
      if (n.matches('a[href]') && n.getAttribute('href').split(/[?#]/)[0]) hrefs.add(n.getAttribute('href').split(/[?#]/)[0]);
      // stop before an ancestor that holds a second product (distinct link, or a second card element)
      if (hrefs.size > 1 || (site.card && n.querySelectorAll(site.card).length > 1)) break;
      card = n;
    }
    return card;
  }
  const hasBadge = (el) => !!el?.querySelector?.('.mi-badge-host');
  /** A retailer's second-hand piece (Farfetch "Pre-owned"), priced as resale rather than as a discount off RRP. */
  // read text piece by piece with spaces between, since elements side by side run together in textContent ("MonclerPre-owned")
  function spacedText(el) {
    const parts = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) parts.push(n.nodeValue);
    return parts.join(' ');
  }
  /* Clothing only (v1.2): footwear and accessory listings are skipped: no badge, no deal score, no scan, no price
     history, no unscored-brand note. Told from the listing's text, or from the page when the text names no item. */
  const pageHint = () => {
    let path = location.pathname;
    try {
      path = decodeURIComponent(path);
    } catch {
      /* not valid percent-encoding */
    }
    const q = new URL(location.href).searchParams;
    return [site.id === 'vinted' && MARKET ? MARKET.hintFromUrl(location.href) : path.replace(/[-_/+.]/g, ' '), q.get('search_text') || q.get('q') || q.get('_nkw') || q.get('textsearch') || q.get('query') || ''].join(' ');
  };
  // the listing's own words: its visible text plus the titles and alt text sites put on links and images
  const itemText = (box) =>
    [spacedText(box), ...[box, ...box.querySelectorAll('[title], img[alt], [aria-label]')].slice(0, 12).map((n) => `${n.getAttribute?.('title') || ''} ${n.getAttribute?.('alt') || ''} ${n.getAttribute?.('aria-label') || ''}`)].join(' ');
  const outOfScope = (box, brandNames = []) => {
    // a site that tags each listing's category (Momox Fashion) is taken at its word
    if (site.scope && box) {
      const sel = `[${site.scope.attr}]`;
      const tagged = box.matches?.(sel) ? box : box.closest?.(sel) || box.querySelector?.(sel);
      const v = tagged?.getAttribute(site.scope.attr);
      if (v) return v !== site.scope.clothing;
    }
    return !!(MARKET && box && MARKET.nonClothing(itemText(box), pageHint(), brandNames));
  };

  const preOwned = (card) => /\bpre-?owned\b|\bpre-?loved\b|\bsecond[- ]hand\b/i.test(spacedText(card));

  function inject(anchor, brand) {
    if (anchor.hasAttribute(DONE)) return;
    anchor.setAttribute(DONE, '1');
    const card = containerOf(anchor);
    if (card && card !== document.body && hasBadge(card)) return;
    // each site's deal score on its own terms: the RRP on new-retail sites, Vinted's own price history, or none on resale
    const box = card && card !== document.body ? card : anchor;
    if (outOfScope(box, [brand.name, anchor.textContent])) return; // a shoe or an accessory: outside the index (v1.2)
    const why = site.deal == null ? 'resale' : site.deal === 'rrp' && preOwned(box) ? 'preowned' : null;
    const discount = site.deal === 'rrp' && !why ? readDiscount(anchor) : null;
    const market = site.deal === 'history' ? marketFor(anchor, brand) : null;
    const cat = market?.cat ?? (site.id === 'vinted' ? categoryOf(anchor, brand) : null);
    anchor.insertAdjacentElement('afterend', makeBadge(brand, discount, market, cat, why));
    register(brand, card && card !== document.body ? card : anchor, discount, market);
    if (discount > 0) recordDiscount(box, brand, discount);
  }

  /* ------------------------------------------------------------------ */
  /* Discount calibration (retail sites)                                 */
  /* ------------------------------------------------------------------ */

  // Every RRP discount the extension sees on a retail site is counted, by site and tier, in this browser
  // (mi-discounts, kept by the background, one count per listing). The tooltip then says how deep a discount is
  // against the others seen for the same tier on the same site: market context the fixed buy-at threshold lacks.
  const DISCOUNTS_KEY = 'mi-discounts';
  let discountStats = null;
  const discountSeen = new Set();
  let discountBatch = [];
  let discountTimer = 0;

  function recordDiscount(box, brand, discount) {
    const link = box.matches?.('a[href]') ? box : box.querySelector?.('a[href]') || box.closest?.('a[href]');
    let key = null;
    try {
      key = link ? new URL(link.getAttribute('href'), location.href).pathname : null;
    } catch {
      /* not a usable link */
    }
    if (!key || discountSeen.has(key)) return;
    discountSeen.add(key);
    discountBatch.push({ key, tier: brand.tier, d: Math.min(100, Math.round(discount)) });
    if (!discountTimer)
      discountTimer = setTimeout(() => {
        discountTimer = 0;
        const items = discountBatch;
        discountBatch = [];
        send({ type: 'mi-discount-add', site: site.id, items });
      }, 2000);
  }

  /** How this discount ranks among those seen for the tier on this site: { pct deeper than, n }, once 30 are known. */
  function discountContext(tier, discount) {
    const s = discountStats?.[`${site.id}|${tier}`];
    if (!s || s.n < 30) return null;
    let below = 0;
    for (let i = 0; i < Math.min(discount, s.h.length); i++) below += s.h[i] || 0;
    return { pct: Math.round((below / s.n) * 100), n: s.n };
  }

  /* ------------------------------------------------------------------ */
  /* Market prices (Vinted): the price history and deal score            */
  /* ------------------------------------------------------------------ */

  // Every Vinted listing seen (browsing or scanning) goes to the background, which keeps the price history in
  // the extension's IndexedDB and publishes typical prices per brand and category (MARKET.STATS_KEY).
  const MARKET = globalThis.MIMarket;
  let marketStats = null;
  const recorded = new Set();
  let recordBatch = [];
  let recordTimer = 0;

  function recordListings(items) {
    if (site.id !== 'vinted' || !MARKET) return;
    for (const it of items) {
      if (!it?.id || recorded.has(it.id) || !(it.price > 0)) continue;
      recorded.add(it.id);
      const brandId = it.brandId !== undefined ? it.brandId : it.brandName ? (lookup(it.brandName, { allowCommon: true })?.id ?? null) : null;
      if (it.brandName && !brandId && it.brandId === undefined) noteUnknown(it.brandName);
      const { id, brandName, title, condition, price, total, currency } = it;
      const market = MARKET.marketOf(location.hostname); // this Vinted country site: its prices are kept apart from the others
      const hint = it.hint ?? MARKET.hintFromUrl(location.href); // category clue when the title names none
      if (MARKET.nonClothing(it.title, hint, [it.brandName])) continue; // shoes and accessories stay out of the price history
      recordBatch.push({ id, market, brandId, brandName, title, hint, condition, price, total, currency });
    }
    if (recordBatch.length && !recordTimer)
      recordTimer = setTimeout(() => {
        recordTimer = 0;
        const items = recordBatch;
        recordBatch = [];
        send({ type: 'mi-market-add', items });
      }, 1500);
  }
  const recordGrid = () => site.item && index.size && recordListings(harvestDom());

  /** The category of a Vinted listing: from its title, else from the search or category page it's on. */
  function categoryOf(anchor, brand) {
    const item = MARKET && site.item ? harvestCell(anchor.closest(site.item)) : null;
    return item ? MARKET.categorise(item.title, item.brandName || brand.name, MARKET.hintFromUrl(location.href)) : null;
  }

  /** The deal score for a Vinted listing, from its price against the brand's typical price; null without enough history. */
  function marketFor(anchor, brand) {
    if (site.id !== 'vinted' || !MARKET || !marketStats || !site.item) return null;
    const item = harvestCell(anchor.closest(site.item));
    return item ? MARKET.dealFor({ ...item, hint: MARKET.hintFromUrl(location.href), score: brand.composite, tier: brand.tier, brandId: brand.id, cf: brand.counterfeit }, marketStats, settings) : null;
  }

  /* ------------------------------------------------------------------ */
  /* Page summary & spotlight                                            */
  /* ------------------------------------------------------------------ */

  /** Every badged listing on the page, by brand: brand id -> { brand, listings: [{ card, discount, market, score }] }. */
  const registry = new Map();

  function register(brand, card, discount, market) {
    let entry = registry.get(brand.id);
    if (!entry) registry.set(brand.id, (entry = { brand, listings: [] }));
    // the score a listing is judged by: its deal score (from an RRP, or from Vinted price history), else the brand's
    // (a listing flagged unusually cheap is judged by its brand score: its price isn't trusted)
    const score = dealScore(brand, discount) ?? (market && !market.flag ? market.deal : null) ?? brand.composite;
    entry.listings.push({ card, discount, market, score });
    spotlightCard(card, score);
  }

  const SPOT = 'data-mi-spot';
  function spotlightCard(card, score) {
    const on = settings.spotlight > 0 && score >= settings.spotlight;
    if (on && !card.hasAttribute(SPOT)) {
      card.setAttribute(SPOT, card.style.outline || '');
      card.style.outline = '2px solid #173c70';
      card.style.outlineOffset = '3px';
    } else if (!on && card.hasAttribute(SPOT)) {
      card.style.outline = card.getAttribute(SPOT);
      card.style.outlineOffset = '';
      card.removeAttribute(SPOT);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Score filter                                                        */
  /* ------------------------------------------------------------------ */

  // Hides listings scoring below filter.min (and, where the site marks out each listing, listings of
  // brands not in the index). It lives in this page's memory only: reloading or closing the tab clears it.
  const filter = { min: 0, unrated: false, sort: false };
  let filteredOut = 0;
  const HIDE = 'data-mi-hide';
  let hideStyle = null;

  const scanning = () => index.size > 0 && settings.enabled && settings.sites?.[site.id] !== false;

  /** The element to hide for a listing: its grid cell where known, else the card and any wrappers it fills alone. */
  function tileOf(card) {
    const cell = site.item && card.closest(site.item);
    if (cell) return cell;
    let t = card;
    for (let d = 0; d < 4 && t.parentElement && t.parentElement !== document.body && t.parentElement.childElementCount === 1; d++) t = t.parentElement;
    return t;
  }

  function applyFilter() {
    if (!hideStyle?.isConnected) {
      hideStyle = document.createElement('style');
      hideStyle.textContent = `[${HIDE}]{display:none!important}`;
      (document.head || document.documentElement).appendChild(hideStyle);
    }
    const hide = new Set();
    if (scanning()) {
      if (filter.min > 0)
        for (const { listings } of registry.values())
          for (const l of listings) if (l.card.isConnected && l.score < filter.min) hide.add(tileOf(l.card));
      // a listing the page labels with a brand that isn't in the index
      if (filter.unrated && site.item && site.label)
        for (const cell of document.querySelectorAll(site.item)) if (!hasBadge(cell) && cell.querySelector(site.label)) hide.add(cell);
    }
    for (const el of document.querySelectorAll(`[${HIDE}]`)) if (!hide.has(el)) el.removeAttribute(HIDE);
    for (const el of hide) if (!el.hasAttribute(HIDE)) el.setAttribute(HIDE, '');
    filteredOut = hide.size;
    applySort();
  }

  /* ------------------------------------------------------------------ */
  /* Sort this page by score                                             */
  /* ------------------------------------------------------------------ */

  // Reorders the grid best-first with the CSS `order` property, so the page's own markup is untouched.
  // Works where the listings sit in a flex or grid container (Vinted); elsewhere it has no effect.
  const ORDER = 'data-mi-order';
  function applySort() {
    const want = new Map();
    if (filter.sort && scanning()) {
      for (const { listings } of registry.values())
        for (const l of listings) {
          if (!l.card.isConnected) continue;
          const tile = tileOf(l.card);
          const v = Math.round((100 - l.score) * 10);
          if (!want.has(tile) || want.get(tile) > v) want.set(tile, v);
        }
      // everything else in the same grid (unrecognised brands, promotions) goes after the scored listings
      const grids = new Set([...want.keys()].map((t) => t.parentElement).filter(Boolean));
      for (const g of grids) for (const child of g.children) if (!want.has(child)) want.set(child, 1001);
    }
    for (const el of document.querySelectorAll(`[${ORDER}]`))
      if (!want.has(el)) {
        el.style.order = '';
        el.removeAttribute(ORDER);
      }
    for (const [el, v] of want)
      if (el.getAttribute(ORDER) !== String(v)) {
        el.style.order = String(v);
        el.setAttribute(ORDER, String(v));
      }
  }

  /** Whether a listing is still on screen: not removed, and not hidden by this filter, the site, or another extension. */
  const visible = (card) =>
    card.isConnected && (typeof card.checkVisibility === 'function' ? card.checkVisibility({ visibilityProperty: true }) : card.getClientRects().length > 0);

  function summary() {
    const brands = [];
    let listings = 0;
    let shownListings = 0;
    for (const { brand, listings: all } of registry.values()) {
      const live = all.filter((l) => l.card.isConnected);
      if (!live.length) continue;
      listings += live.length;
      const shown = live.filter((l) => visible(l.card)).length;
      shownListings += shown;
      const discounts = live.map((l) => l.discount).filter((d) => d != null);
      brands.push({
        id: brand.id,
        name: brand.name,
        composite: brand.composite,
        rank: brand.rank,
        tier: brand.tier,
        buyAt: brand.buyAt,
        provisional: brand.provisional,
        count: live.length,
        shown,
        buys: discounts.filter((d) => d >= brand.buyAt).length,
        bestDiscount: discounts.length ? Math.max(...discounts) : null,
        // best deal score among its listings (from an RRP, or from Vinted price history); the brand ranks by this where it has one
        bestDeal: live.reduce((best, l) => { const d = dealScore(brand, l.discount) ?? (l.market && !l.market.flag ? l.market.deal : null); return d != null && (best == null || d > best) ? d : best; }, null),
      });
    }
    const main = (b) => b.bestDeal ?? b.composite;
    // brands still on screen first, then those whose listings are all hidden
    brands.sort((a, b) => (b.shown > 0) - (a.shown > 0) || main(b) - main(a) || b.composite - a.composite || b.count - a.count);
    return { site: site.name, siteId: site.id, brands, listings, shownListings, total, filter: { ...filter }, filteredOut, unratedFilter: !!(site.item && site.label), aggregate: aggStatus() };
  }

  /** Scroll to a brand's first listing in screen order and flash all of its listings still on screen. */
  function reveal(id) {
    const entry = registry.get(id);
    const cards = entry?.listings.map((l) => l.card).filter(visible) ?? [];
    if (!cards.length) return false;
    cards.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    const first = cards.find((c) => c.getBoundingClientRect().top >= 0) || cards[0];
    first.scrollIntoView({ behavior: 'smooth', block: 'center' });
    for (const c of cards) {
      c.animate(
        [
          { boxShadow: '0 0 0 0 rgba(23,60,112,0)' },
          { boxShadow: '0 0 0 6px rgba(23,60,112,.55)', offset: 0.25 },
          { boxShadow: '0 0 0 0 rgba(23,60,112,0)' },
        ],
        { duration: 1600, easing: 'ease-out' },
      );
    }
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Aggregate (Vinted, Yoox)                                            */
  /* ------------------------------------------------------------------ */

  // Collects every listing across several result pages into storage for the results tab
  // (results.html). On Vinted it first reads Vinted's own catalogue API, which serves the same listings as the
  // page buttons, 96 at a time, without touching this tab. If that fails or disagrees with the grid on
  // screen, it steps through the page buttons in this tab instead, picking up again after each page
  // load (the run is remembered in sessionStorage, which is per tab and survives reloads).
  // On Yoox there is no API to read, so it always steps through the pages in this tab: it scrolls each page
  // to the bottom so every lazily loaded listing appears, reads the grid, then clicks the next-page arrow.
  // On Momox Fashion (site.scan) it reads the data each grid card carries and clicks the page bar's next control.
  const AGG_KEY = 'mi-agg';
  const RUN_KEY = 'mi-agg-run';
  const AGG_MAX_PAGES = 50;
  const AGG_MAX_ITEMS = 6000;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Firefox runs content-script fetch as the extension; content.fetch makes the request as the page, with its cookies
  const pageFetch = typeof globalThis.content?.fetch === 'function' ? globalThis.content.fetch.bind(globalThis.content) : globalThis.fetch.bind(globalThis);
  let agg = null;
  let aggIds = new Set();
  let aggActive = false;

  const RETAIL_SCAN = site.id === 'yoox'; // a retailer scanned by stepping through its pages, with RRP deal scores
  const CARD_SCAN = !!site.scan; // a resale site whose grid cards carry their own data (Momox Fashion): no deal score
  const MORE_SCAN = !!site.more; // a retailer whose grid grows with a "show more" button (TK Maxx), with RRP deal scores
  const WALK_ONLY = RETAIL_SCAN || CARD_SCAN || MORE_SCAN; // no listings API: always work in this tab

  /** Momox: the product cards in the listings grid, not the recommendation sliders around it. */
  const gridCards = () => [...document.querySelectorAll(site.scan.cards)];

  /** A listing's id from its link: /items/123 on Vinted; on Yoox the product code in /uk/16154235XU/item (or cod10=). */
  function itemIdOf(href) {
    const s = String(href || '');
    if (!RETAIL_SCAN) return (s.match(/\/items\/(\d+)/) || [])[1] || null;
    return (s.match(/\/([A-Za-z0-9]{6,})\/item(?:[/?#]|$)/) || s.match(/[?#&]cod10=([A-Za-z0-9]+)/i) || [])[1]?.toUpperCase() || null;
  }
  /** Yoox: the product links in the listings grid (not the header, footer, menus or dialogs), first link per listing. */
  function retailLinks() {
    const seen = new Map();
    for (const a of document.querySelectorAll('a[href*="/item"]')) {
      if (a.closest('header, footer, nav, aside, [role="dialog"], .mi-badge-host')) continue;
      const id = itemIdOf(a.getAttribute('href'));
      if (id && !seen.has(id)) seen.set(id, a);
    }
    return seen;
  }
  /** TK Maxx: each listing's product code (from its link, /p/29264643) and the link. */
  const moreLinks = () => {
    const seen = new Map();
    for (const a of document.querySelectorAll(site.more.link)) {
      const id = (a.getAttribute('href') || '').match(site.more.id)?.[1];
      if (id && !seen.has(id)) seen.set(id, a);
    }
    return seen;
  };
  const gridIds = () =>
    MORE_SCAN
      ? [...moreLinks().keys()]
      : CARD_SCAN
      ? gridCards()
          .map((c) => c.getAttribute('data-item-uuid'))
          .filter(Boolean)
      : RETAIL_SCAN
      ? [...retailLinks().keys()]
      : site.item
        ? [...new Set([...document.querySelectorAll(`${site.item} a[href*="/items/"]`)].map((a) => itemIdOf(a.getAttribute('href'))).filter(Boolean))]
        : [];

  // the page bar: a navigation element (not the site's own menus) holding numbered page controls, or a
  // "page 1 of 334" count with arrows (Yoox: "Pagina 1 di 334")
  const PAGER = 'nav, [role="navigation"], [class*="paginat" i], [class*="pager" i], [aria-label*="paginat" i], [data-testid*="paginat" i]';
  const isNumber = (el) => /^\s*\d{1,4}\s*$/.test(el.textContent);
  const pagerControls = (p) => [...p.querySelectorAll('a[href], button, [role="button"]')];
  // "1 of 334", "1 di 334", "1 de 334", "1 von 334", "1 sur 334", "1 / 334", "1 z 334", "1 van 334"
  const PAGE_OF = /\b(\d{1,4})\s*(?:of|di|de|von|sur|\/|z|van|av|af)\s*(\d{1,4})\b/i;
  function pagers() {
    const all = [...document.querySelectorAll(PAGER)].filter(
      (p) => !p.closest('header, footer') && pagerControls(p).length > 0 && (pagerControls(p).some(isNumber) || PAGE_OF.test(p.textContent)),
    );
    return all.filter((p) => !all.some((q) => q !== p && p.contains(q))); // the innermost bar, not the page wrapper around it
  }
  /** The page number this tab shows: from the address, else the page bar ("Pagina 2 di 334", or its current page), else 1. */
  function currentPage() {
    const fromUrl = parseInt(new URL(location.href).searchParams.get('page'), 10);
    if (fromUrl > 0) return fromUrl;
    if (CARD_SCAN) return parseInt(document.querySelector(site.scan.current)?.getAttribute('data-page'), 10) || 1;
    for (const p of pagers()) {
      const of = p.textContent.match(PAGE_OF);
      if (of) return parseInt(of[1], 10);
      const cur = p.querySelector('[aria-current="page"], [aria-current="true"], [class*="active" i], [class*="current" i], [class*="selected" i]');
      const n = cur && parseInt(cur.textContent.trim(), 10);
      if (n > 0) return n;
    }
    return 1;
  }
  /** The last page: from "page 1 of 334", else the highest number in the page bar ("1 2 3 … 42" -> 42), or null. */
  function pagerMax() {
    if (CARD_SCAN) {
      const pages = [...document.querySelectorAll(site.scan.pages)].map((el) => parseInt(el.getAttribute('data-page'), 10)).filter((n) => n > 0);
      return pages.length ? Math.max(...pages) : null;
    }
    const ns = pagers().flatMap((p) => {
      const of = p.textContent.match(PAGE_OF);
      return of ? [parseInt(of[2], 10)] : pagerControls(p).filter(isNumber).map((el) => parseInt(el.textContent, 10));
    });
    return ns.length ? Math.max(...ns) : null;
  }

  const aggSupported = () =>
    site.id === 'vinted'
      ? /^\/(catalog|brand)(\/|$)/.test(location.pathname) || gridIds().length > 0
      : MORE_SCAN
        ? gridIds().length >= 4
        : CARD_SCAN
        ? !/\/products\//.test(location.pathname) && gridIds().length >= 4
        : RETAIL_SCAN && !/\/item(\/|$)/.test(location.pathname) && gridIds().length >= 4;
  const queryLabel = () => {
    const q = new URL(location.href).searchParams;
    return (
      q.get('search_text') ||
      q.get('textsearch') ||
      (CARD_SCAN && q.get('q')) ||
      // Lounge: every tab has the same title, so the page's heading and breadcrumb ("Herren · Bekleidung - Jacken & Mäntel")
      (site.heading && [...new Set([...document.querySelectorAll(site.heading)].map((el) => el.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean))].join(' · ')) ||
      document.title
        .replace(/\s*[|–-]\s*(Vinted|YOOX|momox fashion|TK ?Maxx|ABOUT YOU).*$/i, '')
        .replace(/^TK ?Maxx(\.com)?\s*[:|–-]\s*/i, '')
        .replace(/:\s*shop online.*$/i, '')
        .replace(/^Second Hand\s+|\s+online kaufen$/gi, '')
        .trim() ||
      location.pathname
    );
  };
  const CURRENCY_CODES = [
    [/£/, 'GBP'],
    [/€/, 'EUR'],
    [/\$/, 'USD'],
    [/zł/i, 'PLN'],
    [/kč/i, 'CZK'],
    [/\bft\b/i, 'HUF'],
    [/\blei\b/i, 'RON'],
  ];
  const currencyOf = (text) => CURRENCY_CODES.find(([re]) => re.test(text))?.[1] || '';

  function aggStatus() {
    return {
      supported: aggSupported(),
      running: aggActive,
      site: site.id,
      walkOnly: WALK_ONLY && !FAST_SCAN, // the popup hides "use the page buttons" where there is nothing else to use
      note: sweepNote, // a brand sweep's progress before its scan starts (Vinted brand lookups)
      sweep: SWEEP, // the popup shows the brand-sweep menu
      more: MORE_SCAN, // "pages" are clicks on a "show more" button
      id: agg?.id ?? null,
      method: agg?.method ?? null,
      pagesDone: agg?.pagesDone ?? 0,
      maxPages: agg?.maxPages ?? 0,
      items: agg?.items.length ?? 0,
    };
  }

  // Every scan is kept under its own key, so a new scan never replaces an earlier one. AGG_KEY holds a
  // summary of the latest scan (for the popup), and the background keeps the list of scans (mi-scans).
  const scanKey = (id) => `mi-scan-${id}`;
  const scanMeta = (a) => {
    const { items, ...meta } = a;
    return { ...meta, count: items.length };
  };

  async function saveAgg() {
    agg.updatedAt = Date.now();
    const meta = scanMeta(agg);
    try {
      await api.storage.local.set({ [scanKey(agg.id)]: agg, [AGG_KEY]: meta });
      send({ type: 'mi-scan-index', meta });
    } catch (e) {
      aggActive = false;
      if (!alive() || /context invalidated/i.test(e?.message)) return shutdown(); // the extension was reloaded mid-scan
      agg.error = `Couldn't save the results: ${e.message || e}`;
    }
  }

  async function aggFinish(status, error) {
    aggActive = false;
    try {
      sessionStorage.removeItem(RUN_KEY);
    } catch {
      /* storage blocked */
    }
    if (!agg) return;
    agg.status = status;
    if (error) agg.error = error;
    await saveAgg();
  }

  /** Adds listings not seen yet; returns how many were new. */
  function ingest(items, page) {
    let added = 0;
    for (const it of items) {
      if (!it.id || aggIds.has(it.id) || agg.items.length >= AGG_MAX_ITEMS) continue;
      if (MARKET?.nonClothing(it.title, it.hint || pageHint(), [it.brandName])) continue; // scans hold clothing only
      aggIds.add(it.id);
      const b = it.brandName ? lookup(it.brandName, { allowCommon: true }) : null;
      if (it.brandName && !b) noteUnknown(it.brandName);
      agg.items.push({ ...it, brandId: b?.id ?? null, page, order: agg.items.length });
      added++;
    }
    if (added) recordListings(agg.items.slice(-added));
    return added;
  }

  /* --- Vinted's catalogue API --- */

  /** The API query for this catalogue page: its filters, with "catalog[]=1&catalog[]=2" as "catalog_ids=1,2". */
  function apiQuery() {
    const u = new URL(location.href);
    const m = u.pathname.match(/^\/(catalog|brand)(?:\/(\d+))?/);
    if (!m) return null;
    const out = new URLSearchParams();
    const multi = new Map();
    for (const [k, v] of u.searchParams) {
      if (['page', 'per_page', 'time', 'search_id', 'catalog_from', 'search_by_image_uuid'].includes(k)) continue;
      if (!k.endsWith('[]')) {
        out.set(k, v);
        continue;
      }
      const name = k === 'catalog[]' ? 'catalog_ids' : k.slice(0, -2);
      if (!multi.has(name)) multi.set(name, []);
      multi.get(name).push(v);
    }
    // the category or brand can be in the path: /catalog/2050-clothing, /brand/53-nike
    const pathKey = m[1] === 'catalog' ? 'catalog_ids' : 'brand_ids';
    if (m[2] && !multi.has(pathKey)) multi.set(pathKey, [m[2]]);
    for (const [k, vs] of multi) out.set(k, vs.join(','));
    return out;
  }

  async function apiPage(params, page) {
    const q = new URLSearchParams(params);
    q.set('page', String(page));
    q.set('per_page', '96');
    const res = await pageFetch(`${location.origin}/api/v2/catalog/items?${q}`, { credentials: 'include', headers: { accept: 'application/json, text/plain, */*' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = await res.json();
    if (!Array.isArray(d?.items)) throw new Error('unexpected response');
    return d;
  }

  const num = (v) => {
    const n = parseFloat(v?.amount ?? v);
    return Number.isFinite(n) ? n : NaN;
  };
  function fromApi(it) {
    const thumb = it.photo?.thumbnails?.find((t) => /310x430|310/.test(t.type || ''))?.url;
    return {
      id: String(it.id),
      url: it.url ? new URL(it.url, location.origin).href : `${location.origin}/items/${it.id}`,
      title: it.title || '',
      brandName: it.brand_title || '',
      size: it.size_title || '',
      condition: typeof it.status === 'string' ? it.status : '',
      price: num(it.price),
      total: num(it.total_item_price),
      currency: it.price?.currency_code || it.currency || '',
      photo: thumb || it.photo?.url || '',
      favourites: Number.isFinite(it.favourite_count) ? it.favourite_count : null,
      views: Number.isFinite(it.view_count) ? it.view_count : null,
    };
  }

  /** The first page from the API, if it works and returns the listings this page shows. */
  async function apiFirstPage() {
    const params = apiQuery();
    if (!params) return null;
    try {
      const data = await apiPage(params, agg.startPage);
      if (!data.items.length) return null;
      // sanity check: most of the grid on screen should be in the API's page (ordering can differ slightly)
      const dom = gridIds();
      if (dom.length >= 10) {
        const got = new Set(data.items.map((i) => String(i.id)));
        if (dom.filter((id) => got.has(id)).length / dom.length < 0.25) return null;
      }
      return { params, data };
    } catch {
      return null;
    }
  }

  async function runApi({ params, data }) {
    agg.method = 'api';
    let page = agg.startPage;
    let d = data;
    try {
      while (aggActive) {
        if (agg.totalPages == null) {
          agg.totalPages = d.pagination?.total_pages ?? null;
          agg.totalEntries = d.pagination?.total_entries ?? null;
        }
        const added = ingest(d.items.map(fromApi), page);
        if (added) agg.pagesDone++; // a page with nothing new (past the last page) doesn't count
        await saveAgg();
        if (!aggActive || !added || agg.pagesDone >= agg.maxPages || (agg.totalPages && page >= agg.totalPages) || agg.items.length >= AGG_MAX_ITEMS) break;
        page++;
        await sleep(800 + Math.random() * 700); // paced, so it reads like someone paging through
        if (!aggActive) break;
        d = await apiPage(params, page).catch(async (e) => {
          if (!/HTTP 429/.test(e.message)) throw e;
          await sleep(6000); // rate-limited: wait once, then try again
          return apiPage(params, page);
        });
      }
      if (aggActive) await aggFinish('done');
    } catch (e) {
      if (aggActive) await aggFinish('done', `Stopped early: page ${page} failed to load (${e.message || e}).`);
    }
  }

  /* --- stepping through the page buttons --- */

  // a price followed by "includes Buyer Protection" (or the same in other languages): the price with the fee
  const TOTAL_RE = /([£$€]\s?\d[\d.,]*|\d[\d.,]*\s?(?:€|zł|kr|Kč|Ft|lei))\s*(?:incl|inkl|inclut|compris|incluye|include|includes|zawiera)/i;

  /** One grid listing as data, or null. */
  function harvestCell(cell) {
    const a = cell?.querySelector('a[href*="/items/"]');
    const id = a && itemIdOf(a.getAttribute('href'));
    if (!id) return null;
    // the link's title reads "Wax jacket, brand: Barbour, condition: Very good, size: M, £45.00, £48.00 includes Buyer Protection"
    const attr = a.getAttribute('title') || '';
    const field = (k) => (attr.match(new RegExp(`(?:^|,)\\s*${k}:\\s*([^,]+)`, 'i')) || [])[1]?.trim() || '';
    const text = (sel) => cell.querySelector(sel)?.textContent.trim() || '';
    const sub = text('[data-testid$="--description-subtitle"]').split(/\s*·\s*/);
    const priceText = text('[data-testid$="--price-text"]') || (attr.match(/[£$€]\s?\d[\d.,]*|\d[\d.,]*\s?(?:€|zł|kr|Kč|Ft|lei)/) || [])[0] || '';
    const totalText = (attr.match(TOTAL_RE) || cell.textContent.match(TOTAL_RE) || [])[1] || '';
    const img = cell.querySelector('img');
    return {
      id,
      url: new URL(a.getAttribute('href'), location.href).href,
      title: attr.split(/,\s*[\p{L} ]+:/u)[0].trim() || img?.alt || '',
      brandName: text(site.label) || field('brand'),
      size: field('size') || sub[0] || '',
      condition: field('condition') || sub[1] || '',
      price: parseAmount(cleanPrice(priceText)),
      total: totalText ? parseAmount(totalText) : NaN,
      currency: currencyOf(priceText),
      photo: img?.currentSrc || img?.src || '',
      favourites: null,
      views: null,
    };
  }

  /* --- Yoox listings --- */

  // category clues in a Yoox address: the search words and the listing page's name (/uk/men/shoponline/coats%20and%20jackets_c)
  function retailHint() {
    const u = new URL(location.href);
    let path = u.pathname;
    try {
      path = decodeURIComponent(path);
    } catch {
      /* not valid percent-encoding */
    }
    const words = path.split('/').filter((s) => /_[a-z]$/i.test(s)).map((s) => s.replace(/_[a-z]$/i, '').replace(/[-_+]/g, ' '));
    return [u.searchParams.get('textsearch') || '', ...words].join(' ').trim();
  }

  const shortText = (el) => {
    const t = el?.textContent.replace(/\s+/g, ' ').trim() || '';
    return t.length >= 1 && t.length <= 80 ? t : '';
  };

  /** The card around a Yoox product link: the largest ancestor whose product links all go to this one listing. */
  function retailCell(link, id) {
    let cell = link;
    for (let n = link.parentElement, d = 0; n && n !== document.body && d < 8; n = n.parentElement, d++) {
      const ids = new Set([...n.querySelectorAll('a[href*="/item"]')].map((a) => itemIdOf(a.getAttribute('href'))).filter(Boolean));
      if (ids.size > 1 || (ids.size === 1 && !ids.has(id))) break;
      cell = n;
    }
    return cell;
  }

  /** One Yoox listing as data: brand, item type, price and RRP, photo. */
  function harvestRetail(link, id) {
    const cell = retailCell(link, id);
    const leaves = [...cell.querySelectorAll('span, p, div, h2, h3, h4, strong, b')].filter((el) => isLeaf(el) && shortText(el));
    const prices = pricesIn(cell);
    const priceEls = new Set(prices.map((p) => p.el));
    const words = leaves.filter((el) => !priceEls.has(el) && !/\d\s*%|^[-–]?\d/.test(el.textContent.trim()) && !RRP_LABEL.test(el.textContent));
    // the brand: the element the site labels as one, else the first text that is a brand in the index
    const labelled = [...cell.querySelectorAll(site.label)].find((el) => el.childElementCount <= 2 && shortText(el) && !looksLikePrice(cleanPrice(el.textContent)));
    let brandName = shortText(labelled);
    if (!brandName) brandName = shortText(words.find((el) => lookup(el.textContent, { allowCommon: false })));
    // the item type ("Jacket", "Sneakers"): a category or title element, else the image's alt text, else the other words
    const fb = fold(brandName);
    const notBrand = (el) => fold(el.textContent) !== fb;
    const typed = site.itemType && cell.querySelector(site.itemType); // Yoox: <strong>BURBERRY</strong><span>Giubbotti</span>
    const titled = (typed && notBrand(typed) ? typed : null) || words.find((el) => notBrand(el) && /microcat|categor|title|descr|name/i.test(`${el.className?.baseVal ?? el.className ?? ''} ${el.parentElement?.className ?? ''}`) && !/brand/i.test(el.className || ''));
    const img = cell.querySelector('img');
    const alt = img?.alt?.trim() || '';
    const title =
      shortText(titled) ||
      (alt && fold(alt) !== fb ? alt : '') ||
      words
        .filter(notBrand)
        .map((el) => el.textContent.trim())
        .filter((t) => !/^(new|sale|new arrival|new season|exclusive|sizes?:?)$/i.test(t))
        .slice(0, 3)
        .join(' ');
    const was = prices.filter((p) => p.was).map((p) => p.value);
    const now = prices.filter((p) => !p.was).map((p) => p.value);
    const price = now.length ? Math.min(...now) : was.length ? Math.min(...was) : NaN;
    const rrp = was.length && Math.max(...was) > price ? Math.max(...was) : null;
    const src = img?.currentSrc || img?.getAttribute('src') || img?.getAttribute('data-src') || '';
    return {
      id,
      retail: true,
      url: new URL(link.getAttribute('href'), location.href).href,
      title,
      brandName,
      hint: retailHint(),
      size: '',
      condition: '',
      price,
      rrp,
      discount: rrp ? Math.round((1 - price / rrp) * 100) : null,
      total: NaN,
      currency: currencyOf(prices.find((p) => !p.was)?.el.textContent || prices[0]?.el.textContent || ''),
      photo: /^data:/.test(src) ? '' : src ? new URL(src, location.href).href : '',
      favourites: null,
      views: null,
    };
  }

  /* --- Momox Fashion listings --- */

  // what the card's category tags say it is ("maincat_outerwear", "subcat_jacket" -> "outerwear jacket"),
  // for titles in German that the category matcher can't read
  const cardKind = (card) =>
    ['data-item-category-3', 'data-item-category-4']
      .map((k) => cardAttr(card, k).replace(/^[a-z]+cat_/, '').replace(/_(male|female)$/, '').replace(/_/g, ' '))
      .join(' ')
      .trim();

  // On a first page load the cards further down start as templates ("data-item-price={{ product.price }}", showing
  // 0,00 €) and are filled in as they scroll into view; pages reached through the page bar arrive filled.
  const unfilled = (v) => /\{\{|\{%/.test(v || '');
  const cardAttr = (card, k) => {
    const v = card.getAttribute(k) || '';
    return unfilled(v) ? '' : v;
  };
  const unfilledCards = () => gridCards().filter((c) => unfilled(c.getAttribute('data-item-price')) || unfilled(c.getAttribute('data-item-condition')));

  /** Momox: scrolls the grid into view if any card is still a template, and waits briefly for them to fill in. */
  async function fillCards() {
    if (!unfilledCards().length) return;
    await loadWholeGrid();
    await waitUntil(() => !aggActive || !unfilledCards().length, 4000);
  }

  /** One Momox listing as data, from the data-item-* attributes on its card; null for shoes and accessories. */
  function harvestCard(card) {
    const id = cardAttr(card, 'data-item-uuid');
    if (!id) return null;
    const scope = site.scope && cardAttr(card, site.scope.attr);
    if (scope && scope !== site.scope.clothing) return null; // scans hold clothing only
    const brandName = cardAttr(card, site.brandAttr);
    const name = cardAttr(card, 'data-item-name');
    // "Wellensteyn Herren Jacke": the brand is shown on its own, so the title is what follows it
    const title = brandName && name.toLowerCase().startsWith(brandName.toLowerCase()) ? name.slice(brandName.length).trim() : name;
    const link = card.querySelector('a[href*="/products/"]');
    const img = card.querySelector('img');
    const src = img?.currentSrc || img?.getAttribute('src') || img?.getAttribute('data-src') || '';
    const price = parseFloat(cardAttr(card, 'data-item-price'));
    return {
      id,
      retail: true, // the price shown is what you pay
      resale: true, // and its struck-through price is Momox's own earlier price, not an RRP: no deal score
      url: link ? new URL(link.getAttribute('href'), location.href).href : location.href,
      title: title || name,
      brandName,
      hint: cardKind(card),
      size: cardAttr(card, 'data-item-size'),
      condition: cardAttr(card, 'data-item-condition'),
      price: price > 0 ? price : NaN, // an unfilled card shows 0,00 €
      rrp: null,
      discount: null,
      total: NaN,
      currency: cardAttr(card, 'data-item-currency') || currencyOf(card.textContent),
      photo: /^data:/.test(src) ? '' : src ? new URL(src, location.href).href : '',
      favourites: null,
      views: null,
    };
  }

  /** Scrolls down the page step by step, so a grid that loads listings (and their photos) as they come into view shows them all. */
  async function loadWholeGrid() {
    window.scrollTo(0, 0);
    await sleep(300);
    // stops once the page won't scroll further three times running (at the bottom, with nothing more loading)
    for (let i = 0, stuck = 0; i < 80 && aggActive && stuck < 3; i++) {
      const before = window.scrollY;
      window.scrollBy(0, Math.round(window.innerHeight * 0.85));
      await sleep(160);
      stuck = window.scrollY === before ? stuck + 1 : 0;
    }
    await sleep(500);
  }

  /** Every listing in the grid on screen. */
  const harvestDom = () =>
    CARD_SCAN
      ? gridCards().map(harvestCard).filter(Boolean)
      : RETAIL_SCAN
        ? [...retailLinks()].map(([id, a]) => harvestRetail(a, id))
        : [...document.querySelectorAll(site.item)].map(harvestCell).filter(Boolean);

  async function waitUntil(test, ms) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (test()) return true;
    return !!test();
  }

  /** Waits for a grid that differs from `prev` and has stopped changing; returns its listing ids. */
  async function waitForGrid(prev) {
    let last = '';
    let stable = 0;
    for (let t = 0; t < 60; t++) {
      const ids = gridIds();
      const key = ids.join(',');
      const fresh = ids.length > 0 && (!prev || ids.some((id) => !prev.has(id)));
      if (fresh && key === last) {
        if (++stable >= 2) return ids;
      } else stable = 0;
      last = key;
      await sleep(250);
    }
    return gridIds();
  }

  // what a next-page arrow says about itself, in its label, class, test id, text or icon (English, French, German, Italian, Spanish, Dutch)
  const NEXT_RE = /\bnext\b|›|→|»|>|chevron[-_ ]?right|arrow[-_ ]?right|icon[-_ ]?right|caret[-_ ]?right|\bright\b|forward|suivant|weiter|nächste|successiv|siguiente|volgende/i;
  const PREV_RE = /\bprev|previous|‹|←|«|<|chevron[-_ ]?left|arrow[-_ ]?left|\bleft\b|\bback\b|précédent|precedent|zurück|vorherige|precedente|anterior|vorige/i;
  const LAST_RE = /\blast\b|\bultima\b|letzte|derni[eè]re|última|laatste|ostatni|sista/i;
  const cls = (el) => el?.getAttribute?.('class') || '';
  const describe = (el) =>
    [
      el.getAttribute('rel'),
      el.getAttribute('aria-label'),
      el.getAttribute('title'),
      cls(el),
      el.dataset?.testid,
      el.textContent.trim(),
      ...[...el.querySelectorAll('svg, use, i, img, span')].slice(0, 4).map((n) => `${cls(n)} ${n.getAttribute('href') || n.getAttribute('xlink:href') || ''} ${n.getAttribute('alt') || ''} ${n.getAttribute('aria-label') || ''}`),
    ]
      .filter(Boolean)
      .join(' ');
  const inactive = (el) =>
    el.disabled ||
    el.getAttribute('aria-disabled') === 'true' ||
    /disabled/i.test(`${cls(el)} ${cls(el.parentElement)}`) || // also CSS-module names (Yoox: li.Pagination_disabled__Hm_XB)
    (el.matches('a') && !el.getAttribute('href')?.replace('#', '')) ||
    el.getClientRects().length === 0;

  /** Yoox: the next-page arrow in the page bar, by what it says (or its icon), else the icon-only control after the page numbers. */
  function nextArrow() {
    for (const p of pagers()) {
      const controls = pagerControls(p);
      const says = (el) => `${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''} ${el.getAttribute('rel') || ''} ${el.textContent}`;
      // forward, but not back, and not the jump to the last page (Yoox: "Ultima pagina")
      const named = controls.find((el) => !isNumber(el) && !inactive(el) && NEXT_RE.test(describe(el)) && !PREV_RE.test(says(el)) && !LAST_RE.test(says(el)));
      if (named) return named;
      // an arrow with nothing to read: the last control, if it comes after the page numbers and isn't a number itself
      const lastNumber = controls.findLastIndex(isNumber);
      const after = controls.slice(lastNumber + 1).filter((el) => !isNumber(el));
      if (lastNumber >= 0 && after.length) {
        const arrow = after[after.length - 1];
        return inactive(arrow) ? null : arrow; // a greyed-out arrow: this is the last page
      }
    }
    return null;
  }

  /** The control that goes to the next page: a link to page N+1, a "next" button, or failing those, the address itself. */
  function findNext() {
    if (CARD_SCAN) {
      // Momox: the next control is a <div data-page="N">, hidden on the last page; the address with ?page=N is the fallback
      const el = document.querySelector(site.scan.next);
      if (!el || el.classList.contains('hidden') || el.getClientRects().length === 0) return null;
      const n = parseInt(el.getAttribute('data-page'), 10);
      if (!(n > currentPage())) return null;
      const u = new URL(location.href);
      u.searchParams.set('page', String(n));
      return { el, href: u.href };
    }
    if (RETAIL_SCAN) {
      const arrow = nextArrow();
      if (arrow) {
        let href = arrow.matches('a[href]') && !/^#|^javascript:/i.test(arrow.getAttribute('href')) ? arrow.href : null;
        // Yoox's arrow links point at an internal server (yoox-navigation-prd01-master.head.yoox.aws.prod.e-comm/it/…):
        // point the link back at this site first, so the click works whether the page handles it or the browser follows it
        if (href && new URL(href).host !== location.host) {
          const u = new URL(href);
          href = new URL(u.pathname + u.search + u.hash, location.origin).href;
          arrow.setAttribute('href', href);
        }
        return { el: arrow, href };
      }
    }
    const want = String(currentPage() + 1);
    const links = [...document.querySelectorAll('a[href]')].filter((a) => {
      if (a.closest(site.item)) return false;
      try {
        const u = new URL(a.href);
        return u.pathname === location.pathname && u.searchParams.get('page') === want;
      } catch {
        return false;
      }
    });
    const el =
      links.find((a) => /next/i.test(`${a.getAttribute('rel') || ''} ${a.getAttribute('aria-label') || ''} ${a.dataset.testid || ''}`)) || links[0];
    if (el) {
      // a link to another host (Yoox's internal server) is pointed back at this site before it's used
      if (new URL(el.href).host !== location.host) el.setAttribute('href', new URL(el.pathname + el.search + el.hash, location.origin).href);
      return { el, href: el.href };
    }
    const btn = [...document.querySelectorAll('nav button, [data-testid*="pagination" i] button, [class*="pagination" i] button')].find(
      (b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true' && /next|›|→|»/i.test(`${b.getAttribute('aria-label') || ''} ${b.dataset.testid || ''} ${b.textContent}`),
    );
    if (btn) return { el: btn, href: null };
    if (agg.totalPages && Number(want) > agg.totalPages) return null;
    const u = new URL(location.href);
    u.searchParams.set('page', want);
    return { el: null, href: u.href };
  }

  async function runWalker() {
    agg.method = 'pages';
    let prev = null;
    try {
      while (aggActive) {
        let ids = await waitForGrid(prev);
        if (!aggActive) return;
        if (WALK_ONLY) {
          // Yoox: listings further down load as they scroll into view; Momox: cards further down fill in as they do
          if (RETAIL_SCAN) await loadWholeGrid();
          else await fillCards();
          if (!aggActive) return;
          ids = gridIds();
          const last = pagerMax();
          if (last && last >= currentPage()) agg.totalPages = Math.max(agg.totalPages ?? 0, last);
        }
        const added = ingest(harvestDom(), currentPage());
        if (added) agg.pagesDone++; // a page with nothing new (past the last page) doesn't count
        await saveAgg();
        if (!aggActive || !ids.length || !added || agg.pagesDone >= agg.maxPages || agg.items.length >= AGG_MAX_ITEMS) break;
        const next = findNext();
        if (!next) break;
        prev = new Set(ids);
        await sleep(700 + Math.random() * 600);
        if (!aggActive) return;
        if (!next.el) {
          location.assign(next.href); // full page load: the script restarts and resumes from RUN_KEY
          return;
        }
        const before = location.href;
        next.el.click();
        // a client-side navigation keeps this script running; a full page load restarts it, and it resumes
        const moved = await waitUntil(() => location.href !== before || gridIds().some((id) => !prev.has(id)), 8000);
        if (!moved) {
          if (next.href) {
            location.assign(next.href);
            return;
          }
          throw new Error("the next page didn't load");
        }
      }
      if (aggActive) await aggFinish('done');
    } catch (e) {
      if (aggActive) await aggFinish('done', `Stopped early: ${e.message || e}.`);
    }
  }

  /* --- fast scans: Momox's search feed and Yoox's page data, read without scrolling or clicking --- */
  // Momox Fashion fills its grid from a product-search feed (ac.cnstrc.com/browse/… or /search/…), called with the
  // page's own filters and sort. The scan finds the request whose results are the grid on screen and reads on from
  // there, 200 listings a request. Yoox sends each results page with its listings as data (__NEXT_DATA__: brand,
  // price, RRP, category), so the scan fetches the pages without showing them. If the data isn't there or doesn't
  // match the grid, the scan steps through the pages as before.
  const FEED_RE = /^https:\/\/[^/]*cnstrc\.com\/(browse|search)\//;
  const FEED_PER = 200;
  const FAST_SCAN = site.id === 'momox' || RETAIL_SCAN;
  const SWEEP = site.id === 'vinted' || FAST_SCAN; // sites with a brand sweep
  const feedSeen = [];
  if (site.id === 'momox') {
    try {
      performance.setResourceTimingBufferSize(2000);
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (FEED_RE.test(e.name)) feedSeen.push(e.name);
      }).observe({ type: 'resource', buffered: true });
    } catch {
      /* no resource timing: the scan steps through the pages */
    }
  }
  /** Feed requests the page made, latest first. */
  const feedUrls = () => [...new Set([...performance.getEntriesByType('resource').map((e) => e.name), ...feedSeen].filter((n) => FEED_RE.test(n)).reverse())];
  // a busy site answers "too many requests" (or a passing server error): wait once, then try again
  const politely = (fn) =>
    fn().catch(async (e) => {
      if (!/HTTP (429|5\d\d)/.test(e?.message)) throw e;
      await sleep(6000);
      return fn();
    });
  async function getJson(url) {
    const res = await pageFetch(url, { credentials: 'omit' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  /** Momox: the feed request behind the grid on screen (the largest one whose results are the grid), or null. */
  async function momoxFeed() {
    const grid = new Set(gridIds());
    if (grid.size < 4) return null;
    let best = null;
    for (const src of feedUrls().slice(0, 8)) {
      try {
        const url = new URL(src);
        if (!url.searchParams.has('page')) continue; // the category tree, not listings
        const first = await getJson(url.href);
        const ids = (first.response?.results || []).map((r) => r.data?.id);
        const per = Number(url.searchParams.get('num_results_per_page')) || ids.length;
        if (ids.length && ids.filter((id) => grid.has(id)).length >= Math.min(ids.length, grid.size) * 0.5 && (!best || per > best.per)) best = { url, per, first };
      } catch {
        /* try the next */
      }
    }
    best?.url.searchParams.delete('_dt');
    return best;
  }

  /** One Momox feed result as a listing; null for shoes and accessories. */
  function fromFeed(r) {
    const d = r?.data || {};
    if (!d.id) return null;
    const tags = String(d.product_type || '').split('.'); // gender_male.titlecat_clothing.maincat_outerwear.subcat_jacket
    if (site.scope && !tags.includes(site.scope.clothing)) return null; // scans hold clothing only
    const brandName = d.brand_name || '';
    const name = r.value || '';
    const title = brandName && name.toLowerCase().startsWith(brandName.toLowerCase()) ? name.slice(brandName.length).trim() : name;
    const priceKey = Object.keys(d).find((k) => /^price_/.test(k)); // price_momoxfashion_de
    const price = Number(d[priceKey]);
    return {
      id: d.id,
      retail: true, // the price shown is what you pay
      resale: true, // second hand, with no RRP: no deal score
      url: d.url || location.href,
      title: title || name,
      brandName,
      hint: tags.filter((t) => /^(maincat|subcat)_/.test(t)).map((t) => t.replace(/^[a-z]+cat_/, '').replace(/_(male|female)$/, '').replace(/_/g, ' ')).join(' '),
      size: d.original_size || '',
      condition: d.condition || '',
      price: price > 0 ? price : NaN,
      rrp: null,
      discount: null,
      total: NaN,
      currency: 'EUR',
      photo: d.image_url || '',
      favourites: null,
      views: null,
    };
  }

  /** The brands a Momox feed response lists, with how many listings each has. */
  const feedBrands = (first) =>
    (first.response?.facets || []).find((f) => f.name === 'brand_name')?.options?.map((o) => ({ name: o.display_name || o.value, value: o.value, count: o.count || 0 })) ?? [];

  async function runFeed(feed) {
    agg.method = 'feed';
    // the pages asked for, in the site's own page size; a brand sweep reads every listing of its brands (up to AGG_MAX_ITEMS)
    const cap = agg.sweep ? Infinity : agg.maxPages * feed.per;
    agg.read = 0;
    try {
      for (const group of agg.sweep?.groups ?? [null]) {
        const url = new URL(feed.url);
        url.searchParams.set('num_results_per_page', String(FEED_PER));
        if (group) for (const v of group) url.searchParams.append('filters[brand_name]', v);
        let page = group ? 1 : Math.floor(((agg.startPage - 1) * feed.per) / FEED_PER) + 1;
        while (aggActive && agg.read < cap && agg.items.length < AGG_MAX_ITEMS) {
          url.searchParams.set('page', String(page));
          const d = await politely(() => getJson(url.href));
          const rs = d.response?.results || [];
          if (!group && agg.totalEntries == null) {
            agg.totalEntries = d.response?.total_num_results ?? null;
            agg.totalPages = agg.totalEntries ? Math.ceil(agg.totalEntries / feed.per) : null;
          }
          ingest(rs.map(fromFeed).filter(Boolean), Math.floor(agg.read / feed.per) + 1); // the site page the batch starts on
          agg.read += rs.length;
          agg.pagesDone = agg.sweep ? Math.ceil(agg.read / feed.per) : Math.min(agg.maxPages, Math.ceil(agg.read / feed.per));
          await saveAgg();
          if (rs.length < FEED_PER) break;
          page++;
          await sleep(600 + Math.random() * 500);
        }
        if (!aggActive || agg.read >= cap) break;
      }
      if (aggActive) await aggFinish('done');
    } catch (e) {
      if (aggActive) await aggFinish('done', `Stopped early: the feed failed to load (${e.message || e}).`);
    }
  }

  /** Yoox: the listings data in a results page's __NEXT_DATA__ ({ hits, nbHits, nbPages, facets }), or null. */
  function yooxResults(doc) {
    try {
      const nd = JSON.parse(doc.querySelector('#__NEXT_DATA__')?.textContent || 'null');
      const r = nd?.props?.pageProps?.algoliaServerState?.initialResults;
      const res = r && Object.values(r)[0]?.results?.[0];
      return Array.isArray(res?.hits) ? res : null;
    } catch {
      return null;
    }
  }
  async function yooxPage(url) {
    const res = await pageFetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = yooxResults(new DOMParser().parseFromString(await res.text(), 'text/html'));
    if (!data) throw new Error('the page held no listings data');
    return data;
  }
  /**
   * Yoox: a results page's address, at page N, filtered to designers if given. The filter is brand[0]=…&brand[1]=…
   * with the designer list's own labels ("FAY-175 > FAY-175"), which Yoox reads as "any of" in both forms of its
   * address. The shorter d=175,221 is ignored once the page has loaded (dept[0]=clothingmen&area=men), so not used.
   */
  function yooxUrl(page, designers) {
    const u = new URL(location.href);
    u.hash = '';
    u.searchParams.set('page', String(page));
    if (designers) {
      for (const k of [...u.searchParams.keys()]) if (k === 'd' || /^brand\[\d*\]$/.test(k)) u.searchParams.delete(k);
      designers.forEach((v, i) => u.searchParams.set(`brand[${i}]`, v));
    }
    return u.href;
  }
  /** Yoox: this page's data, fetched afresh (the page's own copy is stale after in-page filtering), if it matches the grid. */
  async function yooxFirst() {
    try {
      const data = await yooxPage(yooxUrl(currentPage()));
      const grid = new Set(gridIds());
      const ids = data.hits.map((h) => String(h.variantId || '').toUpperCase());
      return ids.length && (grid.size < 10 || ids.filter((id) => grid.has(id)).length >= grid.size * 0.5) ? data : null;
    } catch {
      return null;
    }
  }
  // "FAY-175", or "GIORGIO ARMANI-150 > EMPORIO ARMANI-128" for a line within a house: the line's name and id
  const yooxDesigner = (s) => {
    const m = String(s || '').split(' > ').pop().match(/^(.*)-(\d+)$/);
    return m ? { name: m[1].trim(), id: m[2] } : null;
  };
  /** One Yoox hit as a listing: designer, category, price and RRP, photo. */
  function fromYoox(h) {
    const o = h.modelBestOfferByPrice || {};
    const price = Number(o.currentPrice);
    const retail = Number(o.retailPrice); // the RRP ("retail-price" on the card); fullPrice is Yoox's own earlier price
    const rrp = retail > price ? retail : null;
    const cats = h.model?.categories || {};
    const id = String(h.variantId || '').toUpperCase();
    const lang = location.pathname.split('/')[1] || '';
    return {
      id,
      retail: true,
      url: `${location.origin}/${lang}/${id}/item`,
      title: cats.micro || '',
      brandName: yooxDesigner(h.model?.brand?.at(-1))?.name || '',
      hint: [cats.micro, cats.macro, retailHint()].filter(Boolean).join(' '),
      size: (h.availableSizes || []).join(' · '),
      condition: '',
      price: price > 0 ? price : NaN,
      rrp,
      discount: rrp ? Math.round((1 - price / rrp) * 100) : null,
      total: NaN,
      currency: o.currency || '',
      photo: h.images?.url ? new URL(`/images/items${h.images.url.replace(/^\/~/, '')}`, location.origin).href : '',
      favourites: null,
      views: null,
    };
  }
  /** The designers a Yoox results page lists (its 350 largest), with how many listings each has. */
  const yooxBrands = (data) =>
    Object.entries(data.facets?.['model.brand'] || {})
      .filter(([k]) => k.includes(' > ')) // every designer appears as "house > line"; a house alone repeats its lines
      .map(([k, count]) => ({ ...yooxDesigner(k), key: k, count }))
      .filter((o) => o.id)
      .map((o) => ({ name: o.name, value: o.key, count: o.count }));

  async function runYooxFetch(first) {
    agg.method = 'fetch';
    try {
      outer: for (const group of agg.sweep?.groups ?? [null]) {
        let page = group ? 1 : agg.startPage;
        for (let n = 0; aggActive; n++) {
          const data = n === 0 && !group ? first : await politely(() => yooxPage(yooxUrl(page, group)));
          // a filter Yoox didn't apply would return every designer: stop rather than scan the whole catalogue
          if (group && data.hits.some((h) => !group.includes(h.model?.brand?.at(-1)))) throw new Error('Yoox didn’t apply the brand filter');
          if (!group && agg.totalPages == null) {
            agg.totalPages = data.nbPages ?? null;
            agg.totalEntries = data.nbHits ?? null;
          }
          ingest(data.hits.map(fromYoox), page);
          agg.pagesDone++;
          await saveAgg();
          // a brand sweep reads every listing of its brands (up to AGG_MAX_ITEMS), whatever the page count asked for
          if ((!agg.sweep && agg.pagesDone >= agg.maxPages) || agg.items.length >= AGG_MAX_ITEMS) break outer;
          if (!data.hits.length || page >= (data.nbPages ?? 0)) break;
          page++;
          await sleep(700 + Math.random() * 500);
        }
      }
      if (aggActive) await aggFinish('done');
    } catch (e) {
      if (aggActive) await aggFinish('done', `Stopped early: a page failed to load (${e.message || e}).`);
    }
  }

  /* --- "show more" grids (TK Maxx): click the button, read the cards it adds --- */

  // The text a reader sees, without screen-reader-only spans (Lounge's brand link:
  // <span>Icepeak<span class="sr-only">- BYHALIA - Softshelljacke - dunkelblau</span></span> reads "Icepeak").
  const HIDDEN_TEXT = '.sr-only, .visually-hidden';
  function visibleText(el) {
    if (!el) return '';
    let t = el.textContent;
    for (const h of el.querySelectorAll(HIDDEN_TEXT)) t = t.replace(h.textContent, ' ');
    return t.replace(/\s+/g, ' ').trim();
  }

  // A card's photo loads as it scrolls into view: until then its src can be empty, a data: placeholder or a
  // blank image, with the real address waiting in data-src / srcset.
  const realSrc = (s) => (s && !/^data:|placeholder|blank|spacer|lazy/i.test(s) ? s : '');
  const firstOfSet = (s) => (s || '').split(',')[0].trim().split(/\s+/)[0];
  function cardPhoto(a) {
    const img = a.querySelector(site.more.photo) || a.querySelector('img');
    if (!img) return '';
    const src =
      realSrc(img.currentSrc) ||
      realSrc(img.getAttribute('src')) ||
      realSrc(img.getAttribute('data-src')) ||
      realSrc(firstOfSet(img.getAttribute('srcset'))) ||
      realSrc(firstOfSet(img.getAttribute('data-srcset'))) ||
      realSrc(firstOfSet(img.closest('picture')?.querySelector('source')?.getAttribute('srcset')));
    return src ? new URL(src, location.href).href : '';
  }
  /** Scrolls new cards into view a row at a time so their photos load, then waits briefly for them. */
  async function revealCards(links) {
    let lastTop = null;
    for (const a of links) {
      if (!aggActive) return;
      const top = Math.round(a.getBoundingClientRect().top + window.scrollY);
      if (top === lastTop) continue; // same row
      lastTop = top;
      a.scrollIntoView({ block: 'center' });
      await sleep(120);
    }
    await waitUntil(() => !aggActive || links.every((a) => cardPhoto(a)), 3000);
  }

  /** One TK Maxx listing as data: brand, name, price and UVP (its RRP), photo. */
  function harvestMore(a, id) {
    const card = (site.card && a.closest(site.card)) || a; // About You: the link wraps only the photo
    const text = (sel) => card.querySelector(sel)?.textContent.replace(/\s+/g, ' ').trim() || '';
    const name = text(site.more.name).replace(/^[-–]\s*/, ''); // Lounge: "- BYHALIA - Softshelljacke - dunkelblau"
    const amount = (sel) => {
      const el = card.querySelector(sel);
      return el ? parseAmount(cleanPrice((el.querySelector('span') || el).textContent)) : NaN; // "UVP <span>1.200,00 €</span>"
    };
    const price = amount(site.prices.now);
    const uvp = amount(site.prices.rrp);
    const rrp = uvp > price ? uvp : null;
    const src = cardPhoto(card);
    return {
      id,
      retail: true,
      url: new URL(a.getAttribute('href'), location.href).href,
      title: name,
      brandName: visibleText(card.querySelector(site.label)),
      hint: '',
      size: '',
      condition: '',
      price,
      rrp,
      discount: rrp ? Math.round((1 - price / rrp) * 100) : null,
      total: NaN,
      currency: currencyOf(text(site.prices.now)),
      photo: /^data:/.test(src) ? '' : src ? new URL(src, location.href).href : '',
      favourites: null,
      views: null,
    };
  }
  const moreButton = () => {
    const b = document.querySelector(site.more.button);
    return b && !b.disabled && b.getClientRects().length ? b : null;
  };

  // Each click is one "page" (TK Maxx adds 72 listings a click), so the page count works as on the other sites.
  async function runMore() {
    agg.method = 'more';
    let batch = 0;
    try {
      while (aggActive) {
        const links = moreLinks();
        if (!batch) batch = links.size; // the site's batch size, from the first grid
        // "Du hast 72 von 445 Produkten gesehen" / "You've seen 72 of 445 products": the total
        const of = document.querySelector(site.more.count)?.textContent.match(/(\d[\d.,]*)\s*(?:von|of|sur|di|de)\s*(\d[\d.,]*)/i);
        // Lounge: just the total, "628 Artikel"
        const all = !of && site.more.total && document.querySelector(site.more.total)?.textContent.match(/(\d[\d.,]*)\s*\p{L}/u);
        if (of || all) {
          agg.totalEntries = parseInt((of ? of[2] : all[1]).replace(/[.,]/g, ''), 10) || null;
          agg.totalPages = agg.totalEntries && batch ? Math.ceil(agg.totalEntries / batch) : null;
        }
        const fresh = [...links].filter(([id]) => !aggIds.has(id));
        await revealCards(fresh.map(([, a]) => a)); // photos load only once a card has been on screen
        if (!aggActive) break;
        ingest(
          fresh.map(([id, a]) => harvestMore(a, id)),
          agg.pagesDone + 1,
        );
        if (fresh.length) agg.pagesDone++;
        await saveAgg();
        if (!aggActive || agg.pagesDone >= agg.maxPages || agg.items.length >= AGG_MAX_ITEMS) break;
        const button = site.more.trigger ? document.querySelector(site.more.trigger) : moreButton();
        if (!button) break; // every listing is showing
        await sleep(700 + Math.random() * 600);
        if (!aggActive) break;
        const before = links.size;
        if (site.more.trigger) {
          // endless scroll (About You): the marker under the grid loads more as it comes into view, so it has to
          // leave the screen first (it can already be showing after the cards were scrolled through). Up to three tries.
          let grew = false;
          for (let attempt = 0; attempt < 3 && !grew && aggActive; attempt++) {
            window.scrollBy(0, -Math.round(window.innerHeight * 1.5));
            await sleep(400);
            document.querySelector(site.more.trigger)?.scrollIntoView({ block: 'end' });
            if (site.more.bottom) {
              await sleep(300);
              window.scrollTo(0, document.documentElement.scrollHeight); // Lounge loads on reaching the page's end
            }
            grew =await waitUntil(() => !aggActive || moreLinks().size > before, 5000);
          }
          if (!grew) break; // the marker stays at the end of the listings: nothing more to load
        } else {
          button.scrollIntoView({ block: 'center' });
          button.click();
          if (!(await waitUntil(() => !aggActive || moreLinks().size > before, 12000))) throw new Error('“Mehr anzeigen” added no listings');
        }
        await sleep(400); // let the batch finish drawing
      }
      if (aggActive) await aggFinish('done');
    } catch (e) {
      if (aggActive) await aggFinish('done', `Stopped early: ${e.message || e}.`);
    }
  }

  /* --- brand sweep: only the brands scoring at or above a level --- */
  // Rather than read every listing and keep the good brands, a brand sweep asks the site for those brands only, using
  // the site's own brand filter: Momox's feed filter, Yoox's designer filter (d=175,221), Vinted's brand_ids[]. On
  // Momox and Yoox the brands come from the site's brand list for the page, with counts, so brands with nothing
  // listed are skipped; requests group up to SWEEP_GROUP brands, best-scoring first.
  const SWEEP_GROUP = 40;
  /** Site brand options [{ name, value, count }] that are index brands scoring min or more: the sweep plan, or null. */
  function planSweep(options, min) {
    const picked = options
      .filter((o) => o.count > 0)
      .map((o) => ({ ...o, brand: lookup(o.name, { allowCommon: true }) }))
      .filter((o) => o.brand && !o.brand.provisional && o.brand.composite >= min)
      .sort((a, b) => b.brand.composite - a.brand.composite || b.count - a.count);
    if (!picked.length) return null;
    const groups = [];
    for (let i = 0; i < picked.length; i += SWEEP_GROUP) groups.push(picked.slice(i, i + SWEEP_GROUP).map((o) => o.value));
    return {
      min,
      brands: new Set(picked.map((o) => o.brand.id)).size,
      listings: picked.reduce((s, o) => s + o.count, 0),
      top: [...new Set(picked.map((o) => o.brand.name))].slice(0, 8),
      groups,
    };
  }

  // Vinted: brand ids are looked up by name (/api/v2/brands?keyword=…) and kept, so each is looked up once
  const VINTED_IDS_KEY = 'mi-vinted-brand-ids';
  const VINTED_SWEEP_MAX = 100; // brand_ids in one search
  const PENDING_KEY = 'mi-agg-pending';
  let sweepNote = '';

  /** Vinted ids of the index brands scoring min or more, best first (several Vinted brands can be one index brand). */
  async function vintedBrandIds(min) {
    const brands = [...new Map([...index.values()].map((h) => [h.brand.id, h.brand])).values()]
      .filter((b) => !b.provisional && b.composite >= min)
      .sort((a, b) => b.composite - a.composite);
    const cache = (await api.storage.local.get(VINTED_IDS_KEY))[VINTED_IDS_KEY] || {};
    const ids = [];
    let looked = 0;
    for (const b of brands) {
      if (ids.length >= VINTED_SWEEP_MAX) break;
      if (!(b.id in cache)) {
        sweepNote = `Looking up brands on Vinted: ${++looked}…`;
        try {
          const d = await politely(() => pageFetch(`${location.origin}/api/v2/brands?keyword=${encodeURIComponent(b.name)}`, { credentials: 'include', headers: { accept: 'application/json, text/plain, */*' } }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))));
          cache[b.id] = (d.brands || []).filter((v) => lookup(v.title, { allowCommon: true })?.id === b.id).slice(0, 3).map((v) => v.id);
        } catch {
          continue; // not kept: tried again next time
        }
        if (looked % 10 === 0) await api.storage.local.set({ [VINTED_IDS_KEY]: cache });
        await sleep(300 + Math.random() * 300);
      }
      ids.push(...cache[b.id]);
    }
    await api.storage.local.set({ [VINTED_IDS_KEY]: cache });
    return { ids: ids.slice(0, VINTED_SWEEP_MAX), brands: brands.length };
  }

  /** Vinted: re-opens this search filtered to the good brands; the scan starts once that page has loaded. */
  async function vintedSweep(msg) {
    const min = Number(msg.brandMin);
    const { ids } = await vintedBrandIds(min);
    sweepNote = '';
    if (!ids.length) return { ...aggStatus(), error: `No brands scoring ${min}+ could be found on Vinted.` };
    const here = new URL(location.href);
    const url = new URL('/catalog', location.origin);
    for (const [k, v] of here.searchParams) if (!['brand_ids[]', 'page', 'time', 'search_id'].includes(k)) url.searchParams.append(k, v);
    const m = here.pathname.match(/^\/(catalog|brand)\/(\d+)/); // the category in the path: /catalog/2050-clothing
    if (m?.[1] === 'catalog' && !url.searchParams.has('catalog[]')) url.searchParams.append('catalog[]', m[2]);
    for (const id of ids) url.searchParams.append('brand_ids[]', String(id));
    try {
      sessionStorage.setItem(PENDING_KEY, JSON.stringify({ pages: msg.pages, method: msg.method, brandMin: min, tabId: msg.tabId, brands: ids.length, at: Date.now() }));
    } catch {
      return { ...aggStatus(), error: 'This tab blocks session storage, so a brand sweep can’t carry over to the filtered page.' };
    }
    setTimeout(() => location.assign(url.href), 50);
    return { ...aggStatus(), navigating: true };
  }

  /** After the brand-filtered Vinted page loads: start the scan the sweep asked for. */
  async function aggPending() {
    let p = null;
    try {
      p = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null');
      sessionStorage.removeItem(PENDING_KEY);
    } catch {
      return;
    }
    if (!p || Date.now() - p.at > 60000) return;
    await waitUntil(() => gridIds().length > 0, 10000);
    const st = await aggStart({ ...p, swept: true });
    if (st?.id != null) send({ type: 'mi-open-results', id: st.id, tabId: p.tabId });
  }

  async function aggStart(msg) {
    if (aggActive) return aggStatus();
    if (!aggSupported()) return { ...aggStatus(), error: WALK_ONLY ? `Open a ${site.name} listings page first.` : 'Open a Vinted search or catalogue page first.' };
    const brandMin = Number(msg.brandMin) || 0;
    if (brandMin && site.id === 'vinted' && !msg.swept) return vintedSweep(msg);
    const fast = msg.method !== 'pages' && FAST_SCAN;
    if (brandMin && !SWEEP) return { ...aggStatus(), error: `A brand sweep isn’t available on ${site.name} yet: choose All brands.` };
    if (brandMin && site.id !== 'vinted' && !fast) return { ...aggStatus(), error: 'A brand sweep reads the site’s data in the background: untick Click.' };
    aggActive = true;
    agg = {
      v: 1,
      id: Date.now(),
      site: site.name,
      siteId: site.id,
      retail: WALK_ONLY, // priced as shown on the site, not against Vinted's price history
      resale: CARD_SCAN, // and with no RRP to measure a discount from
      origin: location.origin,
      startUrl: location.href,
      query: queryLabel() + (brandMin ? ` · brands ${brandMin}+` : ''),
      brandMin, // a brand sweep: only brands scoring this or more
      sweep: null,
      method: null,
      status: 'running',
      startPage: currentPage(),
      maxPages: Math.max(1, Math.min(AGG_MAX_PAGES, Number(msg.pages) || 10)),
      pagesDone: 0,
      totalPages: null,
      totalEntries: null,
      tabId: msg.tabId ?? null,
      startedAt: Date.now(),
      updatedAt: Date.now(),
      error: null,
      items: [],
    };
    aggIds = new Set();
    await saveAgg();
    if (fast) {
      // Momox's feed or Yoox's page data; a brand sweep plans its brands from the site's brand list first
      const feed = site.id === 'momox' ? await momoxFeed() : null;
      const yoox = RETAIL_SCAN ? await yooxFirst() : null;
      if (feed || yoox) {
        if (brandMin) {
          agg.sweep = planSweep(feed ? feedBrands(feed.first) : yooxBrands(yoox), brandMin);
          if (!agg.sweep) {
            await aggFinish('done', `No brands scoring ${brandMin}+ are listed on this page.`);
            return aggStatus();
          }
          agg.query += ` (${agg.sweep.brands} brand${agg.sweep.brands === 1 ? "" : "s"})`;
        }
        if (feed) runFeed(feed);
        else runYooxFetch(yoox);
        return aggStatus();
      }
      if (brandMin) {
        await aggFinish('done', `Couldn’t read ${site.name}’s listings data, which a brand sweep needs. A scan without it still works.`);
        return aggStatus();
      }
    }
    if (MORE_SCAN) {
      runMore();
      return aggStatus();
    }
    const first = msg.method === 'pages' || WALK_ONLY ? null : await apiFirstPage();
    if (first) runApi(first);
    else {
      agg.method = 'pages';
      try {
        sessionStorage.setItem(RUN_KEY, String(agg.id));
      } catch {
        /* without sessionStorage a full page load ends the run; client-side navigation still works */
      }
      runWalker();
    }
    return aggStatus();
  }

  async function aggStop(id) {
    if (aggActive && (id == null || String(id) === String(agg.id))) return aggFinish('stopped');
    // a page-button run between page loads, not yet resumed here
    let runId = id;
    try {
      runId ??= sessionStorage.getItem(RUN_KEY);
    } catch {
      /* storage blocked */
    }
    runId ??= (await api.storage.local.get(AGG_KEY))[AGG_KEY]?.id;
    if (runId == null) return;
    const got = (await api.storage.local.get(scanKey(runId)))[scanKey(runId)];
    if (got?.status === 'running') {
      agg = got;
      await aggFinish('stopped');
    }
  }

  /** After a full page load, carry on a page-button run started in this tab. */
  async function aggResume() {
    let id = null;
    try {
      id = sessionStorage.getItem(RUN_KEY);
    } catch {
      return;
    }
    if (!id) return;
    const got = (await api.storage.local.get(scanKey(id)))[scanKey(id)];
    if (!got || String(got.id) !== id || got.status !== 'running' || got.method !== 'pages') {
      sessionStorage.removeItem(RUN_KEY);
      return;
    }
    agg = got;
    aggIds = new Set(got.items.map((i) => i.id));
    aggActive = true;
    runWalker();
  }

  api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'mi-page') sendResponse(summary());
    else if (msg?.type === 'mi-reveal') sendResponse(reveal(msg.id));
    else if (msg?.type === 'mi-filter') {
      filter.min = Math.max(0, Math.min(100, Number(msg.min) || 0));
      filter.unrated = !!msg.unrated;
      if ('sort' in msg) filter.sort = !!msg.sort;
      applyFilter();
      sendResponse(summary());
    } else if (msg?.type === 'mi-agg-start') {
      aggStart(msg).then(sendResponse);
      return true; // async response
    } else if (msg?.type === 'mi-agg-stop') {
      aggStop(msg.id).then(() => sendResponse(aggStatus()));
      return true;
    }
    return false;
  });

  function brandFromStructuredData(card) {
    for (const s of card.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const d = JSON.parse(s.textContent);
        const name = typeof d?.brand === 'string' ? d.brand : d?.brand?.name;
        if (name) {
          const b = lookup(name, { allowCommon: true });
          if (!b) noteUnknown(name);
          return b;
        }
      } catch {
        /* not JSON-LD we understand */
      }
    }
    return null;
  }

  /** The brand a site states in a data attribute on the card (Momox Fashion: data-item-brand). */
  function brandFromDataAttr(card) {
    const name = site.brandAttr && card.getAttribute(site.brandAttr)?.trim();
    if (!name) return null;
    const b = lookup(name, { allowCommon: true });
    if (!b && !outOfScope(card, [name])) noteUnknown(name);
    return b;
  }

  function brandFromTitleAttr(card) {
    const t = [card, ...card.querySelectorAll('[title]')].map((e) => e.getAttribute?.('title') || '').find((v) => /Brand:\s*[^,]+/i.test(v));
    const m = t && t.match(/Brand:\s*([^,]+)/i);
    if (!m) return null;
    const b = lookup(m[1], { allowCommon: true });
    if (!b) noteUnknown(m[1]);
    return b;
  }

  function scanLabels(root) {
    const sel = [site.label, GENERIC_LABEL].filter(Boolean).join(',');
    for (const el of root.querySelectorAll(sel)) {
      if (el.hasAttribute(DONE) || el.closest('.mi-badge-host') || el.childElementCount > 2) continue;
      const text = visibleText(el);
      if (!text || text.length > 60) continue;
      const brand = lookup(text, { allowCommon: true });
      if (brand) inject(el, brand);
      // a bare label (screen-reader text aside), not a wrapper holding more text
      else if ([...el.children].every((c) => c.matches(HIDDEN_TEXT)) && inListing(el) && !outOfScope(containerOf(el), [text])) noteUnknown(text);
    }
  }

  /** Whether a brand label sits on a listing (a grid cell or product card), not in the site's menus or filters. */
  function inListing(el) {
    if (el.closest('header, footer, nav, aside, form, [role="dialog"], [role="menu"], [role="listbox"]')) return false;
    if (site.item && el.closest(site.item)) return true;
    if (!site.card) return false;
    if (el.closest(site.card)) return true;
    const box = containerOf(el);
    return box !== el && !!box.querySelector(site.card);
  }

  function scanCards(root) {
    if (!site.card) return;
    const cards = root.matches?.(site.card) ? [root, ...root.querySelectorAll(site.card)] : root.querySelectorAll(site.card);
    for (const card of cards) {
      if (card.hasAttribute(DONE)) continue;
      card.setAttribute(DONE, '1');
      if (hasBadge(containerOf(card))) continue;
      const hinted = brandFromDataAttr(card) || brandFromStructuredData(card) || brandFromTitleAttr(card);
      const leaves = [...card.querySelectorAll('span, p, div, h2, h3, h4, strong')].filter((el) => isLeaf(el) && el.textContent.trim().length >= 2 && el.textContent.trim().length <= 40);
      let anchor = null;
      let brand = hinted;
      if (hinted) anchor = leaves.find((el) => lookup(el.textContent, { allowCommon: true })?.id === hinted.id);
      // a card that names its brand (data attribute) isn't searched for other brand-like words
      if (!brand && !(site.brandAttr && card.hasAttribute(site.brandAttr))) {
        for (const el of leaves) {
          const b = lookup(el.textContent, { allowCommon: false });
          if (b) {
            brand = b;
            anchor = el;
            break;
          }
        }
      }
      if (!brand && site.title) {
        const t = card.querySelector(site.title);
        if (t) {
          brand = lookupPrefix(t.textContent);
          anchor = t;
        }
      }
      if (brand) inject(anchor || (site.label && card.querySelector(site.label)) || leaves[0] || card, brand);
    }
  }

  function scanTitles(root) {
    if (!site.title) return;
    for (const t of root.querySelectorAll(site.title)) {
      if (t.hasAttribute(DONE)) continue;
      const brand = lookupPrefix(t.textContent);
      if (brand) inject(t, brand);
      else t.setAttribute(DONE, '1');
    }
  }

  function scan(root = document.body) {
    if (!index.size || !settings.enabled || settings.sites?.[site.id] === false) return;
    scanLabels(root);
    scanCards(root);
    scanTitles(root);
  }

  function clearAll() {
    document.querySelectorAll('.mi-badge-host').forEach((h) => h.remove());
    document.querySelectorAll(`[${DONE}]`).forEach((e) => e.removeAttribute(DONE));
    for (const { listings } of registry.values()) for (const { card } of listings) spotlightCard(card, -1);
    registry.clear();
  }

  // infinite scroll and client-side navigation: rescan added subtrees, batched
  let pending = new Set();
  let timer = 0;
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) for (const n of m.addedNodes) if (n.nodeType === 1 && !n.classList?.contains('mi-badge-host')) pending.add(n);
    if (pending.size && !timer)
      timer = setTimeout(() => {
        timer = 0;
        const roots = [...pending].filter((n) => n.isConnected);
        pending = new Set();
        roots.forEach((r) => scan(r));
        applyFilter();
        recordGrid();
      }, 250);
  });
  // cut off from the extension: stop watching the page, stop any scan, and drop queued messages (badges already drawn stay)
  stopHooks.push(() => {
    observer.disconnect();
    clearTimeout(timer);
    clearTimeout(recordTimer);
    clearTimeout(unknownTimer);
    clearTimeout(discountTimer);
    discountBatch = [];
    recordBatch = [];
    unknownBatch = [];
    aggActive = false;
  });

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */

  async function load() {
    const keys = [DATA_KEY, SETTINGS_KEY, DISCOUNTS_KEY, ...(MARKET ? [MARKET.STATS_KEY] : [])];
    const got = await api.storage.local.get(keys);
    settings = { ...settings, ...(got[SETTINGS_KEY] || {}) };
    if (got[DATA_KEY]?.brands) buildIndex(got[DATA_KEY]);
    if (MARKET) marketStats = got[MARKET.STATS_KEY] ?? null;
    discountStats = got[DISCOUNTS_KEY] ?? null;
  }

  api.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local') return;
    // new typical prices apply to listings badged from now on; the first set redraws the page so deal scores appear
    if (changes[DISCOUNTS_KEY]) discountStats = changes[DISCOUNTS_KEY].newValue ?? null; // used by tooltips from now on
    const stats = MARKET && changes[MARKET.STATS_KEY];
    const firstStats = stats && !marketStats && stats.newValue;
    if (stats) marketStats = stats.newValue ?? null;
    if (!(changes[DATA_KEY] || changes[SETTINGS_KEY] || firstStats)) return;
    await load();
    clearAll();
    scan();
    applyFilter();
  });

  // Wait for the page to finish loading and go idle before touching it: React/Next.js
  // sites hydrate server-rendered markup first, and editing it earlier causes a
  // hydration mismatch (seen on Vinted).
  const afterHydration = () =>
    new Promise((resolve) => {
      const settle = () => setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(resolve, { timeout: 3000 }) : resolve()), 1200);
      if (document.readyState === 'complete') settle();
      else window.addEventListener('load', settle, { once: true });
    });

  // the extension going away mid-load just stops this copy; any other error is still reported
  const orStop = (e) => {
    if (alive() && !/context invalidated/i.test(e?.message)) throw e;
    shutdown();
  };
  Promise.all([load(), afterHydration()])
    .then(() => {
      if (dead) return;
      scan();
      applyFilter();
      recordGrid();
      observer.observe(document.body, { childList: true, subtree: true });
      aggResume().catch(orStop);
      aggPending().catch(orStop); // a Vinted brand sweep reloaded this tab with its brand filter
    })
    .catch(orStop);
})();
