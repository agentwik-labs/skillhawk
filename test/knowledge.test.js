import { test } from 'node:test';
import assert from 'node:assert/strict';
import { riskReport, soleOwned, repoDecisions } from '../src/knowledge.js';

// A fake `git log --numstat` stream, so the test needs no real repo.
function fakeGit(commits) {
  // commits: [{ name, email, time, files: { path: lines } }]
  const lines = [];
  for (const c of commits) {
    lines.push(`\x1e${c.name}\x1f${c.email || ''}\x1f${c.time}`);
    for (const [f, n] of Object.entries(c.files)) lines.push(`${n}\t0\t${f}`);
  }
  const out = lines.join('\n');
  return (args) => { if (args[0] === 'log' && args.includes('--numstat')) return out; if (args[0] === 'log') return commits.map((c) => c.msg || '').filter(Boolean).join('\n'); return ''; };
}

const WORLD = [
  { name: 'Priya', email: 'p@x', time: '2026-01-01', files: { 'billing/a.js': 10, 'billing/b.js': 5 } },
  { name: 'Priya', email: 'p@x', time: '2026-02-01', files: { 'billing/a.js': 3 } },
  { name: 'Dana', email: 'd@x', time: '2026-03-01', files: { 'infra/net.tf': 8 } },
  { name: 'Sam', email: 's@x', time: '2026-04-01', files: { 'web/cart.jsx': 4 } },
  { name: 'Priya', email: 'p@x', time: '2026-05-01', files: { 'web/checkout.jsx': 6 } },
];

test('a directory only one person touched is flagged as single-owner', () => {
  const r = riskReport('.', { run: fakeGit(WORLD) });
  const billing = r.areas.find((a) => a.area === 'billing');
  assert.equal(billing.owner, 'Priya');
  assert.equal(billing.soleFiles, 2);
});

test('a directory with two owners is NOT flagged (no false alarm)', () => {
  const r = riskReport('.', { run: fakeGit(WORLD) });
  assert.equal(r.areas.find((a) => a.area === 'web'), undefined, 'web has Sam + Priya, so it is not single-owner');
});

test('bus factor and author count come from the history', () => {
  const r = riskReport('.', { run: fakeGit(WORLD) });
  assert.equal(r.authors, 3);
  assert.ok(r.busFactor >= 1);
});

test('member filter returns only that person\'s sole-owned areas (for the leaver report)', () => {
  const dana = soleOwned('.', 'Dana', { run: fakeGit(WORLD) });
  assert.deepEqual(dana.map((a) => a.area), ['infra']);
  const priya = soleOwned('.', 'Priya', { run: fakeGit(WORLD) });
  assert.ok(priya.some((a) => a.area === 'billing'));
  assert.ok(!priya.some((a) => a.area === 'infra'));
});

test('lock files and build output do not count as knowledge', () => {
  const r = riskReport('.', { run: fakeGit([{ name: 'Bot', email: 'b@x', time: '2026-01-01', files: { 'package-lock.json': 9000, 'dist/bundle.js': 500, 'src/real.js': 3 } }]) });
  assert.equal(r.totalFiles, 1);
  assert.equal(r.areas[0].area, 'src');
});

test('decisions are read from commit subjects and ADR docs, redacted', () => {
  const run = fakeGit([{ name: 'P', time: '2026-01-01', files: { 'a.js': 1 }, msg: 'decided to move billing to a queue worker' }, { name: 'P', time: '2026-01-02', files: { 'b.js': 1 }, msg: 'fix typo' }]);
  const d = repoDecisions('.', { run });
  assert.ok(d.some((x) => /queue worker/.test(x)));
  assert.ok(!d.some((x) => /typo/.test(x)));
});
