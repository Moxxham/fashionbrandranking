#!/usr/bin/env node
/**
 * reviews-sync.mjs — keep scripts/reviews.json in step with the roster (audit F1, F13).
 *
 *   node scripts/reviews-sync.mjs
 *
 * reviews.json holds each brand's review record: { reviewedAt, sources: [{ url, title?, accessed? }], assessor? }.
 * `reviewedAt` is the date the brand's scores were last assessed, and it becomes the record's `updatedAt`
 * (the generator no longer stamps every record with the build date). A brand is "sourced" once its
 * `sources` list is non-empty; until then it is an editorial assessment and sits in the review queue.
 *
 * This script only ever ADDS records: for a brand not in the file yet it takes the date of the commit that
 * first added the brand to the roster (or the seed's own updatedAt), or today if it isn't committed yet.
 * It never changes an existing record, so dates and sources entered by hand are kept.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { ROSTER } from './roster.mjs';

const OUT = 'scripts/reviews.json';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const NAME_RE = /^\s*\[\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\s*,/gm;
const namesIn = (src) => [...src.matchAll(NAME_RE)].map((m) => (m[1] ?? m[2]).replace(/\\(.)/g, '$1'));

const reviews = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
const today = new Date().toISOString().slice(0, 10);

// seed brands carry their own updatedAt in the @seed block
const app = readFileSync('src/App.tsx', 'utf8');
const seed = JSON.parse(app.match(/\/\* @seed:begin \*\/([\s\S]*?)\/\* @seed:end \*\//)[1]);

const wanted = new Set([...ROSTER.map((r) => r[0]), ...seed.map((b) => b.name)]);
const missing = [...wanted].filter((n) => !reviews[n]);
let added = 0;
if (missing.length) {
  // first commit in which each name appears in a roster file
  const firstSeen = new Map();
  const commits = git('log', '--reverse', '--format=%H %ad', '--date=short', '--', 'scripts/roster.mjs', 'scripts/roster-more')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(' '));
  for (const [hash, date] of commits) {
    const files = git('ls-tree', '-r', '--name-only', hash, '--', 'scripts/roster.mjs', 'scripts/roster-more').trim().split('\n').filter(Boolean);
    for (const f of files) for (const n of namesIn(git('show', `${hash}:${f}`))) if (!firstSeen.has(n)) firstSeen.set(n, date);
  }
  const seedDate = new Map(seed.map((b) => [b.name, b.updatedAt]));
  for (const n of missing) {
    reviews[n] = { reviewedAt: seedDate.get(n) ?? firstSeen.get(n) ?? today, sources: [] };
    added++;
  }
}
// stable, readable order
const sorted = Object.fromEntries(Object.entries(reviews).sort(([a], [b]) => a.localeCompare(b, 'en')));
writeFileSync(OUT, JSON.stringify(sorted, null, 1) + '\n');
const sourced = Object.values(sorted).filter((r) => r.sources?.length).length;
const orphans = Object.keys(sorted).filter((n) => !wanted.has(n));
console.log(`✔ ${OUT}: ${Object.keys(sorted).length} records (+${added} new) · ${sourced} sourced${orphans.length ? ` · ${orphans.length} for brands no longer in the roster: ${orphans.slice(0, 5).join(', ')}` : ''}`);
