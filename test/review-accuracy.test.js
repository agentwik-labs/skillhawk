// review (skills) inside a real repo: links resolve against the repo root, examples in inline code are not links, and
// contradiction / duplicate-rule need the same subject. Synthetic fixtures modelled on an audit of a private repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { reviewDir } from '../src/review.js';

const W = (root, f, s = '') => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), s); };
const FM = (name) => `---\nname: ${name}\ndescription: Runs the CI sweep for this repo. Use when CI is red or before a release.\n---\n\n`;
const rules = (r, rule) => r.findings.filter((f) => f.rule === rule);

function repoWithSkill(body) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-rev-'));
  fs.mkdirSync(path.join(root, '.git'));
  W(root, 'scripts/test-all.sh', '#!/bin/sh\n');
  W(root, 'scripts/after-merge.sh', '#!/bin/sh\n');
  W(root, 'docs/Design Notes/decisions.md', '# Decisions\n');
  W(root, '.agents/skills/ci-sweep/SKILL.md', FM('ci-sweep') + body);
  return path.join(root, '.agents/skills/ci-sweep');
}

test('broken-link: repo-root scripts/ and ../docs links that exist are not broken; a missing one is', () => {
  const dir = repoWithSkill([
    '# CI sweep',
    '',
    '1. Run `bash scripts/test-all.sh` first.',
    '2. After merging, scripts/after-merge.sh refreshes the cache.',
    '3. Record the decision in [the log](../../../docs/Design%20Notes/decisions.md).',
    '4. Then run scripts/missing-step.sh.',
    '',
    '```sh',
    'bash scripts/test-all.sh',
    '```',
  ].join('\n'));
  const r = reviewDir(dir);
  const broken = rules(r, 'broken-link');
  assert.equal(broken.length, 1, JSON.stringify(broken));
  assert.match(broken[0].message, /scripts\/missing-step\.sh/);
});

test('broken-link: an example link written inside inline code is prose, not a link', () => {
  const dir = repoWithSkill('# Notes\n\nName each note after its topic, e.g. `[Topic](topic.md)`, and link it from the index.\n\n```md\n[x](y.md)\n```\n');
  assert.deepEqual(rules(reviewDir(dir), 'broken-link'), []);
});

test('contradiction: lines that only share words (a timing note, a URL, a UI step) are not contradictions', () => {
  const dir = repoWithSkill([
    '# Lint pass',
    '',
    '- A full lint pass takes about 5 minutes and only needs NODE_OPTIONS=--max-old-space-size=8192 on every run.',
    '- Never cache lint results between runs; every run must start clean.',
    '',
    '## Where to look',
    '',
    '- https://github.com/acme/app/security/code-scanning?tool=lint',
    '- On the dashboard, open the "Warnings" tab; do not filter by scope.',
    '- This shields the API from duplicate requests across users and browser tabs.',
    '- Then a colon and a space, then a lowercase summary; never capitalise it.',
  ].join('\n'));
  const r = reviewDir(dir);
  assert.deepEqual(rules(r, 'contradiction').filter((f) => f.severity !== 'info'), [], JSON.stringify(rules(r, 'contradiction')));
});

test('contradiction: opposing rules about the same subject are still found', () => {
  const dir = repoWithSkill('# Rules\n\n- Always run the database migrations before deploying.\n- Never run the database migrations before deploying.\n');
  const c = rules(reviewDir(dir), 'contradiction');
  assert.equal(c.length, 1);
  assert.equal(c[0].severity, 'high');
});

test('duplicate-rule: related lines that say different things are not duplicates; a repeated rule is', () => {
  const dir = repoWithSkill([
    '# Triage',
    '',
    '- The review hands every finding to triage in full and never waits for the owner.',
    '- The full triage waits for the review.',
    '',
    'To check the latest run on main:',
    '',
    '```sh',
    'gh run list --branch main --limit 1',
    '```',
    '',
    'To check the latest run on main, use the command above every few minutes.',
  ].join('\n'));
  assert.deepEqual(rules(reviewDir(dir), 'duplicate-rule'), []);
  const dup = repoWithSkill('# Commits\n\n- Write commit messages in the imperative mood with a short subject line.\n- Always write commit messages in the imperative mood with a short subject line.\n');
  assert.equal(rules(reviewDir(dup), 'duplicate-rule').length, 1);
});
