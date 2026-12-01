# The Menswear Index — Methodology v1.2

**What changed in v1.2 (29 November 2026):**

- **Clothing only.** Footwear and accessories are out of scope. 973 footwear-only and accessories-only brands were removed, then six more makers of backpacks, blankets and scarves. 44 brands classed footwear or accessories that sell substantial clothing (Nike, Adidas, New Balance, Timberland, Hermès, Louis Vuitton and others) stay, moved to a clothing discipline and rated on their clothing alone (`scripts/scope.mjs`). Sock makers count as clothing. 21 clothing brands best known for shoes or bags (Prada, Gucci, Dior, Balenciaga, Aigle and others) are rated on their clothing, with a neutral build until it is assessed (REVIEW_ON_CLOTHING). Signature pieces that are shoes or accessories were removed from every brand. The extension skips shoe and accessory listings.
- **Build quality is never inferred from price.** Where there is no build evidence, the four build dimensions are published at the neutral 60 with an evidence range of at least ±12 (§2.2). That covers the least-documented brands, the 44 moved brands (whose build was scored on shoes or accessories) and brands researched without finding build facts. Build scores move only on recorded evidence about the clothing (§5).
- The first evidence-based build scores, for 10 brands from the 28 November research pilot (`docs/research-pilot`), and two tier corrections from price evidence: Geoffrey B. Small to atelier, Fusalp to premium.

**What changed in v1.1 (28 November 2026), after an audit of the ratings against their main use, the browser extension:**

- Value Integrity is published **relative to tier peers**, as §2.1 always said; it had been scored as absolute cheapness (§2.1).
- Low confidence **no longer lifts weak brands** toward 60: it only tempers scores above the prior, and is shown as an **evidence range** (§2.2).
- Scores and ranks are shown in **whole points**, ranked on the whole-point composite (§2.3). Provisional brands are **not ranked**.
- Buy-at is rounded to the **whole percent**, not to 5% steps (§2.4).
- The extension's deal scores are named for their method (**discount score**, **price score**), sit on their own scale, show full price as neutral, and withhold the score for **unusually cheap** resale listings (§2.5).
- Every brand carries its **review date and evidence basis**, and the four build dimensions are flagged where they have not been assessed separately (§5).

The index answers one question: **if you spent your money here, how good is what you would own, and for how long?**
Every brand is scored 0–100 on eight dimensions against a written rubric. The scores are combined into one composite and ranked dynamically.

The constants below are implemented in `src/App.tsx` (§1 and §3) and `scripts/generate-brands.mjs`. The generator writes `weights` into every `brands.json`, and the app recomputes composites from those weights when it loads, so the data and the UI cannot drift apart.

---

## 1. Taxonomy

### 1.1 Disciplines (primary category plus optional secondaries)

Each brand has one **primary** discipline, which determines its discipline rank. It can also have **secondary** disciplines, which make it discoverable under those filters. Drake's, for example, is primary *Shirting & Haberdashery*, with *Trad* and *Tailoring* as secondaries. So far only 17 of the 53 seed records carry secondaries; roster rows have none.

| ID | Discipline | Scope | Typical references |
|---|---|---|---|
| `tailoring` | Tailoring & Sartorial | Bespoke, MTM and RTW suits/jackets; canvassing and cut | Savile Row, Neapolitan, Florentine, Japanese soft tailoring |
| `shirting` | Shirting & Haberdashery | Shirtmakers, neckwear, finishing pieces | Jermyn Street, Parisian chemisiers |
| `trad` | Ivy, Prep & Trad | Natural-shoulder American tradition | Ivy League clothiers, Japanese Ivy revival |
| `heritage` | Heritage Workwear | Purpose-built work and outdoor goods | Duck canvas, chore coats, Mackinaw |
| `denim` | Denim & Repro | Selvedge denim and vintage reproduction | Okayama/Kojima, flight-jacket repro, loopwheel |
| `country` | Country & Sporting | Field, shooting and countryside clothing | Waxed cotton, tweed, wellingtons |
| `technical` | Technical & Outdoor | Performance outerwear through techwear | Gore-Tex shells, modular systems |
| `designer` | Designer & Avant-Garde | Author-led houses, runway influence | Japanese avant-garde, Antwerp, Paris |
| `contemporary` | Contemporary & Minimal | Design-led, wearable wardrobes | Scandinavian and Parisian minimalism |
| `streetwear` | Streetwear | Skate, hip-hop and youth culture; drop economies | Ura-Harajuku, NYC skate |
| `essentials` | Essentials & Basics | Tees, sweats, underwear; fabric and fit | Loopwheel jersey, Supima, mass basics |
| `knitwear` | Knitwear | Specialist knitters and fibre houses | Scottish Borders, fully-fashioned fine gauge |

