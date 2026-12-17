process.env.SKILLYARD_EXCLUDE = 'private-work,-fake-private';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { collect, costOf, isPriced, modelKey, PRICES } from '../src/tokens.js';

const LOGS = path.resolve('test/fixtures/token-logs');
const NOW = Date.parse('2026-11-12T12:00:00Z');

test('aggregates per day, repo and skill; dedupes streamed records; skips private-work', async () => {
  const r = await collect({ logs: LOGS, days: 7, now: NOW });
  assert.equal(r.sessionsCounted, 1);
  assert.equal(r.skippedExcluded, 1);
  assert.deepEqual(r.byDay.map((d) => d.day), ['2026-11-10', '2026-11-11']);
  assert.equal(r.totals.turns, 3); // m1 once (dup dropped), m2, m3; the January turn is outside 7 days
  assert.equal(r.totals.input, 160);
  assert.equal(r.totals.cacheRead, 12000);
  assert.deepEqual(r.byRepo.map((x) => x.repo), ['shop']);
  const skill = r.bySkill.find((s) => s.skill === 'deploy-runbook');
  assert.equal(skill.turns, 2); // invoking turn + the follow-up before the next human prompt
  assert.ok(r.bySkill.some((s) => s.skill === '(no skill)' && s.turns === 1));
  assert.equal(r.topSessions[0].session, 'aaaa1111');
});

test('cost uses the price table by model family', () => {
  const u = { input: 1e6, output: 1e6, cacheWrite: 0, cacheRead: 0 };
  assert.equal(costOf(u, 'claude-opus-4-1'), 90);
  assert.equal(costOf(u, 'claude-haiku-4-5'), 6);
  assert.equal(costOf(u, 'unknown'), PRICES.sonnet.input + PRICES.sonnet.output);
});

test('nothing is excluded without a configured exclusion; days=0 reads everything', async () => {
  const saved = process.env.SKILLYARD_EXCLUDE;
  process.env.SKILLYARD_EXCLUDE = '';
  try {
    const r = await collect({ logs: LOGS, days: 0, exclude: [], now: NOW });
    assert.equal(r.sessionsCounted, 2);
    assert.equal(r.skippedExcluded, 0);
  } finally { process.env.SKILLYARD_EXCLUDE = saved; }
});

test('CLI prints a table and --json', () => {
  const t = spawnSync('node', ['bin/skillyard.js', 'tokens', '--logs', LOGS, '--days', '0'], { encoding: 'utf8' });
  assert.equal(t.status, 0, t.stderr);
  assert.match(t.stdout, /Per repo/);
  assert.match(t.stdout, /deploy-runbook/);
  const j = spawnSync('node', ['bin/skillyard.js', 'tokens', '--logs', LOGS, '--days', '0', '--json'], { encoding: 'utf8' });
  assert.ok(JSON.parse(j.stdout).totals.tokens > 0);
});

test('every Claude Code skill invocation shape is attributed (not "(no skill)")', async () => {
  const r = await collect({ logs: path.resolve('test/fixtures/skill-shapes'), days: 0, now: NOW });
  const names = r.bySkill.map((s) => s.skill).sort();
  assert.deepEqual(names, ['alpha-skill', 'beta-skill', 'delta-skill', 'epsilon-skill', 'gamma-skill', 'zeta-skill']);
  assert.ok(!r.bySkill.some((s) => s.skill === '(no skill)'));
});

