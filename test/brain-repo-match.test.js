// brain finds a repo's sessions by the repo's identity (git remote URL, else the repo root's name), so a clone or
// worktree at another path, under another folder name, still finds the sessions recorded in the original.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { build } from '../src/brain.js';
import { repoKey, repoOf } from '../src/studio/capture.js';

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null' };
const git = (cwd, ...a) => execFileSync('git', a, { cwd, env, stdio: 'pipe' }).toString().trim();
function repo(parent, name, remote) {
  const d = path.join(parent, name); fs.mkdirSync(d, { recursive: true });
  git(d, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(d, 'a.txt'), 'a'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'a');
  if (remote) git(d, 'remote', 'add', 'origin', remote);
  return d;
}
// sessions recorded in `cwd`, with the same correction in two sessions (enough for a lesson)
function sessions(logs, cwd) {
  const dir = path.join(logs, cwd.replace(/[/\\]/g, '-')); fs.mkdirSync(dir, { recursive: true });
  for (const [n, d] of [['s1', 0], ['s2', 2]]) {
    const base = Date.parse('2026-10-01T10:00:00Z') + d * 864e5; let i = 0;
    const at = () => new Date(base + (i++) * 60e3).toISOString();
    const recs = [];
    for (let k = 0; k < 6; k++) { recs.push({ type: 'user', timestamp: at(), cwd, message: { content: `please do task ${k} in the billing module` } }); recs.push({ type: 'assistant', timestamp: at(), message: { content: [{ type: 'text', text: 'done' }] } }); }
    recs.push({ type: 'user', timestamp: at(), cwd, message: { content: n === 's1' ? 'no, I said use pnpm not npm for installs' : 'I told you, use pnpm instead of npm' } });
    recs.push({ type: 'assistant', timestamp: at(), message: { content: [{ type: 'text', text: 'ok' }] } });
    fs.writeFileSync(path.join(dir, `${n}.jsonl`), recs.map((r) => JSON.stringify(r)).join('\n'));
  }
}
const run = (logs, checkout) => build({ logs, project: repoOf(checkout), repo: checkout, now: Date.parse('2026-10-20T00:00:00Z') });

test('repoKey: the same remote written as ssh or https gives one key', () => {
  const a = repo(tmp('sh-rk-'), 'one', 'git@github.com:Acme/Orbit-App.git');
  const b = repo(tmp('sh-rk-'), 'two', 'https://github.com/acme/orbit-app');
  assert.equal(repoKey(a), 'github.com/acme/orbit-app');
  assert.equal(repoKey(a), repoKey(b));
});

test('brain: a clone in a differently named folder finds the sessions recorded in the original', async () => {
  process.env.SKILLHAWK_HOME = tmp('sh-rkhome-');
  const logs = tmp('sh-rklogs-');
  const original = repo(tmp('sh-rkorig-'), 'Orbit-App', 'git@github.com:acme/orbit-app.git');
  sessions(logs, original);
  const sandbox = repo(tmp('sh-rksbx-'), 'orbit-sandbox', 'https://github.com/acme/orbit-app.git');
  const p = (await run(logs, sandbox)).projects[0];
  assert.equal(p.project, 'orbit-sandbox', 'the display name stays this checkout');
  assert.ok(p.prompts > 0 && p.corrections === 2, JSON.stringify({ prompts: p.prompts, corrections: p.corrections }));
  assert.ok(p.lessons.some((l) => /pnpm/.test(l.text)));
});

test('brain: a worktree of the clone finds them too; an unrelated repo does not', async () => {
  process.env.SKILLHAWK_HOME = tmp('sh-rkhome-');
  const logs = tmp('sh-rklogs-');
  const original = repo(tmp('sh-rkorig-'), 'Orbit-App', 'git@github.com:acme/orbit-app.git');
  sessions(logs, original);
  const wt = path.join(tmp('sh-rkwt-'), 'feature-x');
  git(original, 'worktree', 'add', '-q', '-b', 'feature-x', wt);
  assert.equal((await run(logs, wt)).projects[0].corrections, 2);
  const other = repo(tmp('sh-rkother-'), 'other-app', 'git@github.com:acme/other-app.git');
  assert.equal((await run(logs, other)).projects[0].corrections, 0);
});

test('brain: without a remote, the repo root folder name is the fallback', async () => {
  process.env.SKILLHAWK_HOME = tmp('sh-rkhome-');
  const logs = tmp('sh-rklogs-');
  const original = repo(tmp('sh-rkorig-'), 'ledger', null);
  sessions(logs, path.join(original));
  const copy = repo(tmp('sh-rkcopy-'), 'ledger', null);
  assert.equal((await run(logs, copy)).projects[0].corrections, 2);
});