The index covers **clothing only** (v1.2): footwear, bags, hats, eyewear, watches, ties, belts and other accessories are out of scope. Socks count as clothing.

### 1.2 Market tiers

Tiers are indexed to the brand's **core shirt-equivalent garment at full retail (USD)**, which makes a tailoring house comparable to a T-shirt maker. The `priceUSD.reference` field records the actual item the price range describes.

| Tier | Symbol | Shirt-equivalent band | Character |
|---|---|---|---|
| `atelier` | $$$$$ | $600+ | Bespoke, made-to-order, rarest fibres |
| `luxury` | $$$$ | $350–600 | Established luxury and top-flight RTW |
| `premium` | $$$ | $150–350 | The enthusiast heartland |
| `accessible` | $$ | $60–150 | Mid-market; value and consistency matter most |
| `mainstream` | $ | under $60 | High-street and mass-market |

---

## 2. The scoring algorithm

### 2.1 Dimensions and weights

| # | Dimension | Weight | Assesses |
|---|---|---|---|
| MA | Material Integrity | **20%** | Fibre, cloth, leather, hardware; mill and tannery provenance |
| CR | Construction & Craft | **20%** | Canvassing, welting, seam engineering, hand-finishing, factory provenance |
| DE | Design Originality | **15%** | Point of view, silhouette authorship, influence |
| LO | Longevity | **15%** | Durability, repairability (resoling, re-waxing, recrafting), stylistic half-life |
| VA | Value Integrity | **10%** | Quality per dollar, **relative to tier peers** |
| RE | Heritage & Reputation | **10%** | Track record and standing with informed buyers and the trade |
| CO | Consistency | **5%** | QC variance across lines, factories, seasons |
| TR | Transparency & Responsibility | **5%** | Supply-chain disclosure, labour/environment, repair and take-back |

**Why this distribution.** The weights fall into four bands: 40% on the physical object, 30% on how it lives with you, 20% on market context and 10% on institutional behaviour.

- **Materials and construction (40%)** carry the most weight because the garment as an object is what enthusiasts pay for. Materials set the ceiling, and construction decides whether the garment reaches it. Neither can rescue the other, so they share the top weight.
- **Design (15%)** is weighted high enough that designer houses compete on their real strength, and low enough that novelty can't outrank substance.
- **Longevity (15%)** stands in for cost-per-wear, the enthusiast's true price. It rewards repair programmes and pieces that stay in style.
- **Value (10%)** is scored *within the tier*. Luxury isn't penalised for being expensive, and a budget brand isn't rewarded just for being cheap. At 10% it can't turn a quality index into a price index. In v1.0 the roster scored Value largely as absolute cheapness (it fell as tier rose, r = −0.65), so from v1.1 the published Value is **re-centred within each tier**: editorial value − the tier's mean + the catalogue mean. The editorial figure is kept as `valueEditorial`, and the tier means are published in the dataset envelope (`valueWithinTier`). Value now has no correlation with tier. The composite still rises with tier (r = 0.81), because materials and construction genuinely do.
- **Reputation (10%)** is a useful prior, capped so legacy names can't coast on history while quality slides.
- **Consistency (5%)** is partly captured by craft and reputation already, so it carries a light weight.
- **Transparency (5%)** has a low weight because so little is independently verifiable today, not because it matters little. It is the first candidate to rise in v2 as disclosure improves.

### 2.2 Composite

```
A     = Σ wᵢ·sᵢ                       weighted arithmetic mean
G     = Π sᵢ^wᵢ                       weighted geometric mean (sᵢ floored at 1)
B     = 0.75·A + 0.25·G               balanced score
Index = 60 + c·(B − 60)   if B > 60   confidence tempers a high score, c ∈ [0.5, 1]
Index = B                 if B ≤ 60   …but never lifts a weak one
Range = Index ± round(20·(1 − c))     evidence range: c 0.7 → ±6, 0.9 → ±2
```

