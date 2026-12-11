#!/usr/bin/env node
/**
 * generate-brands.mjs — Menswear Index dataset builder
 * ------------------------------------------------------------------
 * Zero-dependency Node (>=18) CLI that assembles, validates, scores and ranks
 * the catalogue, then writes a `brands.json` that conforms to
 * docs/brand.schema.json and is consumed by src/App.tsx at runtime.
 *
 * Every record is a real brand. There is no synthetic/placeholder generation;
 * records marked provenance:"generated" are rejected outright.
 *
 * Sources, in precedence order (roster rows never overwrite seed ids;
 * --input deliberately overrides by id):
 *   1. Curated seed   — parsed from the @seed block embedded in src/App.tsx
 *                       (single source of truth; no duplication)
 *   2. Curated roster — compact editorial rows in scripts/roster.mjs
 *   3. Ingested input — optional --input file(s): JSON array, dataset
 *                       envelope, or NDJSON of raw records. Overrides by id.
 *
 * Stockist flags (where to buy) come from scripts/stockists.mjs and are
 * attached after all sources merge, so an ingested override keeps them.
 * Websites come from scripts/websites.mjs (by brand name), and logos are
 * any file in public/logos/ named <brand-id>.svg|png|jpg|webp.
 *
 * Records are validated and scored in batches of --batch.
 *
 * Usage
 *   node scripts/generate-brands.mjs [options]
 *
 *   --out <path>       output path (default public/brands.json)
 *   --batch <n>        validation/scoring batch size (default 100)
 *   --input <path>     raw records to ingest; repeatable
 *   --app <path>       App.tsx to read the embedded seed from (default src/App.tsx)
 *   --format json|ndjson   (default json)
 *   --pretty           pretty-print JSON
 *   --strict           exit non-zero if any record is invalid or duplicated
 *   --date <iso>       pin generatedAt / updatedAt (reproducible builds)
 *   --help
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { ROSTER } from './roster.mjs';
import { RETAILER_IDS, STOCKISTS } from './stockists.mjs';
import { WEBSITES } from './websites.mjs';
import { ALIASES } from './aliases.mjs';
import { LICENSED, ERA, COUNTERFEIT } from './brand-notes.mjs';
import { MOVED, REVIEW_ON_CLOTHING } from './scope.mjs';
import { NOT_BRANDS } from './not-brands.mjs';
const ON_CLOTHING = new Set(REVIEW_ON_CLOTHING);

/* ================================================================== */
/* Methodology — keep in sync with §1/§3 of src/App.tsx.               */
/* The app reads `weights` from the envelope, so this file is the      */
/* authority for any dataset it produces. scripts/check-constants.mjs  */
/* fails the build if the copies in the app and extension disagree.    */
/* ================================================================== */

const SCHEMA_VERSION = '1.2';
const METHODOLOGY_VERSION = '1.2';
const DIMENSIONS = ['material', 'construction', 'design', 'longevity', 'value', 'reputation', 'consistency', 'transparency'];
const WEIGHTS = { material: 0.2, construction: 0.2, design: 0.15, longevity: 0.15, value: 0.1, reputation: 0.1, consistency: 0.05, transparency: 0.05 };
const BLEND = 0.75;
const PRIOR = 60;
const MIN_CONFIDENCE = 0.5;
/** Evidence range: ± RANGE_SPAN × (1 − confidence) points around the composite (0.7 → ±6, 0.9 → ±2). */
const RANGE_SPAN = 20;
/** Buy-at threshold (discount off RRP) — keep in sync with BUY_AT in src/App.tsx. Whole-percent steps (v1.1). */
const BUY_AT = { base: 60, quality: 0.9, value: 0.4, min: 10, max: 70, step: 1 };
const buyAtOf = (b) =>
  Math.min(BUY_AT.max, Math.max(BUY_AT.min, Math.round((BUY_AT.base - BUY_AT.quality * (b.composite - PRIOR) - BUY_AT.value * (b.scores.value - PRIOR)) / BUY_AT.step) * BUY_AT.step));
