import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inventory, usage, analyze, plan, applyFix, undo, render } from '../src/context.js';

const NOW = Date.parse('2026-12-21T12:00:00Z');
const w = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };

function fixture() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-ctx-'));
  const pa = path.join(home, 'plugins', 'used'); const pb = path.join(home, 'plugins', 'idle');
  w(path.join(pa, 'agents', 'helper.md'), '---\nname: helper\ndescription: Helps with reviews.\n---\nbody');
  w(path.join(pb, 'skills', 'pay', 'SKILL.md'), '---\nname: pay\ndescription: Take payments with a long description.\n---\nbody');
  w(path.join(pb, '.mcp.json'), JSON.stringify({ mcpServers: { api: { command: 'x' } } }));
  const settings = `${JSON.stringify({ theme: 'dark', enabledPlugins: { 'used@m': true, 'idle@m': true } }, null, 2)}\n`;
  w(path.join(home, '.claude', 'settings.json'), settings);
  w(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'used@m': [{ installPath: pa }], 'idle@m': [{ installPath: pb }] } }));
  w(path.join(home, '.claude', 'skills', 'mine', 'SKILL.md'), '---\nname: mine\ndescription: My own skill.\n---\n');
  w(path.join(home, '.claude', 'CLAUDE.md'), 'Be brief.\n');
  const rec = (o) => JSON.stringify(o);
  w(path.join(home, 'logs', 'p', 's.jsonl'), [
    rec({ type: 'assistant', timestamp: '2026-12-20T10:00:00Z', cwd: '/repo/a', message: { id: 'm1', usage: { input_tokens: 1 }, content: [{ type: 'tool_use', name: 'Agent', input: { subagent_type: 'used:helper' } }] } }),
    // a line with no timestamp replays older content: it must not count as use
    rec({ type: 'assistant', message: { id: 'm2', usage: { input_tokens: 1 }, content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'idle:pay' } }] } }),
    // use older than the window does not count either
    rec({ type: 'assistant', timestamp: '2026-10-01T10:00:00Z', cwd: '/repo/a', message: { id: 'm3', usage: { input_tokens: 1 }, content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'idle:pay' } }] } }),
  ].join('\n'));
  return { home, settings };
}

test('inventory lists plugin agents, skills and MCP servers, user skills and CLAUDE.md', () => {
  const { home } = fixture();
  const items = inventory({ home, cwd: path.join(home, 'nowhere') });
  const names = items.map((i) => `${i.kind}:${i.name}`);
  for (const n of ['agent:used:helper', 'skill:idle:pay', 'mcp:plugin_idle_api', 'skill:mine', `instructions:${path.join('~', '.claude', 'CLAUDE.md')}`]) assert.ok(names.includes(n), n);
  assert.ok(items.every((i) => i.tokens > 0));
});

test('only timed use inside the window counts; the plan turns off only what was never used', () => {
  const { home } = fixture();
  const u = usage({ logs: path.join(home, 'logs'), days: 30, now: NOW });
  assert.equal(u.requests, 1, 'untimed and old lines are not requests in the window');
  const groups = analyze(inventory({ home, cwd: '/x' }), u);
  assert.equal(groups.find((g) => g.owner === 'used@m').uses, 1);
  assert.equal(groups.find((g) => g.owner === 'idle@m').uses, 0);
  const steps = plan(groups, 30);
  assert.deepEqual(steps.map((s) => s.plugin), ['idle@m'], 'a used plugin is never touched');
  assert.match(render(groups, u, steps), /turn off idle@m/);
});

test('--fix turns off only the unused plugin, keeps other settings, and --undo restores the file byte for byte', () => {
  const { home, settings } = fixture();
  const file = path.join(home, '.claude', 'settings.json');
  const r = applyFix([{ plugin: 'idle@m', action: 'off', saves: 10 }], { home });
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(after.enabledPlugins['idle@m'], false);
  assert.equal(after.enabledPlugins['used@m'], true);
  assert.equal(after.theme, 'dark');
  assert.ok(fs.existsSync(r.backup));
  assert.ok(undo({ home }));
  assert.equal(fs.readFileSync(file, 'utf8'), settings);
  assert.equal(undo({ home }), null, 'nothing left to undo');
});