- **The geometric term.** It was meant to penalise weak links, so that one spectacular dimension can't carry a brand with a poor one. Because the dimensions are so strongly correlated in the data, it moves composites by about 0.1 point on average: it is kept, but it is not a safeguard.
- **Confidence (v1.1).** Every record carries an evidence confidence `c`. A thinly evidenced high score is pulled toward the prior of **60** ("competent, unremarkable"), so a newcomer needs real evidence to outrank an established maker. In v1.0 the same formula also *lifted* weak brands toward 60 (KiK from 40.3 to 46.2), which made unknown quantities look like safe mid-table brands and eased their buy-at thresholds. From v1.1 a score at or below 60 is not shrunk. What the evidence can't settle is shown instead as the **evidence range**, on the site and in the extension's tooltip. Today 58% of brands sit at the default 0.70 (±6 points); §5 sets out how confidence should follow recorded evidence.
- **No build evidence, no inferred build (v1.2).** In v1.0–1.1 the price tier explained 71% of the build scores of the least-documented brands: their build was largely inferred from price. From v1.2, a brand with no recorded build evidence gets the neutral **60** on material, construction, longevity and consistency, the same "competent, unremarkable" prior, whatever its price, and its evidence range widens to at least **±12**. This applies to brands at confidence 0.70 or below, to brands moved from footwear or accessories, to clothing brands best known for shoes or bags, and to brands researched without finding build facts (`noEvidence` in `scripts/build-evidence.json`). The roster's own build scores are kept as `buildEditorial`. Today 1,722 brands are neutral, 129 are evidence-based and 1,164 keep editorial build scores. Among the editorial ones, price tier still explains about 60% of build: they are next in the review queue.
- **Quick evidence pass.** Beyond the pilot, brands are assessed in a quicker pass, one search each, working down the review queue (the first 40 on 29 November 2026; 143 brands so far). Each of the four build dimensions moves off the neutral 60 only on a fact about it: fibre and cloth for material; where it is made or a construction detail for construction; durability reports or tests for longevity; quality-control reports for consistency. A dimension with no fact stays at 60, so a brand known only from retailer spec sheets ("100% cotton, made in Italy") lands a little above neutral, not at a score its price might suggest. A brand whose search finds nothing beyond fibre content goes to `noEvidence`. Entries carry `"pass": "quick"`.
- **Worked example (Anderson & Sheppard):** with Value re-centred within its tier, B ≈ 90.8 and c = 0.95, so Index = 60 + 0.95 × 30.8 ≈ **89.3**, evidence range 88–90.

### 2.3 Ranking

- Ranks are computed in the browser every time data loads, using **competition ranking** (1-2-2-4) on the composite rounded to a **whole point** (v1.1). Dimension scores move in 2-point steps, so tenths ranked differences the data can't support; whole points give honest ties (shown as "=12"). Scores are displayed as whole numbers for the same reason.
- **Provisional brands** (placeholder scores at the minimum confidence) are shown but **not ranked**, and don't count towards "of N" totals.
- Ties break on Construction, then Material, then name.
- Each brand also gets a **discipline rank** (within its primary discipline) and a **catalogue percentile**.
- Any dimension can be used as a sort key in the UI. The global rank badge always reflects the composite.

**Colour bands.** In the UI the composite is shown as a tile shaded on a diverging navy ↔ oxblood scale with Solid as the neutral step: 80+ Exceptional, 75+ Excellent, 70+ Strong, 65+ Solid (neutral), 60+ Fair, 55+ Weak, under 55 Poor. The catalogue median (62.8) sits in Fair. Every band carries its name as well as its colour, and text on every step clears WCAG AA contrast. Colours live in `src/index.css` (`--color-score-1…7`); the bands live in `SCORE_BANDS` in `src/App.tsx`.

### 2.4 Buy-at threshold

Each brand gets a **buy-at** figure: the discount off RRP at which it becomes an instant buy. It is a discount rather than a price because one brand's tee and jacket share no price, but each carries an RRP. Off-price stores such as TK Maxx print the RRP on the ticket next to their own price.

```
buy-at = 60 − 0.9·(Index − 60) − 0.4·(Value − 60)     rounded to the whole percent, held within 10–70%
```

