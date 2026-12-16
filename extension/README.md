# Menswear Index — browser extension

Shows each brand's Menswear Index score, tier and a breakdown next to its name on **Yoox, Farfetch, SSENSE, Grailed, Vinted, eBay, Momox Fashion, END. and TK Maxx**. Where the price can be judged, the badge adds a second score beside it: a **discount score** on retail sites (from the listing's RRP) or a **price score** on Vinted (from that Vinted site's price history). Methodology v1.1 (November 2026) changed how both are shown; see METHODOLOGY.md §2.5.

**Clothing only (v1.2).** The index rates clothing, so shoe and accessory listings (boots, trainers, bags, hats, belts, sunglasses, ties, watches…) get no badge and no deal score, and stay out of scans, the Vinted price history and the unscored-brands list. A listing counts as one when its title names a shoe or accessory and no garment, or names nothing while the page is a shoes or accessories page. The brand's own name is left out of the test, and common trainer models count as footwear. Brands moved from footwear or accessories (Nike, Adidas, Hermès…) are rated on their clothing; where a brand's build hasn't been assessed from evidence, the tooltip shows one "Build quality 60" bar, marked as not inferred from price, and a wider range.

- **Badge:** the brand score as a filled tile in its band's colour (a whole number), then the tier symbol. With an RRP discount it reads `75 → 80 $$ ✓ Buy`: the discount score is an **outlined** tile, green when the price lifts it above the brand score, red when it drops below, grey within a point, so it is never mistaken for a brand rating; then **✓ Buy** (the discount meets the brand's buy-at threshold) or **Wait**. At full price (0% off) the badge says **Full price** instead of scoring it. On Vinted, `75 → 81` shows the price score, or **⚠ Check** when a listing is unusually cheap. With no price to judge, the brand score alone.
- **Tooltip (hover or focus):** where the brand stands ("Top 4% of 2,878 rated brands"), tier, the discount or price score and how far it moves from the brand score, the brand score with its band and **evidence range**, the eight dimension scores (or one build-quality bar where material, construction, longevity and consistency haven't been assessed separately), the discount against the threshold and how it compares with the discounts this browser has seen for the same tier on the same site, notes for licensed names, documented changes in make and made-for-outlet stock, and whether the score rests on recorded sources.
- **Click:** opens the brand's dossier on the site in a new tab, without following the product link.

## Best brands on a page

Open the popup on any supported listings page:

- **On this page** ranks every recognised brand on the page, best first: by its best deal score where one of its listings shows an RRP, otherwise by index score. Each row shows that score, rank, tier, how many listings it has here, and how many of those are a ✓ Buy. The list refreshes while the popup is open, so brands loaded by infinite scroll appear too.
- **Showing tick.** Each brand has a filled ✓ while at least one of its listings is still on screen. When all of them are hidden, whether by the score filter, the site's own filters or another extension, the row is greyed out with a hollow circle and moves to the bottom. A brand that's only partly hidden reads "2 of 6 showing". The header counts what's showing too.
- **Click a brand** to scroll to its listings that are still showing, and flash them.
- **Hide listings scoring below** is a slider from Off to 85. It hides every listing whose score (deal score if it has one, otherwise index score) is below the level, including listings that load as you scroll. On Vinted it hides the whole grid cell, so the grid closes up, and you can also tick **Also hide brands not in the index**. The filter is kept only in the page's memory: reloading the page or closing the tab shows everything again.
- **Sort this page by score** moves the best-scoring listings to the top of the grid, with unrecognised brands last. It uses the CSS `order` property, so the site's markup is untouched; it works where listings sit in a flex or grid container (Vinted) and does nothing elsewhere. Like the filter, it lasts until the page reloads.
- **Spotlight** (Off / 70+ / 75+ / 80+) outlines every listing whose score (deal score if it has one, otherwise index score) is at or above that level, on this page and as more load. It's a setting, so it stays on across pages and sites. It outlines the good listings rather than dimming the rest, because an unrecognised brand isn't necessarily a bad one.

## END. and TK Maxx

**END.** (checked on the live site, December 2026) moved to Shopify in 2026. Its German store is `endclothing.com/en-eu/…`, in euros and in English; the old `/de/…` pages return 404. Each listing is `<li class="ais-Hits-item"><article class="prd-Card">` and has no brand element. The brand starts the title (`<h3 class="prd-Card_Title">Stone Island Nylon Metal EcoNyl Down Vest</h3>`), so it's read as the longest brand name the title starts with, as on eBay. A brand in the index that is also a common word is never matched this way. On sale, the RRP is `<s class="prd-Price_RegularPrice">` (holding a hidden "Regular price" label) and the price is `span.prd-Price_SalePrice`. At full price there's only `span.prd-Price`, so a lone price is the RRP and the badge says "Full price". Tested live on two pages. On a sale page, 31 of 36 listings were badged, with discounts of 25–50% read correctly; the rest were brands not in the index. On a new-in page the badges gave full-price verdicts, and sneakers, boots and bags were left out. A shoe whose title names no shoe word ("Nike Goadome Low Foam") still gets a badge.

**TK Maxx** (checked on the live German site, December 2026; `tkmaxx.de` redirects to `tkmaxx.com/de/de/`, and the UK site shares the markup). Each listing is `<li class="c-product-grid__item"><a class="c-product-card">`. The brand is in `.c-product-card__text--brand strong`, the price in `.c-product-card__price-val` (or `.c-product-card__sale-price` when TK Maxx has cut it), and the RRP in `.c-product-card__rrp` ("UVP 1.170,00 €"). TK Maxx refuses the automated test browser. So two live pages were captured (men's wool clothing and men's sportswear, 72 listings each) and served to the extension locally. It badged 35 and 36 listings, with no double badges and UVP discounts matching TK Maxx's own percentages. The rest were provisional brands (hidden unless switched on), brands not in the index, or gloves and goggles. "Calvin Klein Golf" was added as a Calvin Klein alias.

**Lounge by Zalando** (`zalando-lounge.de`) isn't supported. Every product page is behind a member login, so its listing markup couldn't be read.

## Scan several pages (Vinted, Yoox, Momox Fashion, TK Maxx)

**On TK Maxx** there is no page bar: the **Mehr anzeigen** button (`.c-load-more .load-more-btn`) adds the next 72 listings to the same grid, under a count ("Du hast 72 von 445 Produkten gesehen"). The scan reads the cards on screen, clicks the button, waits for new cards (up to 12 s), reads only those, and repeats. It stops when the button goes (everything is showing), at the number of clicks chosen (the popup's page menu reads "3 × more", "10 × more"…; each click is one page), at 6,000 listings, or on Stop. The total comes from the count. Each card gives its product code (`/p/29264643`), brand, name, price (`.c-product-card__price-val`, or `.c-product-card__sale-price` when TK Maxx has cut it) and UVP (`.c-product-card__rrp`), so the results have the same RRP discount score as the badges. Only clothing is kept. The scan works in the tab, so leave it open. There's no brand sweep on TK Maxx yet.

**Tested (December 2026)** on the captured live wool-clothing page (72 listings, "72 von 445"), served locally with a stand-in for TK Maxx's script that adds 72 copies of the cards per click: TK Maxx now refuses both test browsers, so the real button's loading couldn't be watched. With 10 clicks asked for it clicked until all 445 showed and the button went: 421 clothing listings over 7 batches in 14 seconds, with UVP discounts. With 3 it stopped at 204.

**Fast scans (December 2026).** On Momox and Yoox the scan now reads the site's own data in the background, with no scrolling or clicking, and the tab stays free. If that data isn't there or doesn't match the grid on screen, it falls back to clicking through the pages as described below (tick **Click** to force that).
- **Momox Fashion** fills its grid from a product-search feed (`ac.cnstrc.com/browse/…` or `/search/…`), called with the page's own filters and sort. The scan finds the feed request whose results are the grid on screen (from the browser's resource timing list), then reads on from the current page, 200 listings a request, 0.6–1.1 s apart. Each result carries brand, name, price (`price_momoxfashion_de`), size, condition, photo and category tags (`gender_male.titlecat_clothing.maincat_outerwear.subcat_jacket`): only `titlecat_clothing` is kept. Tested live: 10 pages' worth (600 listings, 585 from index brands) in 4 seconds.
- **Yoox** sends each results page with its listings as data: `__NEXT_DATA__` → `algoliaServerState.initialResults.<index>.results[0].hits`, 60 a page, each with its product code (`variantId`), designer (`model.brand`: `"FAY-175"`, or `"GIORGIO ARMANI-150 > EMPORIO ARMANI-128"` for a line within a house), category, current price and RRP (`modelBestOfferByPrice.currentPrice` / `retailPrice`; `fullPrice` is Yoox's own earlier price and isn't used). The scan fetches `?page=N` and reads that data, about 1.5 s a page plus a 0.7–1.2 s pause. Yoox refuses the extension's test browser, so this was tested on live pages captured with a plain browser and served locally: 3 pages, 180 listings with correct prices, RRPs and discounts, in 2 seconds.

**Brand sweep.** The popup's brand menu (**All brands**, **65+** … **80+**) asks the site for only the brands scoring at or above that level, using the site's own brand filter, so the scan reads none of the rest. Provisional brands are never included.
- **Momox:** the feed lists every brand on the page with its count (`facets` → `brand_name`, 1,204 on men's clothing). Brands in the index at the level, with listings, are requested 40 at a time (`filters[brand_name]=…`, repeated, which the feed treats as "any of"), best-scoring first. The sweep reads every listing of those brands, up to 6,000, whatever the page count. Tested live on men's clothing: 75+ was 23 brands and 1,434 listings, all read in 9 seconds; 70+ was 71 brands and 6,329 listings.
- **Yoox:** the page data lists the page's 350 largest designers with counts (`facets['model.brand']`), and the address filters by designer id, several at once (`d=175,221`). Designers outside those 350 can't be swept. Tested on captured live pages: 80+ on men's clothing was Rick Owens alone (530 listed), and all 446 listings the filter returned were read in 7 seconds.
- **Vinted:** brand ids come from Vinted's brand search (`/api/v2/brands?keyword=…`, matched to the index by name and alias) and are kept in `mi-vinted-brand-ids`, so each brand is looked up once (the first 75+ sweep looks up about 120). The tab then reloads the same search with up to 100 `brand_ids[]`, best-scoring first, and the scan starts by itself once it loads (`mi-agg-pending` in the tab's `sessionStorage`), with its results tab opened behind. Here the page count still applies. Tested live: 80+ on men's clothing looked up 21 brands, found 17 Vinted brand ids, and scanned 2 pages: 197 listings, all from brands scoring 80+.

**Vinted's catalogue API** (`/api/v2/catalog/items`) answered 404 to a browser that wasn't logged in (December 2026), so there the scan clicks through the pages. Logged in, it may still read the API.

**On Momox Fashion, clicking through the pages:** the popup's scan works on any listings page: a category such as `/collections/herren-bekleidung`, a brand page or a search. It reads each grid card's own data (`<product-card data-item-uuid data-item-brand data-item-name data-item-price data-item-size data-item-condition data-item-category-2…>`), then clicks the page bar's next control, a `<div class="collection-next-page" data-page="N">` that redraws the grid in place and sets `?page=N`. The page total is the highest `data-page` in the bar, and the next control is hidden on the last page. Cards in the recommendation sliders are ignored: only `collection-grid` counts. On a first page load, the cards further down start as templates (`data-item-price="{{ product.price }}"`, showing 0,00 €). The scan scrolls the grid until they fill in, and a value still unfilled is treated as missing. Only clothing is kept (`data-item-category-2="titlecat_clothing"`). The category tags give the item type for the results' category filter ("maincat_outerwear subcat_jacket"), since titles are in German.

In the results tab a Momox scan is like its badges: resale, with no deal score. The price is what Momox charges. Its struck-through price is Momox's own earlier price for the piece, not an RRP, so there's no discount or price score, deal filter or deal sort. Each card says "Resale: brand score only". Momox listings never go into the Vinted price history.

**Tested (December 2026)** on the live site in headless Chrome. Men's clothing, 3 pages: 141 listings (47 a page), 128 from brands in the index, all with photos and prices, ending on `?page=3`. A search for "hugo boss", 2 pages: 85 clothing listings, with shoes and bags left out. The Yoox mock scans were rerun unchanged.

**On Yoox, clicking through the pages:** the same popup section works on any listings page (a category, designer or search page with at least a few products). On each page it scrolls to the bottom step by step so that every lazily loaded listing and photo appears, reads the grid, then clicks the **next-page arrow** and waits for the new grid. Each card gives its brand, item type, price and RRP. A listing is identified by the product code in its link (`/it/16406867HF/item`).

**Yoox's real markup** (read from the live site, November 2026): each listing is an `<article data-variant="16406867HF">`. The brand is the `<strong>` in `span.item-data`, with the item type in the `<span>` after it ("Giubbotti"). The three prices are tagged: `data-ta="current-price"` is what you pay, `"retail-price"` is the RRP, and `"minimum-price"` is the EU's lowest price in the last 30 days. The extension reads those tags, so it works whatever language the labels are in ("Prezzo retail", "Retail price", …). It never takes the 30-day low for an RRP. The brand `<strong>` counts as a brand label, so Yoox brands that aren't in the index go to the "Brands not in the index" list.

It looks for the arrow in the page bar, outside the header and footer: a navigation element holding numbered page controls, or a "page 1 of 334" count with arrows, which is what Yoox shows ("Pagina 1 di 334"). It takes a control that says it goes forward (in its label, title, class, test id, text or icon: "next", "›", "chevron-right" and so on, in six languages), or else an icon-only control after the last page number. It skips "first page", "previous" and "last page" controls ("Ultima pagina"). A greyed-out arrow means the last page. Yoox's arrow links point at an internal server address (`yoox-navigation-prd01-master.head.yoox.aws.prod.e-comm/…`), so the extension points the link back at www.yoox.com before clicking. The click then works whether Yoox's page handles it or the browser follows the link. If there's no arrow, it falls back to a link to page N+1, then to the address with `page=N+1`. The page total comes from "page N of M", or else the highest number in the page bar, so it stops on the last page.

In the results tab a Yoox scan's price is the price shown on Yoox, with no buyer protection or postage. Its deal score is the badge's RRP deal score: the brand score adjusted for the discount against the brand's buy-at threshold. Each card shows the discount and the buy-at threshold, ✓ when the listing is at or past it, and the RRP under the price. Listings can also be sorted by discount, and the CSV has `rrp` and `discount_pct` columns. Yoox listings never go into the Vinted price history.

**Tested (November 2026)** in headless Chrome against a mock Yoox served at `www.yoox.com`, with cards that load as the page scrolls. Two kinds of page bar were tested: icon-only arrow buttons that redraw the grid in place, and labelled arrow links that load a new page. Tests covered stopping at the page count, asking for more pages than exist, the RRP deal score and the results tab. Yoox blocks automated browsers, so the arrow and card readers follow general patterns. They are best-effort until checked on the live site. Then a page of the live Italian site was captured (12 cards and the page bar), and a mock built from that exact markup was scanned. It ran both with the page handling the arrow click itself and with plain links. All 36 listings over 3 pages were read, with correct RRPs (including €1.990), the 30-day low ignored, the last page detected from "Pagina 3 di 3", and an unknown brand added to the list. Yoox started refusing the headless browser after a few visits, so a full scan on the live site hasn't been run.

On a Vinted search or catalogue page, the popup's **Scan several pages** collects every listing from 3, 5, 10, 20 or 50 result pages, starting at the current one, and opens them in a results tab.

**How it reads the pages.** Two ways:
- **In the background (default).** It reads Vinted's catalogue API (`/api/v2/catalog/items`) from the page, with your session, using the same filters as the page's address (`catalog[]=…` becomes `catalog_ids=…` and so on). That's 96 listings per request, and the tab isn't touched. Requests are 0.8–1.5 s apart; after an HTTP 429 it waits 6 s and tries once more. Before using the API it checks the first page against the grid on screen. If under a quarter of the listings on screen are in the API's page, it doesn't trust the API's filters and switches to clicking.
- **Clicking the page buttons in the tab.** This is used if the API fails or disagrees, or if you tick the box. It reads the grid, finds the next-page control (a link to page N+1, a "next" button, or failing those, the address with `page=N+1`), clicks it, waits for a new grid, and repeats. A full page load restarts the content script, so the run is kept in the tab's `sessionStorage` and picks up after each load. Leave the tab open while it runs.

Either way it stops at the page count, at the last page (a page with nothing new), at 6,000 listings, or when you press Stop (in the popup or the results tab). Every scan is kept in `storage.local` under its own key (`mi-scan-<id>`), with a list of past scans (`mi-scans`) and the latest one's summary (`mi-agg`, for the popup). The newest 50 are kept, and the extension asks for `unlimitedStorage` so large scans fit.

**Each results tab shows one scan and stays on it.** Its address names the scan (`results.html?scan=<id>`), so starting another scan opens a new tab and leaves the earlier ones as they were, and reloading a tab brings back the same scan. The **Scans** menu in the header switches the tab to any past scan, and **Delete** removes one (saved listings are kept). A results tab opened without a scan shows the latest one and pins itself to it.

**The results tab** (`src/results.html`) updates live while the scan runs. Its views:
- **Listings:** every listing as a card with photo, **brand score and deal score side by side**, tier, total price (with the listed price underneath), size, condition, favourites, and how its total compares with the typical price. Sorted by deal score by default; also by brand score, total price, favourites or page order.
- **Brands:** one row per brand: score, rank, tier, listings, cheapest and median total, and its best deal score. Click a row to see that brand's listings.
- **Saved:** listings you've starred. They're kept across scans (`mi-saved`), and their deal scores are worked out again from the latest price history.

Filters (in every view except Saved): minimum deal score, minimum brand score (a minimum hides listings without that score), total price range, title or brand search, only brands in the index, only brands with 3+ listings here, tier, size and condition. The price range applies to the total you pay and is remembered for every scan (`mi-results-prefs`); the postage estimate it uses can be changed there too. **Hide brand** on a card hides that brand everywhere in the results until you show it again (`mi-muted`). **Export CSV** writes the current view, with deal score, total and typical price.

**Tested (November 2026)** against a mock Vinted served at `https://www.vinted.co.uk` in Edge, covering the API path, clicking with full page loads, clicking with client-side navigation, asking for more pages than exist, and Stop. The API parameters and page-button selectors follow Vinted's known markup, but they haven't been checked on the live site yet.

## Brands not in the index

When a site labels a listing's brand with a name that isn't in the data, the extension adds that name to a list kept in `storage.local` (`mi-unknown`). The list holds names only, no counts, and each name appears once (compared the way brand names are matched, so case and accents don't make duplicates). Provisional brands (137 labels with placeholder scores) are listed too, so they get properly scored.

A name is taken from a brand label inside a listing (not from menus, filters or dialogs), from a listing's structured data or "Brand:" title, and from the brands of listings read by a scan. Names that aren't brands are skipped: "Other", "Unbranded", "Handmade", "Vintage", "No brand" and the same in other languages; anything over 40 characters or 5 words; prices; numbers. So are item descriptions typed in the brand field (a name with a garment word, such as "Herren Jacke" or "Doudoune homme"), and the names in the data's `skip` list (`scripts/not-brands.mjs`): names checked by hand and found not to be a men's clothing brand, such as merchandise ("NBA", "Star Wars"), shoe and accessory makers, women's or children's labels, shops, and names that couldn't be identified. The next sync drops those from a list already collected. Sites that label brands give the most (Vinted, Yoox, Farfetch, Grailed, Momox Fashion). eBay results don't label brands, so unknown brands there can't be told from the rest of the title.

The popup's **Unscored brands** row shows how many there are, with **Copy** (one name per line), **Save** (downloads `menswear-index-unknown-brands.txt`, sorted A–Z) and **Clear** (click twice). When the data updates, names it now includes leave the list. Once scores for them are added to the roster and published, they drop off at the next sync.

## Price score on Vinted

Vinted listings have no RRP, so the deal score there, called the **price score**, comes from the extension’s own price history instead. It sits next to the brand score: on the badge (`76 → 91`), on every card in the results tab, and in the popup’s ranking of brands on a page.

**Unusually cheap listings.** A price far below typical is also how a fake or a misdescribed item looks. A listing more than 40% below the typical price for a brand widely counterfeited on resale (`scripts/brand-notes.mjs`: Stone Island, Moncler, Canada Goose, Nike and so on), or more than 70% below for any brand, is marked **⚠ Check**. Its price adds nothing to its score, so it can't top the results tab's deal ranking, and the tooltip and card say why.

**The price history.** Every Vinted listing the extension sees, whether you browse a page or scan several, is saved in the extension’s IndexedDB (`mi-market`, in `src/market.js`): brand, category, condition, listed price and the price including buyer protection. The category comes from the title, with the brand name taken out first; if the title doesn’t say, it comes from where the listing was found (your search words, or the Vinted category page, e.g. `/catalog/79-jumpers-sweaters`). There are about 30 categories, so a brand’s T-shirts, polos, shirts, knitwear, sweatshirts, denim jackets, parkas, gilets, fleeces, blazers, suits, jeans, trousers, shorts, swimwear, boots, trainers, shoes, sandals, bags, hats, belts and so on each have their own typical price. Categories are worked out again from the saved titles every time typical prices are rebuilt, so improvements to the categoriser apply to the whole history. A listing seen again keeps its latest price. Prices from the last 180 days count, and anything older than a year is deleted. The background rebuilds the typical prices a few seconds after new listings arrive and publishes them to `storage.local` (`mi-market-stats`). Scans saved before this existed were added to the history when the extension updated.

**Each Vinted country site is its own market.** Every saved listing records the site it was seen on (`vinted.co.uk`, `vinted.fr`, `vinted.de`, …), and every typical price is for one site only. A jacket on vinted.fr is only compared with vinted.fr prices, even though vinted.de, vinted.it and others also price in euros. The same listing seen on two sites counts once in each. A site with no history yet gives no deal score; it never borrows another country's. The postage estimate is also kept per site. Listings saved before sites were recorded were assigned by currency when the extension updated (GBP to vinted.co.uk, PLN to vinted.pl, and so on). Euro listings from then were dropped, since the euro is shared by many sites. Retail scans (Yoox) never enter the history.

**Total price.** Everything is compared on what you’d actually pay: the item, plus buyer protection (Vinted’s own figure where the listing shows it, otherwise 0.70 + 5% of the price), plus a postage estimate (£2.99 by default; change it in the results tab). The listing grid doesn’t show postage, so it’s an estimate.

**Typical price.** The median total for that brand in that category. **Prices are never compared across categories:** a brand’s T-shirts are compared with its T-shirts, its denim jackets with its jackets. While a brand has few listings in a category, its median is blended with the median for its tier in the same category (Premium T-shirts, say), weighted 6 listings’ worth, in log space. If that’s thin too (under 8 listings), the tier’s median for the wider family (Premium tops, all outerwear, all footwear) stands in, weighted 3 listings’ worth and with less confidence. A brand’s prices in other categories are never used. With fewer than 3 listings of the brand in the category and no usable tier figure, there’s no deal score yet. Listings whose category can’t be told from the title or the search get no deal score and are left out of the typical prices.

```
price adjustment = 17 × ln(typical ÷ total), at most ±15
                   × min(1, (brand listings + tier listings ÷ 4) ÷ 12), at least 0.3
condition        = new with tags +3, new without tags +2, very good 0, good −2, satisfactory −5
deal score       = brand score + price adjustment + condition, held within 0–100
```

At exactly the typical price, in very good condition, the deal score equals the brand score. Half the typical price adds about 12 and double takes about 12 away. For example, a Drake’s knit (brand score 78) with a typical total of £57: £31 total scores 88, £51 scores 80. The ratio is used rather than a percentage, so cheap and expensive items move the same way. The confidence factor stops a brand with three listings swinging as hard as one with thirty.

Limits: these are asking prices, not sold prices (Vinted doesn’t show those), so typical prices run a little high; a very low price can mean a fault or a different item, so check the photos.

## Build and install

```bash
npm run data:generate      # writes public/brands.json and public/extension.json
npm run extension:build    # writes extension/dist/chrome and extension/dist/firefox
```

- **Chrome / Edge / Brave:** open `chrome://extensions`, turn on Developer mode, choose **Load unpacked**, and pick `extension/dist/chrome`.
- **Firefox (121+):** open `about:debugging` → This Firefox → **Load Temporary Add-on**, and pick `extension/dist/firefox/manifest.json`. Firefox asks you to allow the extension on each site the first time.

## How it works

| Part | File | What it does |
|---|---|---|
| Data | `public/extension.json` | Compact lookup (about 370 KB, 90 KB gzipped) written by the generator: id, name, aliases, score, rank, tier, buy-at threshold, eight dimension scores, discipline, provisional flag |
| Sync | `src/background.js` | Seeds from the copy bundled at build time (and again after an update whenever the bundled copy is newer than what is stored), then refreshes daily from the `public/extension.json` published in the public GitHub repo (`raw.githubusercontent.com`), so every push updates installed extensions within a day; the address is `DATA_URL` in `src/background.js` and `src/popup.js`, and can be changed in the popup; an older published file never replaces newer data (a static file on Cloudflare Pages, so nothing to run or pay for). "Sync now" is in the popup |
| Overlay | `src/content.js` | Matches brand names, injects badges in shadow DOM so site CSS can't affect them, and watches for infinite-scroll cards with a MutationObserver |
| Market | `src/market.js` | Price history in IndexedDB, categories from titles, buyer-protection and postage totals, typical prices and the Vinted deal score (shared by the background, content script and results page) |
| Popup | `src/popup.html` | Brands on this page, filter, sort, spotlight, scan several pages, brands not in the index (copy, download, clear), data status, Sync now, per-site switches, provisional brands on/off, the site address for badge links, and the data file address |
| Results | `src/results.html` | The listings from a multi-page scan: Listings, Brands and Saved views, deal scores, filters, scan history, CSV export |

**Matching.** Names are folded (case, accents, apostrophes, full stops, "&"/"and") and checked against catalogue names plus aliases from `scripts/aliases.mjs`. A card's brand is read, in order of reliability, from:
1. Brand-label elements (`itemprop="brand"`, brand/designer test ids and classes, and per-site selectors)
2. The product's structured data (JSON-LD)
3. A "Brand: …" title attribute
4. A short text in the card that exactly equals a brand name
5. The start of a listing title (eBay)

Brand names that are everyday words ("Next", "On", "Gap", "Closed", …) are matched only where the page labels the text as a brand, never by scanning titles.

**Discount score** (the retail deal score). The brand score adjusted for the price paid, weighted towards the brand. It applies only when the listing is discounted: at full price the badge says "Full price" and keeps the brand score.

```
price-adjusted = index score + (discount − buy-at threshold) ÷ 0.9
deal score     = average of index score and price-adjusted score,
                 at most 15 above the index score, clamped to 0–100
```

The 0.9 comes from the buy-at formula, which lowers the threshold by 0.9 discount points for each index point. So the extension reuses the index's own exchange rate between quality and discount rather than adding a new one.

**Discount context.** Every RRP discount the extension sees on a retail site is counted in the browser by site and tier (`mi-discounts`, one count per listing). Once 30 are known for a tier, the tooltip says how deep a discount is against them. This is local market context for the fixed buy-at threshold, and the data a future calibration of it needs.

RRPs are often inflated, especially at outlets, so the discount score leans on the brand. Averaging halves the price's pull: each point of discount past the threshold adds about 0.55, and each point short of it takes about 0.55 away. A discount can add at most 15 points, so a headline "−85%" can't carry a middling brand into the top bands. At exactly the threshold, the discount score equals the brand score.

Examples:
- Gucci (brand score 73, buy at 51%) at €40 instead of €520 is 92% off. Its discount score is 88, which is the full +15.
- Buscemi (brand score 63, buy at 62%) at £46 from a £298 "reference price" is 85% off, a discount score of 76.
- Uniqlo (brand score 66, buy at 44%) has a discount score of 66 at 44% off. At full price the badge says "Full price" and shows no discount score (in v1.0 it showed 44.8, in red).

A brand with a high Value score has a lower threshold, so its full price already counts as fairer. The weight and the cap are `DEAL_WEIGHT` and `DEAL_MAX_GAIN` in `src/content.js`.

**Reading the RRP.** The extension never guesses an RRP; a listing without one keeps the index score. It reads a price as the RRP only when:
- it's struck through, whether by `<s>`/`<del>` markup, a CSS line-through, or a class name such as `line-through` or `old-price`;
- the page labels it in words: "RRP", "Was", "Reference price", "Original price", "Retail price" (and the same in Italian, French, German, Spanish and Dutch, such as "Prezzo retail" or "Prix de vente conseillé"), "List price", "Regular price", "Compare at", "UVP" or "statt". The label must be in the same element, just before it, or in a small block holding no other price. Label words and a trailing "(-84%)" are ignored when reading a price, so "NOW £ 46" reads as £46; or
- the site is a full-price retailer verified on its real markup (currently SSENSE and END.), and the card shows exactly one price. That price is the RRP, so the listing is 0% off. Two different unstruck prices could be a sale it failed to read, so they count as unknown.

**Each site is scored on its own terms, never with another site's prices** (`deal` in each site's entry in `SITES`):
- **New retail (SSENSE, Farfetch, Yoox, END., TK Maxx):** the RRP deal score above, from the listing's own price and RRP. No other listing or site is involved. TK Maxx shows its RRP as "UVP". When it has also cut its own price, that earlier TK Maxx price is struck through, and the discount is still measured against the UVP. TK Maxx is off-price, so a listing there without a UVP gets no discount score rather than "Full price". Farfetch also sells pre-owned pieces in the same grids; a card saying "Pre-owned", "Pre-loved" or "Second-hand" gets no deal score, because the buy-at threshold is a discount for buying new.
- **Vinted:** its own price history, kept separately for each Vinted country site (see "Deal score on Vinted").
- **Resale without a history (Grailed, eBay, Momox Fashion):** no deal score at all, only the brand score. There, a struck-through price is usually the seller's earlier asking price, not an RRP, and a buy-at threshold for buying new doesn't apply to used items. On Momox Fashion the struck-through price (with its "-15 %" badge) is Momox's own earlier price for the same used piece. Estimating an RRP would mean inventing what each item costs new. The tooltip says why.

Prices with thousands separators read correctly whichever style the site uses: £1,000 and €1.290 are thousands, and €12,50 is twelve and a half.

**Provisional brands** (placeholder scores) are hidden by default; switch them on in the popup.

## Before publishing

- **Data comes from GitHub.** Sync reads `public/extension.json` from the public repo, which GitHub serves with `Access-Control-Allow-Origin: *`. It only needs the repo to stay public and the file to be committed after `npm run data:generate`. If sync fails, badges keep using the bundled data, which is as current as the last `npm run extension:build`.
- **Set the site address** (for badge links). The default is `https://menswear-index.pages.dev`, from the README's deploy command. If your Pages project has another address, change `DEFAULTS.endpoint` in `src/background.js`, `src/popup.js` and `DEFAULT_SITE` in `src/content.js`. Users can also change it in the popup.
- **CORS.** If the data file is moved to the Pages site, `public/_headers` serves `/extension.json` with `Access-Control-Allow-Origin: *`, which lets the extension fetch it with no host permissions.
- **Test status (October 2026):**
  - Vinted, live: one badge per listing.
  - SSENSE, on its real page markup: 46 of 46 cards badged; all 9 sale items got the correct verdict and deal score, and full-price items scored as 0% off.
  - eBay, Yoox and Farfetch block automated browsers, so they were tested on mocked grids served at their real addresses. Their selectors are best-effort until checked on the live sites.
  - Grailed renders listings in the browser, so its markup couldn't be captured; it relies on the generic matching.
  - Firefox is untested.
- **Store listing.** Chrome Web Store and Firefox Add-ons require zipping the build folders and writing a privacy note. The extension collects nothing and sends nothing; it only downloads `extension.json` from GitHub.