const isProvisional = (b) => b.confidence <= MIN_CONFIDENCE;
/** A name folded the way the extension compares names (extension/src/market.js fold). */
const foldName = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’`.]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
/** The four build dimensions, scored within 2 points of each other: not yet assessed separately (audit F2). */
const BUILD = ['material', 'construction', 'longevity', 'consistency'];
const undifferentiated = (s) => Math.max(...BUILD.map((d) => s[d])) - Math.min(...BUILD.map((d) => s[d])) <= 2;
const REVIEWS = existsSync(resolve('scripts/reviews.json')) ? JSON.parse(readFileSync(resolve('scripts/reviews.json'), 'utf8')) : {};
/** Build scores assessed from recorded evidence (scripts/build-evidence.json): they replace the editorial ones. */
const BUILD_FILE = existsSync(resolve('scripts/build-evidence.json')) ? JSON.parse(readFileSync(resolve('scripts/build-evidence.json'), 'utf8')) : {};
const BUILD_EVIDENCE = BUILD_FILE.brands ?? {};
/** Brands researched without finding facts about how their clothing is made: neutral build whatever their confidence. */
const NO_BUILD_EVIDENCE = BUILD_FILE.noEvidence ?? {};
/**
 * v1.2: build quality is never inferred from price. Where there is no build evidence (the least-documented brands,
 * confidence 0.70 or below, and brands moved from footwear or accessories, whose build was scored on those), the
 * four build dimensions are published at the neutral NEUTRAL_BUILD, the methodology's "competent, unremarkable"
 * prior, with an evidence range of at least ±NEUTRAL_RANGE.
 */
const NEUTRAL_BUILD = 60;
const NEUTRAL_RANGE = 12;
const NEUTRAL_MAX_CONFIDENCE = 0.7;

const CATEGORIES = ['tailoring', 'shirting', 'trad', 'heritage', 'denim', 'country', 'technical', 'designer', 'contemporary', 'streetwear', 'essentials', 'knitwear']; // clothing only (v1.2): footwear and accessories are out of scope
const TIERS = ['atelier', 'luxury', 'premium', 'accessible', 'mainstream'];
const OWNERSHIP = ['independent', 'family', 'group', 'public', 'private-equity'];

const COUNTRIES = {
  GB: 'United Kingdom', IT: 'Italy', JP: 'Japan', US: 'United States', FR: 'France', DE: 'Germany', SE: 'Sweden',
  DK: 'Denmark', NO: 'Norway', NL: 'Netherlands', ES: 'Spain', PT: 'Portugal', CA: 'Canada', AU: 'Australia',
  KR: 'South Korea', BE: 'Belgium', CH: 'Switzerland', IE: 'Ireland', HK: 'Hong Kong', HU: 'Hungary', RO: 'Romania',
  GG: 'Guernsey', AT: 'Austria', FI: 'Finland', IN: 'India', NZ: 'New Zealand', TR: 'Turkey', IS: 'Iceland', BR: 'Brazil', SK: 'Slovakia', ID: 'Indonesia', TW: 'Taiwan', CN: 'China',
  PL: 'Poland', CZ: 'Czechia', MX: 'Mexico', AR: 'Argentina', CO: 'Colombia', PE: 'Peru', IL: 'Israel', ZA: 'South Africa', NG: 'Nigeria', SG: 'Singapore',
  GR: 'Greece', LV: 'Latvia', LT: 'Lithuania', EE: 'Estonia', UA: 'Ukraine', TH: 'Thailand', PH: 'Philippines', VN: 'Vietnam', MA: 'Morocco', KE: 'Kenya', GH: 'Ghana', CL: 'Chile', UY: 'Uruguay',
  LK: 'Sri Lanka', PK: 'Pakistan', MY: 'Malaysia', AE: 'United Arab Emirates', JM: 'Jamaica', BG: 'Bulgaria', RS: 'Serbia', SI: 'Slovenia', HR: 'Croatia', LU: 'Luxembourg', MC: 'Monaco', ZW: 'Zimbabwe', EG: 'Egypt', TN: 'Tunisia', SN: 'Senegal', RU: 'Russia', GE: 'Georgia', LB: 'Lebanon', QA: 'Qatar', SA: 'Saudi Arabia', BD: 'Bangladesh',
  ZZ: 'Origin unknown', // ISO user-assigned code: brands whose origin isn't confidently known
};

/* ================================================================== */
/* CLI                                                                 */
/* ================================================================== */

function parseArgs(argv) {
  const o = { out: 'public/brands.json', batch: 100, input: [], app: 'src/App.tsx', format: 'json', pretty: false, strict: false, date: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) die(`Missing value for ${a}`);
      return v;
    };
    switch (a) {
      case '--out': o.out = next(); break;
      case '--batch': o.batch = Math.max(1, int(next(), a)); break;
      case '--input': o.input.push(next()); break;
      case '--app': o.app = next(); break;
      case '--format': o.format = next(); if (!['json', 'ndjson'].includes(o.format)) die('--format must be json or ndjson'); break;
      case '--pretty': o.pretty = true; break;
      case '--strict': o.strict = true; break;
      case '--date': o.date = next(); if (Number.isNaN(Date.parse(o.date))) die('--date must be an ISO date'); break;
      case '-h': case '--help': printHelp(); process.exit(0);
      default: die(`Unknown argument: ${a} (try --help)`);
    }
  }
  return o;
}
function int(v, flag) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) die(`${flag} expects a non-negative integer`);
  return n;
}
function die(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}
function printHelp() {
  const src = readFileSync(new URL(import.meta.url), 'utf8');
  const doc = src.slice(src.indexOf('/**') + 3, src.indexOf('*/')).replace(/^ \* ?/gm, '');
  console.log(doc.trim());
}
const log = (...a) => console.error(...a);

/* ================================================================== */
/* Scoring                                                             */
/* ================================================================== */

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const round1 = (n) => Math.round(n * 10) / 10;

/**
 * Composite (v1.1). Shrinkage only tempers scores ABOVE the prior: a thinly evidenced brand needs evidence
 * to rank high, but a weak brand is never lifted toward 60 for lack of evidence (audit F5). What evidence
 * is missing is shown as a range instead (`range`).
 */
function scoreBrand(b) {
  let a = 0;
  let lg = 0;
  for (const d of DIMENSIONS) {
    const s = clamp(b.scores[d], 1, 100);
    a += WEIGHTS[d] * s;
    lg += WEIGHTS[d] * Math.log(s);
  }
  const balanced = BLEND * a + (1 - BLEND) * Math.exp(lg);
  const c = clamp(b.confidence, MIN_CONFIDENCE, 1);
  return round1(balanced <= PRIOR ? balanced : PRIOR + c * (balanced - PRIOR));
}

/** Half-width of the evidence range, in index points. */
const rangeHalf = (b) => {
  const h = Math.round(RANGE_SPAN * (1 - clamp(b.confidence, MIN_CONFIDENCE, 1)));
  return b.buildBasis === 'neutral' ? Math.max(h, NEUTRAL_RANGE) : h;
};

/**
 * Where each brand's build scores come from (v1.2): 'evidence' (scripts/build-evidence.json, judged on facts about
 * the clothing, never price), 'neutral' (no build evidence: published at NEUTRAL_BUILD) or 'editorial'. The build
 * scores the roster gave are kept as buildEditorial whenever they are replaced.
 */
function applyBuildBasis(brands) {
  const counts = { evidence: 0, neutral: 0, editorial: 0 };
  for (const b of brands) {
    const before = Object.fromEntries(BUILD.map((d) => [d, b.scores[d]]));
    const ev = BUILD_EVIDENCE[b.name];
    if (ev) {
      b.buildEditorial = before;
      b.scores = { ...b.scores, ...Object.fromEntries(BUILD.map((d) => [d, ev[d]])) };
      b.buildBasis = 'evidence';
      if (!b.priceUSD && ev.priceUSD > 0) b.priceUSD = { from: ev.priceUSD, to: ev.priceUSD, reference: ev.priceItem };
    } else if (MOVED[b.name]?.neutralBuild || ON_CLOTHING.has(b.name) || NO_BUILD_EVIDENCE[b.name] || (!isProvisional(b) && b.confidence <= NEUTRAL_MAX_CONFIDENCE)) {
      b.buildEditorial = before;
      b.scores = { ...b.scores, ...Object.fromEntries(BUILD.map((d) => [d, NEUTRAL_BUILD])) };
      b.buildBasis = 'neutral';
    } else b.buildBasis = 'editorial';
    if (MOVED[b.name]) b.notes = { ...(b.notes ?? {}), movedFrom: MOVED[b.name].from };
    if (ON_CLOTHING.has(b.name)) b.notes = { ...(b.notes ?? {}), clothingReview: true };
    counts[b.buildBasis]++;
  }
  return counts;
}

/**
 * Value Integrity is defined relative to tier peers (METHODOLOGY §2.1). The roster scored it largely as
 * absolute cheapness (correlation with tier −0.65, audit F3), so the published Value is re-centred within each
 * tier: editorial value − the tier's mean + the catalogue mean. The editorial figure is kept as `valueEditorial`.
 */
function valueWithinTier(brands) {
  const real = brands.filter((b) => !isProvisional(b));
  const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const overall = mean(real.map((b) => b.scores.value));
  const byTier = Object.fromEntries(TIERS.map((t) => [t, real.filter((b) => b.tier === t).map((b) => b.scores.value)]).filter(([, xs]) => xs.length).map(([t, xs]) => [t, mean(xs)]));
  for (const b of brands) {
    const raw = b.valueEditorial ?? b.scores.value;
    const shift = (byTier[b.tier] ?? overall) - overall;
    b.valueEditorial = raw;
    b.scores = { ...b.scores, value: clamp(Math.round(raw - shift), 0, 100) };
  }
  return { overall: round1(overall), tierMeans: Object.fromEntries(Object.entries(byTier).map(([t, m]) => [t, round1(m)])) };
}

/**
 * Ranks (v1.1): competition ranking on the composite rounded to a whole point, since scores move in 2-point
 * steps and one decimal implied precision the data doesn't have (audit F4). Provisional brands carry
 * placeholder scores, so they are not ranked (rank null) and don't count towards the total (audit F9).
 */
function rankAll(brands) {
  for (const b of brands) {
    b.composite = scoreBrand(b);
    const h = rangeHalf(b);
    b.range = [round1(Math.max(0, b.composite - h)), round1(Math.min(100, b.composite + h))];
  }
  brands.sort(
    (x, y) =>
      isProvisional(x) - isProvisional(y) ||
      y.composite - x.composite ||
      y.scores.construction - x.scores.construction ||
      y.scores.material - x.scores.material ||
      x.name.localeCompare(y.name),
  );
  let lastScore = NaN;
  let lastRank = 0;
  let i = 0;
  for (const b of brands) {
    if (isProvisional(b)) {
      b.rank = null;
      continue;
    }
    const whole = Math.round(b.composite);
    b.rank = whole === lastScore ? lastRank : i + 1;
    lastScore = whole;
    lastRank = b.rank;
    i++;
  }
  return brands;
}

/* ================================================================== */
/* Validation (mirrors docs/brand.schema.json)                         */
/* ================================================================== */

function validateBrand(b) {
  const e = [];
  const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
  if (!b || typeof b !== 'object') return ['record is not an object'];
  if (!isStr(b.id) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(b.id)) e.push('id must be a lowercase slug');
  if (!isStr(b.name)) e.push('name is required');
  if (b.founded !== null && !(Number.isInteger(b.founded) && b.founded >= 1500 && b.founded <= 2100)) e.push('founded must be an integer year or null');
  if (!b.origin || !isStr(b.origin.country) || !/^[A-Z]{2}$/.test(b.origin.countryCode ?? '')) e.push('origin.country and ISO-2 origin.countryCode required');
  if (!CATEGORIES.includes(b.category)) e.push(`category must be one of ${CATEGORIES.join(', ')}`);
  if (b.subcategories && (!Array.isArray(b.subcategories) || b.subcategories.some((c) => !CATEGORIES.includes(c)))) e.push('subcategories contains unknown category');
  if (!TIERS.includes(b.tier)) e.push(`tier must be one of ${TIERS.join(', ')}`);
  if (!b.scores || typeof b.scores !== 'object') e.push('scores object required');
  else for (const d of DIMENSIONS) if (!(typeof b.scores[d] === 'number' && b.scores[d] >= 0 && b.scores[d] <= 100)) e.push(`scores.${d} must be 0–100`);
  if (!(typeof b.confidence === 'number' && b.confidence >= MIN_CONFIDENCE && b.confidence <= 1)) e.push(`confidence must be ${MIN_CONFIDENCE}–1`);
  if (!Array.isArray(b.signatures) || b.signatures.some((s) => !s || !isStr(s.name))) e.push('signatures must be [{ name }]');
  if (!b.editorial || typeof b.editorial.summary !== 'string' || !Array.isArray(b.editorial.strengths) || !Array.isArray(b.editorial.caveats)) e.push('editorial { summary, strengths[], caveats[] } required');
  if (b.ownership && !OWNERSHIP.includes(b.ownership.type)) e.push('ownership.type invalid');
  if (b.priceUSD && !(b.priceUSD.from > 0 && b.priceUSD.to >= b.priceUSD.from)) e.push('priceUSD.from/to invalid');
  if (b.logo !== undefined && !(typeof b.logo === 'string' && /^\/logos\/[a-z0-9-]+\.(svg|png|webp|jpe?g)$/.test(b.logo))) e.push('logo must be /logos/<id>.<ext>');
  if (b.stockists !== undefined && (!Array.isArray(b.stockists) || b.stockists.some((r) => !RETAILER_IDS.includes(r)))) e.push(`stockists must be retailer ids from ${RETAILER_IDS.join(', ')}`);
  if (b.provenance === 'generated') e.push('synthetic/placeholder records are not allowed — real brands only');
  else if (!['curated', 'ingested'].includes(b.provenance)) e.push('provenance invalid');
  return e;
}

/* ================================================================== */
/* Source 1 — curated seed embedded in App.tsx                         */
/* ================================================================== */

function loadSeed(appPath) {
  if (!existsSync(appPath)) {
    log(`⚠ ${appPath} not found — skipping embedded seed`);
    return [];
  }
  const src = readFileSync(appPath, 'utf8');
  const m = src.match(/\/\* @seed:begin \*\/([\s\S]*?)\/\* @seed:end \*\//);
  if (!m) die(`No /* @seed:begin */ … /* @seed:end */ block found in ${appPath}`);
  try {
    return JSON.parse(m[1]);
  } catch (err) {
    die(`Seed block in ${appPath} is not valid JSON: ${err.message}`);
  }
}

/* ================================================================== */
/* Source 2 — curated roster (rows live in ./roster.mjs)               */
/* ================================================================== */

const STRENGTH = {
  material: 'Exceptional raw materials and sourcing',
  construction: 'Construction and finishing above tier norms',
  design: 'Distinctive, influential design language',
  longevity: 'Built to last — and to be repaired',
  value: 'Strong quality-per-dollar within its tier',
  reputation: 'Long, well-regarded track record',
  consistency: 'Reliable quality control across lines',
  transparency: 'Above-average supply-chain disclosure',
};
const CAVEAT = {
  material: 'Materials trail the price point',
  construction: 'Construction trails tier peers',
  design: 'Design is conservative or derivative',
  longevity: 'Pieces tend to wear out or date quickly',
  value: 'Pricing outruns the product',
  reputation: 'Limited track record or recognition',
  consistency: 'Quality varies between lines or seasons',
  transparency: 'Little disclosure about where and how things are made',
};

function editorialFromScores(scores) {
  const ranked = DIMENSIONS.map((d) => [d, scores[d]]).sort((a, b) => b[1] - a[1]);
  const strengths = ranked.slice(0, 2).filter(([, v]) => v >= 75).map(([d]) => STRENGTH[d]);
  const [weakDim] = ranked[ranked.length - 1];
  return { strengths: strengths.length ? strengths : [STRENGTH[ranked[0][0]]], caveats: [CAVEAT[weakDim]] };
}

const slugify = (s) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' ')
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

function expandRoster(row, today) {
  const [name, cc, city, founded, category, tier, s, sigs, summary, confidence = 0.8] = row;
  const scores = Object.fromEntries(DIMENSIONS.map((d, i) => [d, s[i]]));
  // provisional rows (minimum confidence) carry placeholder scores, so no strengths/caveats are derived from them
  const { strengths, caveats } = confidence <= MIN_CONFIDENCE ? { strengths: [], caveats: [] } : editorialFromScores(scores);
  return {
    id: slugify(name),
    name,
    founded: founded ?? null,
    origin: { country: COUNTRIES[cc] ?? cc, countryCode: cc, ...(city ? { city } : {}) },
    category,
    tier,
    scores,
    confidence,
    signatures: sigs.split('|').map((x) => ({ name: x.trim() })).filter((x) => x.name),
    editorial: { summary, strengths, caveats },
    tags: [category],
    status: 'active',
    provenance: 'curated',
    updatedAt: today,
  };
}

/* ================================================================== */
/* Source 3 — ingestion                                                */
/* ================================================================== */

function loadInput(path) {
  const raw = readFileSync(path, 'utf8').trim();
  if (!raw) return [];
  if (raw.startsWith('[') || raw.startsWith('{"schemaVersion') || (raw.startsWith('{') && raw.includes('"brands"'))) {
    const json = JSON.parse(raw);
    return Array.isArray(json) ? json : json.brands ?? [];
  }
  return raw
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l, i) => {
      try {
        return JSON.parse(l);
      } catch (err) {
        return { __parseError: `line ${i + 1}: ${err.message}` };
      }
    });
}

/** Light coercion so loosely-typed inputs (CSV→JSON exports) can pass validation. */
function coerceIngested(r, today) {
  if (!r || typeof r !== 'object' || r.__parseError) return r;
  const out = { ...r };
  if (!out.id && out.name) out.id = slugify(out.name);
  if (out.founded === undefined || out.founded === '') out.founded = null;
  else if (typeof out.founded === 'string') out.founded = Number.parseInt(out.founded, 10);
  if (out.origin && out.origin.countryCode) out.origin = { ...out.origin, countryCode: String(out.origin.countryCode).toUpperCase(), country: out.origin.country ?? COUNTRIES[String(out.origin.countryCode).toUpperCase()] };
  if (out.scores) out.scores = Object.fromEntries(DIMENSIONS.map((d) => [d, Number(out.scores[d])]));
  out.confidence = out.confidence === undefined ? 0.7 : Number(out.confidence);
  if (Array.isArray(out.signatures)) out.signatures = out.signatures.map((s) => (typeof s === 'string' ? { name: s } : s));
  else out.signatures = [];
  if (!out.editorial && out.scores) {
    const { strengths, caveats } = editorialFromScores(out.scores);
    out.editorial = { summary: out.summary ?? '', strengths, caveats };
  }
  delete out.summary;
  delete out.composite;
  delete out.rank;
  out.provenance = 'ingested';
  out.updatedAt = out.updatedAt ?? today;
  return out;
}

/* ================================================================== */
/* Pipeline                                                            */
/* ================================================================== */

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const t0 = performance.now();
  const now = opts.date ? new Date(opts.date) : new Date();
  const today = now.toISOString().slice(0, 10);
  const byId = new Map();
  const counts = { curated: 0, ingested: 0, rejected: 0, duplicates: 0, unresolvedStockists: 0 };

  const add = (rec, label) => {
    const errs = validateBrand(rec);
    if (errs.length) {
      counts.rejected++;
      log(`  ✖ ${label}: ${errs.join('; ')}`);
      return false;
    }
    byId.set(rec.id, rec);
    return true;
  };

  /** Validate + register a list of curated records in batches, skipping ids already taken. */
  const addBatched = (records, source) => {
    const batches = Math.ceil(records.length / opts.batch);
    for (let b = 0; b < batches; b++) {
      const tb = performance.now();
      let ok = 0;
      for (const r of records.slice(b * opts.batch, (b + 1) * opts.batch)) {
        if (byId.has(r.id)) {
          counts.duplicates++;
          log(`  ⚠ ${source} "${r.name}" duplicates existing id "${r.id}" — kept the earlier record`);
          continue;
        }
        if (add(r, `${source} "${r.name ?? r.id}"`)) ok++;
      }
      counts.curated += ok;
      log(`• ${source} batch ${b + 1}/${batches}: +${ok} (${(performance.now() - tb).toFixed(1)} ms)`);
    }
  };

  // 1 + 2: curated
  const seed = loadSeed(resolve(opts.app)).map((r) => ({ ...r, provenance: 'curated' }));
  addBatched(seed, 'seed');
  addBatched(ROSTER.map((row) => expandRoster(row, today)), 'roster');
  log(`• curated: ${counts.curated} real brands (${seed.length} seed + ${counts.curated - seed.length} roster)`);

  // 3: ingestion (overrides by id)
  for (const path of opts.input) {
    const records = loadInput(resolve(path));
    let ok = 0;
    records.forEach((raw, i) => {
      if (raw?.__parseError) {
        counts.rejected++;
        log(`  ✖ ${path} ${raw.__parseError}`);
        return;
      }
      const r = coerceIngested(raw, today);
      const prev = byId.get(r?.id);
      if (add(r, `${path}#${i + 1} "${r?.name ?? '?'}"`)) {
        ok++;
        if (prev?.provenance === 'curated') counts.curated--;
        if (prev?.provenance !== 'ingested') counts.ingested++;
      }
    });
    log(`• ingested ${ok}/${records.length} from ${path}`);
  }
  // 4: stockist flags (merged into any stockists a record already carries)
  const stockistCounts = {};
  for (const [retailer, ids] of Object.entries(STOCKISTS)) {
    if (!RETAILER_IDS.includes(retailer)) die(`stockists.mjs lists unknown retailer "${retailer}"`);
    stockistCounts[retailer] = 0;
    for (const id of ids) {
      const rec = byId.get(id);
      if (!rec) {
        counts.unresolvedStockists++;
        log(`  ⚠ stockists.${retailer}: no brand with id "${id}"`);
        continue;
      }
      if (!rec.stockists?.includes(retailer)) byId.set(id, { ...rec, stockists: [...(rec.stockists ?? []), retailer] });
      stockistCounts[retailer]++;
    }
  }
  // 5: official websites (by brand name)
  const idByName = new Map([...byId.values()].map((r) => [r.name, r.id]));
  let websites = 0;
  for (const [name, domain] of Object.entries(WEBSITES)) {
    const id = idByName.get(name);
    if (!id) {
      counts.unresolvedWebsites = (counts.unresolvedWebsites ?? 0) + 1;
      log(`  ⚠ websites: no brand named "${name}"`);
      continue;
    }
    byId.set(id, { ...byId.get(id), website: `https://${domain}` });
    websites++;
  }

  // 6: logos — public/logos/<id>.<ext>; a hand-made SVG wins over a fetched bitmap
  const LOGO_DIR = resolve('public/logos');
  const LOGO_EXT = ['svg', 'png', 'webp', 'jpg', 'jpeg'];
  let logos = 0;
  if (existsSync(LOGO_DIR)) {
    const files = readdirSync(LOGO_DIR).filter((f) => LOGO_EXT.includes(f.split('.').pop().toLowerCase()));
    const byLogoId = new Map();
    for (const f of files.sort((a, b) => LOGO_EXT.indexOf(a.split('.').pop()) - LOGO_EXT.indexOf(b.split('.').pop()))) {
      const id = f.replace(/\.[a-z]+$/i, '');
      if (!byLogoId.has(id)) byLogoId.set(id, f);
    }
    for (const [id, f] of byLogoId) {
      if (!byId.has(id)) {
        log(`  ⚠ logos: "${f}" matches no brand id — rename it to <brand-id>.${f.split('.').pop()}`);
        continue;
      }
      byId.set(id, { ...byId.get(id), logo: `/logos/${f}` });
      logos++;
    }
  }

  // 7: review records — reviewedAt becomes updatedAt (not the build date); sources make a brand "sourced"
  let noReview = 0;
  for (const [id, rec] of byId) {
    const r = REVIEWS[rec.name];
    if (!r) {
      noReview++;
      if (rec.provenance === 'curated') log(`  ⚠ reviews: no record for "${rec.name}" — run node scripts/reviews-sync.mjs`);
    }
    const sources = Array.isArray(r?.sources) ? r.sources.filter((s) => s && typeof s.url === 'string' && /^https?:\/\//.test(s.url)) : [];
    byId.set(id, {
      ...rec,
      updatedAt: r?.reviewedAt ?? rec.updatedAt,
      evidence: { basis: sources.length ? 'sourced' : 'editorial', reviewedAt: r?.reviewedAt ?? null, sources, ...(r?.assessor ? { assessor: r.assessor } : {}) },
    });
  }
  // 8: brand notes — licensed names, era changes, counterfeit risk on resale
  const idByName2 = new Map([...byId.values()].map((r) => [r.name, r.id]));
  let unresolvedNotes = 0;
  const note = (name, patch) => {
    const id = idByName2.get(name);
    if (!id) {
      unresolvedNotes++;
      log(`  ⚠ brand-notes: no brand named "${name}"`);
      return;
    }
    const rec = byId.get(id);
    byId.set(id, { ...rec, notes: { ...(rec.notes ?? {}), ...patch } });
  };
  for (const n of LICENSED) note(n, { licensed: true });
  for (const [n, era] of Object.entries(ERA)) note(n, { era });
  for (const n of COUNTERFEIT) note(n, { counterfeitRisk: true });

  if (opts.strict && (counts.rejected || counts.duplicates || counts.unresolvedStockists || counts.unresolvedWebsites || unresolvedNotes || noReview))
    die(`${counts.rejected} rejected, ${counts.duplicates} duplicate record(s), ${counts.unresolvedStockists} unresolved stockist id(s), ${counts.unresolvedWebsites ?? 0} unresolved website name(s), ${unresolvedNotes} unresolved note name(s), ${noReview} brand(s) without a review record (--strict)`);

  // score + rank: Value re-centred within tier first, then composites, ranges and ranks
  const all = [...byId.values()];
  const valueStats = valueWithinTier(all);
  const buildCounts = applyBuildBasis(all);
  const brands = rankAll(all);
  const ranked = brands.filter((b) => b.rank != null).length;

  // write
  const envelope = {
    schemaVersion: SCHEMA_VERSION,
    methodologyVersion: METHODOLOGY_VERSION,
    generatedAt: now.toISOString(),
    generator: { name: 'generate-brands.mjs' },
    weights: WEIGHTS,
    // Value is published re-centred within tier; these are the editorial means it was re-centred on
    valueWithinTier: valueStats,
    counts: { total: brands.length, ranked, provisional: brands.length - ranked, curated: counts.curated, ingested: counts.ingested },
    // where build scores come from (v1.2): evidence, neutral (no build evidence, published at neutralBuild) or editorial
    buildBasis: { ...buildCounts, neutralBuild: NEUTRAL_BUILD, neutralRange: NEUTRAL_RANGE },
    count: brands.length,
    brands,
  };
  const outPath = resolve(opts.out);
  mkdirSync(dirname(outPath), { recursive: true });
  const body =
    opts.format === 'ndjson'
      ? brands.map((b) => JSON.stringify(b)).join('\n') + '\n'
      : JSON.stringify(envelope, null, opts.pretty ? 2 : undefined) + '\n';
  writeFileSync(outPath, body);

  // compact lookup for the browser extension, written beside the dataset
  if (opts.format === 'json') {
    const byName = new Map(brands.map((b) => [b.name, b]));
    const aliasOf = new Map();
    for (const [name, list] of Object.entries(ALIASES)) {
      const b = byName.get(name);
      if (!b) {
        counts.unresolvedAliases = (counts.unresolvedAliases ?? 0) + 1;
        log(`  ⚠ aliases: no brand named "${name}"`);
        continue;
      }
      aliasOf.set(b.id, list);
    }
    if (opts.strict && counts.unresolvedAliases) die(`${counts.unresolvedAliases} unresolved alias name(s) (--strict)`);
    const ext = {
      v: 1,
      generatedAt: envelope.generatedAt,
      methodologyVersion: METHODOLOGY_VERSION,
      dimensions: DIMENSIONS,
      ranked,
      // [id, name, aliases, composite, rank|null, tier, buyAt, scores[8], category, provisional, meta]
      // meta: { lo, hi } evidence range · src 1 when sourced · lic licensed name · era { until, note } ·
      //       cf counterfeit risk on resale · und build dimensions not assessed separately
      brands: brands.map((b) => {
        const meta = { lo: b.range[0], hi: b.range[1] };
        if (b.evidence?.basis === 'sourced') meta.src = 1;
        if (b.notes?.licensed) meta.lic = 1;
        if (b.notes?.era) meta.era = b.notes.era;
        if (b.notes?.counterfeitRisk) meta.cf = 1;
        if (b.buildBasis === 'neutral') meta.nb = 1;
        else if (b.buildBasis === 'evidence') meta.be = 1;
        else if (undifferentiated(b.scores)) meta.und = 1;
        if (b.notes?.movedFrom) meta.mv = b.notes.movedFrom;
        if (b.notes?.clothingReview) meta.cr = 1;
        return [b.id, b.name, aliasOf.get(b.id) ?? [], b.composite, b.rank, b.tier, buyAtOf(b), DIMENSIONS.map((d) => b.scores[d]), b.category, isProvisional(b) ? 1 : 0, meta];
      }),
      // folded names the extension doesn't collect for its unscored-brands list (scripts/not-brands.mjs)
      skip: [...new Set(Object.values(NOT_BRANDS).flat().map(foldName))].filter(Boolean).sort(),
    };
    const extPath = resolve(dirname(outPath), 'extension.json');
    writeFileSync(extPath, JSON.stringify(ext) + '\n');
    log(`  extension lookup → ${extPath.replace(/\\/g, '/').split('/').slice(-2).join('/')} (${(Buffer.byteLength(JSON.stringify(ext)) / 1024).toFixed(0)} KB)`);
  }

  // report
  const scoresSorted = brands.map((b) => b.composite).sort((a, b) => a - b);
  const pct = (p) => scoresSorted[Math.min(scoresSorted.length - 1, Math.floor(p * scoresSorted.length))];
  log('');
  log(`✔ wrote ${brands.length} brands → ${opts.out} (${(Buffer.byteLength(body) / 1024).toFixed(0)} KB, ${opts.format})`);
  log(`  curated ${counts.curated} · ingested ${counts.ingested} · rejected ${counts.rejected} · duplicates skipped ${counts.duplicates}`);
  const byCat = {};
  for (const b of brands) byCat[b.category] = (byCat[b.category] ?? 0) + 1;
  log(`  by discipline: ${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(' · ')}`);
  log(`  stockists: ${Object.entries(stockistCounts).map(([r, n]) => `${r} ${n}`).join(' · ')} · websites ${websites} · logos ${logos}`);
  log(`  composite p10 ${pct(0.1)} · median ${pct(0.5)} · p90 ${pct(0.9)} · max ${scoresSorted.at(-1)}`);
  log(`  top 5: ${brands.slice(0, 5).map((b) => `${b.rank}. ${b.name} (${b.composite})`).join(' · ')}`);
  const buys = brands.filter((b) => b.rank != null).map(buyAtOf);
  const modeShare = Math.max(...Object.values(buys.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {}))) / buys.length;
  log(`  ranked ${ranked} (provisional ${brands.length - ranked}) · buy-at ${Math.min(...buys)}–${Math.max(...buys)}%, most common value ${(modeShare * 100).toFixed(1)}% of brands`);
  log(`  value re-centred within tier: ${Object.entries(valueStats.tierMeans).map(([t, m]) => `${t} ${m}`).join(' · ')} (catalogue ${valueStats.overall})`);
  log(`  build basis: ${buildCounts.evidence} from evidence · ${buildCounts.neutral} neutral (no build evidence) · ${buildCounts.editorial} editorial`);
  log(`  evidence: ${brands.filter((b) => b.evidence?.basis === 'sourced').length} sourced · ${brands.filter((b) => undifferentiated(b.scores)).length} with undifferentiated build scores (F2)`);
  log(`  done in ${(performance.now() - t0).toFixed(0)} ms`);
}

main();
