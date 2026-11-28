#!/usr/bin/env node
// Compares the blind estimates (estimates.json) and the current dataset with the researched scores (research.json).
//   node docs/research-pilot/compare.mjs
import { readFileSync } from 'node:fs';

const here = (f) => new URL(f, import.meta.url);
const est = new Map(JSON.parse(readFileSync(here('./estimates.json'), 'utf8')).brands.map((b) => [b.name, b]));
const res = JSON.parse(readFileSync(here('./research.json'), 'utf8')).brands;
const data = new Map(JSON.parse(readFileSync(here('../../public/brands.json'), 'utf8')).brands.map((b) => [b.name, b]));
const DIMS = ['material', 'construction', 'longevity', 'consistency'];
// price pairs only count when the estimate and the research priced the same kind of item
const DIFFERENT_ITEM = new Set(['Jet Set', 'Represent', 'Vaude', 'Indochino', 'Mnml']);
const TIERS = ['mainstream', 'accessible', 'premium', 'luxury', 'atelier'];
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);
const r1 = (x) => Math.round(x * 10) / 10;
const spread = (o) => Math.max(...DIMS.map((d) => o[d])) - Math.min(...DIMS.map((d) => o[d]));

const rows = [];
for (const r of res) {
  const e = est.get(r.name);
  const d = data.get(r.name);
  const scored = r.material != null;
  const diffE = scored ? DIMS.map((k) => e[k] - r[k]) : null;
  const diffD = scored ? DIMS.map((k) => d.scores[k] - r[k]) : null;
  const samePriceItem = !DIFFERENT_ITEM.has(r.name);
  rows.push({
    name: r.name,
    evidence: r.evidence,
    scored,
    est: DIMS.map((k) => e[k]).join('/'),
    researched: scored ? DIMS.map((k) => r[k]).join('/') : '—',
    current: DIMS.map((k) => d.scores[k]).join('/'),
    maeEst: scored ? mean(diffE.map(Math.abs)) : null,
    biasEst: scored ? mean(diffE) : null,
    maeData: scored ? mean(diffD.map(Math.abs)) : null,
    spreadEst: spread(e),
    spreadRes: scored ? spread(r) : null,
    priceEst: e.priceUSD,
    priceRes: r.priceUSD,
    priceRatio: samePriceItem ? e.priceUSD / r.priceUSD : null,
    tierEst: e.tier,
    tierRes: r.tier,
    tierData: d.tier,
  });
}

console.log('brand'.padEnd(20), 'evid'.padEnd(8), 'estimate'.padEnd(13), 'researched'.padEnd(13), 'current'.padEnd(13), 'MAE est', 'MAE data', ' price est/res', ' tiers est·res·data');
for (const x of rows)
  console.log(
    x.name.padEnd(20),
    x.evidence.padEnd(8),
    x.est.padEnd(13),
    x.researched.padEnd(13),
    x.current.padEnd(13),
    String(x.maeEst == null ? '—' : r1(x.maeEst)).padStart(7),
    String(x.maeData == null ? '—' : r1(x.maeData)).padStart(8),
    `  ${x.priceEst}/${x.priceRes}${x.priceRatio == null ? ' (diff item)' : ''}`.padEnd(22),
    `${x.tierEst}·${x.tierRes}·${x.tierData}`,
  );

const scored = rows.filter((x) => x.scored);
const by = (ev) => scored.filter((x) => ev.includes(x.evidence));
console.log('\nBuild scores (4 dimensions, points):');
console.log(`  researchable: ${scored.length} of ${rows.length} brands (no build evidence found for ${rows.filter((x) => !x.scored).map((x) => x.name).join(', ')})`);
console.log(`  estimate vs research: mean abs diff ${r1(mean(scored.map((x) => x.maeEst)))} · mean signed ${r1(mean(scored.map((x) => x.biasEst)))} (positive = estimate higher)`);
for (const [label, ev] of [['good/partial evidence', ['good', 'partial']], ['weak evidence', ['weak']]])
  console.log(`    ${label} (${by(ev).length}): mean abs diff ${r1(mean(by(ev).map((x) => x.maeEst)))}`);
const allDiffs = scored.flatMap((x) => x.est.split('/').map((v, i) => Math.abs(Number(v) - Number(x.researched.split('/')[i]))));
console.log(`  per-dimension differences: ${allDiffs.filter((v) => v <= 2).length}/${allDiffs.length} within 2 points, ${allDiffs.filter((v) => v <= 4).length} within 4, ${allDiffs.filter((v) => v >= 8).length} off by 8 or more`);
console.log(`  current data vs research: mean abs diff ${r1(mean(scored.map((x) => x.maeData)))}`);
console.log(`  spread across the 4 dims: estimate ${r1(mean(scored.map((x) => x.spreadEst)))} · research ${r1(mean(scored.map((x) => x.spreadRes)))} · current data ${r1(mean(scored.map((x) => spread(data.get(x.name).scores))))}`);
const big = scored.filter((x) => x.maeEst >= 4).map((x) => `${x.name} ${r1(x.maeEst)}`);
console.log(`  estimates off by 4+ points on average: ${big.join(', ') || 'none'}`);

const priced = rows.filter((x) => x.priceRatio != null);
const within = (f) => priced.filter((x) => x.priceRatio >= 1 / f && x.priceRatio <= f).length;
console.log('\nReference prices (same kind of item only):');
console.log(`  ${priced.length} comparable · within ±25%: ${within(1.25)} · within ±50%: ${within(1.5)} · off by 2x or more: ${priced.filter((x) => x.priceRatio >= 2 || x.priceRatio <= 0.5).map((x) => `${x.name} ${x.priceEst} vs ${x.priceRes}`).join(', ') || 'none'}`);
const tierEq = (a, b) => a === b;
const adj = (a, b) => Math.abs(TIERS.indexOf(a) - TIERS.indexOf(b)) <= 1;
console.log('\nTiers (from the price evidence):');
console.log(`  estimate = research: ${rows.filter((x) => tierEq(x.tierEst, x.tierRes)).length}/${rows.length} (within one step: ${rows.filter((x) => adj(x.tierEst, x.tierRes)).length})`);
console.log(`  current data = research: ${rows.filter((x) => tierEq(x.tierData, x.tierRes)).length}/${rows.length} (within one step: ${rows.filter((x) => adj(x.tierData, x.tierRes)).length})`);
console.log(`  data tier disagrees with research: ${rows.filter((x) => !tierEq(x.tierData, x.tierRes)).map((x) => `${x.name} (${x.tierData} → ${x.tierRes})`).join(', ')}`);
