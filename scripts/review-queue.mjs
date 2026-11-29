#!/usr/bin/env node
/**
 * review-queue.mjs — the order in which to source and re-score brands (audit F1, F2, F3, F12).
 *
 *   node scripts/review-queue.mjs [--limit 1000] [--out docs/review-queue.csv]
 *
 * Reads public/brands.json and lists every brand whose scores have no recorded sources, most useful first:
 * brands the extension meets most on marketplaces (marketplace aliases, counterfeit or licensing notes,
 * mainstream to premium tiers), then thin evidence, then build dimensions not yet assessed separately.
 * Each row says why it is queued. When a brand is reviewed, record its sources, assessor and date in
 * scripts/reviews.json and regenerate: it leaves the queue.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { ALIASES } from './aliases.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : dflt;
};
const limit = Number(opt('--limit', 1000));
const out = opt('--out', 'docs/review-queue.csv');

const { brands } = JSON.parse(readFileSync('public/brands.json', 'utf8'));
const aliased = new Set(Object.keys(ALIASES));
// share of resale and outlet listings, roughly: mid-market tiers dominate Vinted, eBay and Yoox
const TIER_WEIGHT = { accessible: 3, premium: 3, mainstream: 2.5, luxury: 2, atelier: 0.5 };
const BUILD = ['material', 'construction', 'longevity', 'consistency'];

const rows = brands
  .filter((b) => b.evidence?.basis !== 'sourced' && b.confidence > 0.5)
  .map((b) => {
    const why = [];
    let score = TIER_WEIGHT[b.tier] ?? 1;
    if (aliased.has(b.name)) (score += 3), why.push('marketplace alias');
    if (b.notes?.counterfeitRisk) (score += 3), why.push('counterfeit risk');
    if (b.notes?.licensed) (score += 2), why.push('licensed name');
    if (b.notes?.era) (score += 1), why.push('era note');
    if (b.stockists?.length) (score += 1), why.push('off-price stockist');
    if (b.notes?.movedFrom) (score += 4), why.push(`moved from ${b.notes.movedFrom}: clothing build not yet assessed`);
    if (b.notes?.clothingReview) (score += 3), why.push('best known for shoes or accessories: clothing build not yet assessed');
    if (b.buildBasis === 'neutral') (score += 1), why.push('build shown at the neutral score (no evidence)');
    else if (b.buildBasis === 'editorial') why.push('build is editorial: check it is not inferred from price');
    if (b.confidence <= 0.72) (score += 1), why.push(`confidence ${b.confidence}`);
    if (Math.max(...BUILD.map((d) => b.scores[d])) - Math.min(...BUILD.map((d) => b.scores[d])) <= 2) (score += 0.5), why.push('build dimensions undifferentiated');
    if (!b.priceUSD) why.push('no price recorded for its tier');
    return { b, score, why };
  })
  .sort((x, y) => y.score - x.score || x.b.rank - y.b.rank)
  .slice(0, limit);

const cell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const csv = [
  ['priority', 'brand', 'tier', 'category', 'composite', 'confidence', 'last_assessed', 'why'].join(','),
  ...rows.map(({ b, why }, i) => [i + 1, b.name, b.tier, b.category, b.composite, b.confidence, b.updatedAt ?? '', why.join('; ')].map(cell).join(',')),
].join('\n');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, csv + '\n');
const unsourced = brands.filter((b) => b.evidence?.basis !== 'sourced' && b.confidence > 0.5).length;
console.log(`✔ ${out}: top ${rows.length} of ${unsourced} unsourced brands · first: ${rows.slice(0, 8).map(({ b }) => b.name).join(', ')}`);