- **Quality lowers the bar.** Each index point above the prior takes 0.9 points off the discount needed.
- **Poor value raises it.** Value Integrity counts again here because it measures how fair the RRP is. A brand that is overpriced at full retail needs a deeper cut.
- **Typical results (v1.1):** Patagonia 34%, Schott NYC 35%, Barbour 37%, Uniqlo 44%, Levi's 45%, Fred Perry 47%, Moncler 50%, Gucci and Versace 51%, Tommy Hilfiger 53%, H&M 64%, Philipp Plein 70%. The middle 80% of brands runs from 46% to 66%, and no single value holds more than about 6% of brands. In v1.0, rounding to 5% steps put 71% of brands on 55% or 60%.
- **Not yet calibrated against the market.** The constants are judgement, not fitted to observed discounts. The extension now counts the discounts it sees on each retail site by tier (§2.5), which is the data a future calibration needs.
- It is derived in the browser like the composite, so it follows any change to scores or weights. Constants live in `BUY_AT` in `src/App.tsx`.

### 2.5 Deal scores in the extension

The extension shows a second number beside the brand score where a listing's price can be judged. Each site is scored only on its own terms, never with another site's prices.

| Where | Name | How it is worked out |
|---|---|---|
| New retail: SSENSE, Farfetch, Yoox | **Discount score** | Brand score + ½ × (discount − buy-at) ÷ 0.9, at most +15, from the listing's own RRP. Full price (0% off) gets no discount score: the badge says "Full price". Farfetch pre-owned pieces get none. |
| Vinted | **Price score** | Brand score + a price adjustment (17 × ln(typical ÷ total), at most ±15, scaled by how much history there is) + condition, against typical prices on the same Vinted country site only. |
| Resale without history: Grailed, eBay | None | A struck-through price there is the seller's earlier asking price, not an RRP. |

**Clothing only (v1.2).** Shoe and accessory listings get no badge and no deal score, and stay out of scans and the Vinted price history. A listing counts as footwear or an accessory when its title names one and no garment ("boot-cut jeans" and "tie-dye tee" are clothing; the brand's own name is ignored, so "Polo Ralph Lauren boots" are boots), or when its title names nothing and the page it is on does (a trainers category, a search for bags). Common trainer models ("Air Max", "Samba", "550") count as footwear. Italian, French, German and Spanish item words are covered.

- **Its own scale.** A deal score is an outlined tile, green when the price lifts it above the brand score, red when it drops it below, grey within a point. It is never shown in the brand-score band colours, so it can't be read as a brand rating.
- **Unusually cheap (Vinted).** A listing more than 40% below typical for a brand widely counterfeited on resale (`scripts/brand-notes.mjs`), or more than 70% below for any brand, is marked "⚠ Check" and its price adds nothing: a price that low is also how fakes look.
- **Discount context (retail).** The extension counts every RRP discount it sees, by site and tier, in the browser. Once 30 are known, the tooltip says how deep a discount is against them ("deeper than 72% of the 340 premium discounts seen on Yoox").

---

## 3. Data schema

The canonical definitions are the TypeScript interfaces in `src/App.tsx` (§2) and the JSON Schema in [`docs/brand.schema.json`](docs/brand.schema.json).

```ts
interface Brand {
  id: string;                       // slug, unique; used for #brand/<id> deep links
  name: string;
  founded: number | null;
  origin: { country: string; countryCode: string; city?: string }; // ISO 3166-1 alpha-2
  category: CategoryId;             // primary discipline
  subcategories?: CategoryId[];
  tier: TierId;
  priceUSD?: { from: number; to: number; reference?: string };
  production?: string[];            // ISO-2 manufacturing countries
  ownership?: { type: 'independent' | 'family' | 'group' | 'public' | 'private-equity'; parent?: string };
  scores: Record<DimensionId, number>;  // 0–100 each
  confidence: number;               // 0.5–1.0
  signatures: { name: string; note?: string }[];
  editorial: { summary: string; strengths: string[]; caveats: string[] };
  tags?: string[];
  website?: string;
  stockists?: RetailerId[];         // editorial "often stocked at" flags, e.g. ['tkmaxx']
  status?: 'active' | 'hiatus' | 'defunct';
  provenance: 'curated' | 'ingested';  // no synthetic records, ever
  updatedAt?: string;               // ISO date the scores were last assessed (scripts/reviews.json), not the build date
  evidence?: { basis: 'sourced' | 'editorial'; reviewedAt: string | null; sources: { url: string; title?: string }[]; assessor?: string };
  notes?: { licensed?: true; era?: { until: number; note: string }; counterfeitRisk?: true }; // scripts/brand-notes.mjs
  valueEditorial?: number;          // Value as first scored, before re-centring within tier (§2.1)
  composite?: number; range?: [number, number]; rank?: number | null; // derived; rank is null for provisional brands
}
```

**Scaling notes (currently 3,987 records)**

- Records are flat and fixed-shape, at about 0.7 KB each: the 3,987-record dataset is about 2.6 MB raw and about 280 KB gzipped.
- Only raw sub-scores are authoritative. Composites and ranks are derived, so a weight change never needs a data migration.
- The search index is built once per load from name, signatures, tags, city, country, discipline, tier and parent group.
- `provenance` separates editorial records from ingested ones. The generator and the app both reject any record marked `generated`.

---

## 4. Honest limits

- Curated scores are **editorial assessments**, and as of v1.1 **none has recorded sources yet** (§5). They are not audits or lab tests. Each record says so (`evidence.basis`), and the site and extension show it.
- **One score per brand.** It can't capture a brand's sub-lines, licensees, made-for-outlet ranges or changes over the decades. Major sub-lines with their own make are separate entries (HUGO, Lauren Ralph Lauren, Fear of God Essentials, Emporio Armani, EA7 and so on). Licensed names and documented changes in make are noted in `scripts/brand-notes.mjs` and shown in the tooltip, without changing the score.
- **Four dimensions are often one judgement.** For 537 brands with editorial build scores, material, construction, longevity and consistency are within 2 points of each other: they have not been assessed separately. The site and extension say so, and the extension shows them as one build-quality bar; re-scoring them separately is part of §5.
- Brands drift: ownership changes, factories move and quality slides. Every record carries `updatedAt`, the date its scores were last assessed (from v1.1; before, it was the build date).
- **Buy-at is a threshold, not a forecast.** It says when to stop deliberating, not what a brand will be discounted to.
- **Where to look.** `stockists` flags (curated in `scripts/stockists.mjs`) record retailers a brand regularly turns up at, such as TK Maxx UK. They are editorial notes, not stock checks. The app turns each flag into a live retailer search, and offers open-market searches (Google Shopping, eBay UK, Vinted) for every brand.
- Every record is a real brand. Where a founding year or city is not confidently known it is left `null` rather than guessed, and lesser-documented brands carry lower confidence so their composites shrink toward the prior.

---

## 5. Evidence and review

The ratings' weakest point is evidence (the v1.1 audit's first finding). This is the process for strengthening it, brand by brand.