test('every current model has its own list price (USD per million: input, output, cache read)', () => {
  const M = { input: 1e6, output: 0, cacheWrite: 0, cacheRead: 0 };
  for (const [model, input, output, read] of [
    ['claude-fable-5-2', 8, 40, 0.2], ['claude-fable-5-1', 10, 50, 0.25], ['claude-opus-5-5', 4, 20, 0.2], ['claude-opus-5', 5, 25, 0.5],
    ['claude-opus-4-5-20251101', 5, 25, 0.5], ['claude-opus-4-1-20250805', 15, 75, 1.5], ['claude-opus-4-20250514', 15, 75, 1.5],
    ['claude-sonnet-5-5[1m]', 2, 10, 0.1], ['us.anthropic.claude-sonnet-4-6-v1:0', 3, 15, 0.3], ['claude-haiku-4-5-20251001', 1, 5, 0.1]]) {
    assert.ok(isPriced(model), model);
    assert.equal(costOf(M, model), input, model);
    assert.equal(costOf({ ...M, input: 0, output: 1e6 }, model), output, model);
    assert.equal(costOf({ ...M, input: 0, cacheRead: 1e6 }, model), read, model);
  }
  assert.equal(modelKey('claude-opus-4-20250514').version, 'opus-4');
});

test('prompt length, 1-hour cache writes, fast mode and US-only inference change the price', () => {
  const u = { input: 1000, output: 1000, cacheWrite: 0, cacheRead: 0 };
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);
  near(costOf(u, 'claude-haiku-5-5'), 0.0006);
  near(costOf({ ...u, cacheRead: 99001 }, 'claude-haiku-5-5'), (1000 * 0.5 + 1000 * 2.5 + 99001 * 0.05) / 1e6);
  near(costOf({ input: 0, output: 0, cacheRead: 0, cacheWrite: 1e6 }, 'claude-opus-5-5'), 5);
  near(costOf({ input: 0, output: 0, cacheRead: 0, cacheWrite: 1e6, cacheWrite1h: 1e6 }, 'claude-opus-5-5'), 8);
  near(costOf({ ...u, fast: true }, 'claude-opus-5-5'), 2 * costOf(u, 'claude-opus-5-5'));
  near(costOf({ ...u, us: true }, 'claude-opus-5-5'), 1.1 * costOf(u, 'claude-opus-5-5'));
});

test('your own family price still wins; a model with no price is reported', () => {
  const u = { input: 1e6, output: 0, cacheWrite: 0, cacheRead: 0 };
  assert.equal(costOf(u, 'claude-opus-5-5', { ...PRICES, opus: { input: 7, output: 7, cacheWrite: 7, cacheRead: 7 } }), 7);
  assert.ok(!isPriced('claude-opus-9')); assert.ok(!isPriced('gpt-9'));
  assert.equal(costOf(u, 'claude-opus-9'), 4, 'priced as the newest Opus');
});

test('subagent spend is counted once, under its session; copies in a resumed session are not counted again', async () => {
  const logs = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-sub-'));
  const rec = (id, output = 100, model = 'claude-opus-5-5') => `${JSON.stringify({ type: 'assistant', cwd: '/fake/shop', timestamp: '2026-11-11T09:00:00Z', requestId: `r${id}`, message: { id: `m${id}`, model, content: [], usage: { input_tokens: 1000, output_tokens: output } } })}\n`;
  const W = (f, s) => { fs.mkdirSync(path.dirname(path.join(logs, f)), { recursive: true }); fs.writeFileSync(path.join(logs, f), s); };
  W('-fake-shop/aaaa0001.jsonl', rec(1, 5) + rec(1, 100)); // streamed twice: the last count is the real one
  W('-fake-shop/aaaa0001/subagents/agent-x.jsonl', rec(2) + rec(3, 100, 'claude-opus-9'));
  W('-fake-shop/bbbb0002.jsonl', rec(1) + rec(4)); // resumed: starts with a copy of request 1
  const r = await collect({ logs, days: 7, now: NOW });
  assert.equal(r.totals.turns, 4);
  assert.equal(r.totals.output, 400);
  assert.equal(r.sessionsCounted, 2);
  assert.equal(r.topSessions.find((s) => s.session === 'aaaa0001').turns, 3);
  assert.equal(r.bySkill.find((s) => s.skill === '(subagents)').turns, 2);
  assert.deepEqual(r.unpricedModels, ['claude-opus-9']);
  const { scan } = await import('../src/usage.js');
  assert.equal((await scan({ logs, since: 0 })).turns.length, 4);
});
