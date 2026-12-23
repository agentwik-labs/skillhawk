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

// The pairs below have the shape of lines from public skills that were wrongly reported as contradictions (none of the
// 24 reports in 375 skills was real, 2026-12-22). A contradiction needs the same action on the same thing.
const contradictions = (a, b) => rules(reviewDir(repoWithSkill(`# Rules\n\n- ${a}\n- ${b}\n`)), 'contradiction').length;
test('contradiction: sharing words, a heading, a description or a list title is not one', () => {
  for (const [a, b] of [
    ["Don't commit build output (`dist/`) or `.env` files.", 'For every commit:'],
    ['Every task has acceptance criteria', 'You cannot describe the acceptance criteria in 3 bullet points'],
    ['**Unlabeled**: never triaged.', 'Every triaged issue carries exactly one role.'],
    ['Never write these:', 'Always write standalone captions.'],
    ['Email only', 'Privacy note: "We\'ll never share your email"'],
    ['**Never the only feedback.**', 'Name it in one word: **feedback** or **delight** (rare tier only).'],
    ['Do not add the workflow to a connected repository.', 'Connecting a repository so every push deploys'],
    ['Never push secrets.', 'Always push the branch before you open a PR.'],
    ['Do not run the tests against production.', 'Always run the tests before a commit.'],
    ['Never use `var`.', 'Always use `const` for values that do not change.'],
  ]) assert.equal(contradictions(a, b), 0, `${a} | ${b}`);
  const wrapped = repoWithSkill('# Rules\n\nRead the code first. Never ask what the\ncode already answers.\n\nAsk a question only when the answer would change the plan.\n');
  assert.deepEqual(rules(reviewDir(wrapped), 'contradiction'), [], 'a sentence that goes on to the next line');
});

test('contradiction: real clashes are still caught, whichever comes first', () => {
  for (const [a, b] of [
    ['Never squash.', 'Squash every PR into one commit.'], ['Do not use `var` in new code.', 'Always use `var` in new code.'],
    ['Never commit generated files.', 'Always commit generated files so CI can diff them.'], ["Don't delete the branch after merging.", 'Always delete the branch after merging.'],
    ['Avoid mocking the database.', 'Always mock the database in unit tests.'], ['Never force-push a shared branch.', 'Always force-push a shared branch after a rebase.'],
  ]) { assert.equal(contradictions(a, b), 1, `${a} | ${b}`); assert.equal(contradictions(b, a), 1, `${b} | ${a}`); }
});

test('todo: a placeholder is reported at its line; a rule about TODO comments or an example in a code block is not', () => {
  const todo = (body) => rules(reviewDir(repoWithSkill(`# X\n\n${body}\n`)), 'todo');
  for (const body of ['1. TODO', '- TODO a rule, and why', 'TODO one paragraph', '| billing | TODO: the traps |', 'Handles releases. TODO fill in', 'Owner: [TODO]']) assert.equal(todo(body).length, 1, body);
  for (const body of ['- [ ] No TODO comments that should be resolved before launch', 'A `TODO` where the code should be is unfinished work.', '```js\n// TODO: example of a bad comment\n```', 'TODO comments need an owner and a date.']) assert.deepEqual(todo(body), [], body);
  assert.equal(todo('Ready.\n\n- TODO the last step')[0].line, 10);
});

test('vague-instruction: a phrase quoted as something people say is not the skill hedging', () => {
  const vague = (l) => rules(reviewDir(repoWithSkill(`# X\n\n${l}\n`)), 'vague-instruction').length;
  assert.equal(vague('| "AI code is probably fine" | It needs more review, not less. |'), 0);
  assert.equal(vague('- Listen for “I should probably add tests”.'), 0);
  assert.equal(vague('- Probably add tests.'), 1);
});