- **Review records** live in `scripts/reviews.json`, one per brand: `reviewedAt`, `sources` (`{ url, title?, accessed? }`) and optionally `assessor`. `node scripts/reviews-sync.mjs` (run by `npm run data:generate`) adds a record for any new brand, dated from the commit that first added it, and never changes an existing one. A brand with at least one source is **sourced**; until then it is an **editorial** assessment.
- **What counts as a source:** the maker's own disclosures (factory, materials, repair service), independent construction teardowns or reviews, trade press, and documented ownership or production changes. Forum consensus can support reputation, not construction.
- **Confidence should follow evidence:** 0.70 for an editorial assessment; 0.80 with two independent sources covering materials and construction; 0.90 and above only with a teardown or the maker's verified disclosure. Raise it when sources are recorded, never before.
- **Assess the build dimensions separately.** Material asks what the garment is made of, construction how it is put together, longevity how long it lasts and whether it can be repaired, consistency how much quality varies between lines and seasons. Each needs its own evidence; if only one judgement is possible, score it once and leave the brand flagged.
- **Review order:** `npm run data:queue` writes `docs/review-queue.csv`: every unsourced brand, ordered by how often the extension meets it (marketplace aliases, counterfeit or licensing notes, mid-market tiers), with the reason it is queued.
- **Prices for tiers:** tiers are defined by a shirt-equivalent price band (§1.2), but only the 53 seed brands record one (`priceUSD`). Record the price that justifies a brand's tier as part of its review.

- **Build evidence** lives in `scripts/build-evidence.json`: per brand, the four build scores judged on facts about the clothing (fibre and cloth, where and how it is made, repairability, independent tests), never on price, with the sources in `scripts/reviews.json`. A brand listed there replaces its editorial build scores. Its `noEvidence` list records brands researched without finding build facts, which stay neutral whatever their confidence.
- **Price is evidence of tier and Value only.** A price recorded for a brand sets its tier (§1.2) and informs Value Integrity. It is never a reason to raise or lower material, construction, longevity or consistency.
