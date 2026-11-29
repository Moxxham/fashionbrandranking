#!/usr/bin/env node
/**
 * check-constants.mjs — fail when the scoring constants disagree between their copies (audit F14).
 *
 *   node scripts/check-constants.mjs
 *
 * The methodology's numbers live in four places: the dataset builder (the authority), the site, and the
 * extension's content script and results page. This reads each copy from source and compares them:
 * weights, BLEND, PRIOR, MIN_CONFIDENCE, RANGE_SPAN and BUY_AT; and the RRP deal-score constants, whose rate
 * must equal BUY_AT.quality. Run by `npm run data:generate` and `npm run extension:build`.
 */
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const gen = read('scripts/generate-brands.mjs');
const app = read('src/App.tsx');
const content = read('extension/src/content.js');
const results = read('extension/src/results.js');

const num = (src, name, file) => {
  const m = src.match(new RegExp(`const ${name}\\s*=\\s*(-?[\\d.]+)`));
  if (!m) throw new Error(`${file}: no "const ${name} = <number>"`);
  return Number(m[1]);
};
const obj = (src, name, file) => {
  const m = src.match(new RegExp(`const ${name}\\s*=\\s*(\\{[^}]*\\})`));
  if (!m) throw new Error(`${file}: no "const ${name} = { … }"`);
  return Object.fromEntries([...m[1].matchAll(/(\w+):\s*(-?[\d.]+)/g)].map(([, k, v]) => [k, Number(v)]));
};
// the site keeps each dimension's weight beside its definition: { id: 'material', … weight: 0.2, … }
const appWeights = Object.fromEntries([...app.matchAll(/id:\s*'(\w+)',[\s\S]*?weight:\s*([\d.]+)/g)].map(([, k, v]) => [k, Number(v)]));

const problems = [];
const same = (label, a, b) => {
  const ja = JSON.stringify(a, Object.keys(a ?? {}).sort());
  const jb = JSON.stringify(b, Object.keys(b ?? {}).sort());
  if (typeof a === 'object' ? ja !== jb : a !== b) problems.push(`${label}: ${typeof a === 'object' ? ja : a} vs ${typeof b === 'object' ? jb : b}`);
};

const W = obj(gen, 'WEIGHTS', 'generate-brands.mjs');
same('weights (generator vs site)', W, Object.fromEntries(Object.keys(W).map((k) => [k, appWeights[k]])));
for (const name of ['BLEND', 'PRIOR', 'MIN_CONFIDENCE', 'RANGE_SPAN', 'NEUTRAL_BUILD', 'NEUTRAL_RANGE']) same(`${name} (generator vs site)`, num(gen, name, 'generate-brands.mjs'), num(app, name, 'App.tsx'));
const buyAt = obj(gen, 'BUY_AT', 'generate-brands.mjs');
same('BUY_AT (generator vs site)', buyAt, obj(app, 'BUY_AT', 'App.tsx'));
for (const name of ['DEAL_RATE', 'DEAL_WEIGHT', 'DEAL_MAX_GAIN']) same(`${name} (content.js vs results.js)`, num(content, name, 'content.js'), num(results, name, 'results.js'));
same('DEAL_RATE vs BUY_AT.quality', num(content, 'DEAL_RATE', 'content.js'), buyAt.quality);

if (problems.length) {
  console.error(`✖ scoring constants disagree:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`✔ scoring constants agree across the generator, the site and the extension (weights, BLEND, PRIOR, MIN_CONFIDENCE, RANGE_SPAN, NEUTRAL_BUILD, NEUTRAL_RANGE, BUY_AT, deal score)`);
