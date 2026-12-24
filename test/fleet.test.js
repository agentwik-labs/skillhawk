// Teams fleet: a company policy compiled for MDM, checked on a device, and checkups sent to the company's server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compile, check, gaps, policyHash } from '../src/policy.js';
import { createServer } from '../src/server.js';
import { combine } from '../src/checkup.js';

const POLICY = { name: 'acme-eng', bypass: 'forbid', denyCommands: ['git push --force', 'rm -rf'], denyReads: ['.env'], apiKeys: 'forbid', mcpAllowlist: ['github'] };
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-fleet-')));
const noAgents = { collect: async () => ({ flagged: { billing: [], shell: [] } }) };

test('one policy compiles to each agent\'s documented locked settings', () => {
  const c = compile(POLICY);
  assert.deepEqual(Object.keys(c).sort(), ['claude-code', 'codex', 'copilot', 'gemini']);
  assert.deepEqual(JSON.parse(c['claude-code']['managed-settings.json']), { permissions: { deny: ['Bash(git push --force*)', 'Bash(rm -rf*)', 'Read(//**/.env)', 'Read(//**/.env/**)'], disableBypassPermissionsMode: 'disable' }, forceLoginMethod: 'claudeai' });
  assert.deepEqual(JSON.parse(c.copilot['managed-settings.json']).permissions.deny, ['Shell(git push --force)', 'Shell(git push --force *)', 'Shell(rm -rf)', 'Shell(rm -rf *)', 'Read(//**/.env)', 'Read(//**/.env/**)']);
  const codex = c.codex['requirements.toml'];
  assert.match(codex, /allowed_approval_policies = \["untrusted", "on-request"\]/);
  assert.match(codex, /allowed_login_methods = \["chatgpt"\]/);
  assert.match(codex, /\{ pattern = \[\{ token = "rm" \}, \{ token = "-rf" \}\], decision = "forbidden" \}/);
  assert.deepEqual(JSON.parse(c.gemini['settings.json']), { security: { disableYoloMode: true }, mcp: { allowed: ['github'] } });
  assert.match(c.gemini['policies/skillhawk.toml'], /commandPrefix = "rm -rf"\ndecision = "deny"\npriority = 999/);
  assert.match(policyHash(POLICY), /^[0-9a-f]{12}$/);
  assert.deepEqual(Object.keys(compile({ ...POLICY, agents: ['codex'] })), ['codex']);
});

test('denyReads reaches every agent, at any depth, in the home folder and as a full path', () => {
  const c = compile({ name: 'x', denyReads: ['.env', './.env.*', '~/.ssh', 'secrets/', '/etc/acme/key.pem'] });
  const claude = JSON.parse(c['claude-code']['managed-settings.json']).permissions.deny;
  for (const r of ['Read(//**/.env)', 'Read(//**/.env.*)', 'Read(~/.ssh/**)', 'Read(//**/secrets/**)', 'Read(//etc/acme/key.pem)']) assert.ok(claude.includes(r), r);
  assert.deepEqual(JSON.parse(c.copilot['managed-settings.json']).permissions.deny, claude);
  assert.match(c.codex['requirements.toml'], /\n\[permissions\.filesystem\]\ndeny_read = \["\/\*\*\/\.env", "\/\*\*\/\.env\.\*", "~\/\.ssh", "\/\*\*\/secrets", "\/etc\/acme\/key\.pem"\]/);
  // Gemini CLI drops the whole file if one rule has no priority. It tests each pattern on the call written as {\0"key":value\0,...}.
  const toml = c.gemini['policies/skillhawk.toml'];
  assert.equal(toml.match(/\[\[rule\]\]/g).length, 5); assert.equal(toml.match(/\npriority = 999\n/g).length, 5);
  const res = [...toml.matchAll(/argsPattern = (".*")/g)].map((m) => new RegExp(JSON.parse(m[1]).replace('(?i)', ''), 'i'));
  const denied = (args) => res.some((re) => re.test(`{${Object.keys(args).sort().map((k) => `\0${JSON.stringify(k)}:${JSON.stringify(args[k])}\0`).join(',')}}`));
  for (const a of [{ file_path: '.env' }, { file_path: 'packages/api/.env' }, { file_path: '/U/p/.ENV' }, { file_path: '.env.local' }, { file_path: '/Users/dana lee/.ssh/id' }, { file_path: 'C:\\Users\\dana\\.ssh\\id' }, { file_path: 'app/secrets/a' }, { include: ['a.ts', '**/.env'] }, { command: 'cat .env' }, { command: 'cat "$HOME/.ssh/id"' }, { command: 'cat /etc/acme/key.pem' }]) assert.ok(denied(a), JSON.stringify(a));
  for (const a of [{ file_path: 'src/env.ts' }, { file_path: 'a.env' }, { file_path: '.environment' }, { file_path: 'docs/.ssh.md' }, { file_path: 'src/secretsmanager.ts' }, { file_path: 'src/etc/acme/key.pem' }, { command: 'node -e "process.env.HOME"' }, { file_path: 'a.md', content: 'put it in .env' }]) assert.ok(!denied(a), JSON.stringify(a));
});

test('compile names what an agent will not enforce', () => {
  const all = gaps({ ...POLICY, denyCommands: ['rm -rf', 'curl *'] }).join('\n');
  assert.match(all, /A script the agent writes and runs can still open the file/);
  assert.match(all, /Gemini CLI and GitHub Copilot: API keys are not blocked/);
  assert.match(all, /Codex and GitHub Copilot: the MCP allowlist is not blocked or reported/);
  assert.match(all, /Codex: commands with \* are not blocked: curl \*/);
  assert.doesNotMatch(gaps({ ...POLICY, agents: ['codex'] }).join('\n'), /Gemini|Copilot/);
  assert.deepEqual(gaps({ name: 'x', denyCommands: ['rm -rf'] }), []);
});

test('a device is checked agent by agent: missing, changed, bypass mode, unlisted tool server; installed, it is in policy', async () => {
  const home = tmp(); const root = tmp(); const repo = path.join(home, 'repo'); fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } }));
  fs.writeFileSync(path.join(repo, '.mcp.json'), JSON.stringify({ mcpServers: { crm: { command: 'npx' } } }));
  process.env.SKILLHAWK_MANAGED_ROOT = root;
  try {
    const out = await check(POLICY, { homeDir: home, dirs: [repo], agents: noAgents, present: ['claude-code', 'codex'] });
    assert.equal(out.compliant, false);
    assert.deepEqual(out.violations.map((v) => `${v.agent}:${v.rule}`).sort(), ['claude-code:bypass-mode', 'claude-code:mcp-not-allowed', 'claude-code:policy-missing', 'codex:policy-missing']);
    for (const [a, files] of Object.entries(compile(POLICY))) for (const [f, text] of Object.entries(files)) { const to = path.join(root, a, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, text); }
    fs.writeFileSync(path.join(repo, '.mcp.json'), JSON.stringify({ mcpServers: { github: { command: 'npx' } } }));
    const ok = await check(POLICY, { homeDir: home, dirs: [repo], agents: noAgents, present: ['claude-code', 'codex'] });
    assert.equal(ok.compliant, true, JSON.stringify(ok.violations));
    fs.writeFileSync(path.join(root, 'codex', 'requirements.toml'), 'allowed_approval_policies = ["never"]\n');
    const changed = await check(POLICY, { homeDir: home, dirs: [repo], agents: noAgents, present: ['codex'] });
    assert.deepEqual(changed.violations.map((v) => v.rule), ['policy-changed']);
  } finally { delete process.env.SKILLHAWK_MANAGED_ROOT; }
});

test('apiKeys: forbid makes Claude Code require a claude.ai sign-in; allow or unset leaves sign-in alone, and Copilot never gets the key', () => {
  const login = (p, a) => JSON.parse(compile({ name: 'x', ...p })[a]['managed-settings.json']).forceLoginMethod;
  assert.equal(login({ apiKeys: 'forbid' }, 'claude-code'), 'claudeai');
  assert.equal(login({ apiKeys: 'forbid', bypass: 'allow' }, 'claude-code'), 'claudeai', 'with no other rule');
  assert.equal(login({ apiKeys: 'allow' }, 'claude-code'), undefined);
  assert.equal(login({}, 'claude-code'), undefined);
  assert.equal(login({ apiKeys: 'forbid' }, 'copilot'), undefined);
});

test('an exported API key breaks an apiKeys: forbid policy', async () => {
  const agents = { collect: async () => ({ flagged: { billing: [], shell: [{ file: '/h/.zshrc', vars: ['ANTHROPIC_API_KEY'] }] } }) };
  const r = await check(POLICY, { homeDir: '/h', agents, present: [] });
  assert.ok(r.violations.some((v) => v.rule === 'api-key-exported' && !/sk-/.test(v.message)));
});

test('devices send checkups to the company server; admins read one report; other orgs and anonymous callers cannot', async () => {
  const org = 'acme';
  const server = createServer({ dataDir: tmp(), adminToken: 'adm' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const api = (p, o = {}) => fetch(base + p, { ...o, headers: { 'content-type': 'application/json', ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) } });
    assert.equal((await api('/api/orgs', { method: 'POST', token: 'adm', body: JSON.stringify({ slug: org }) })).status < 300, true);
    const tok = (await (await api(`/api/orgs/${org}/tokens`, { method: 'POST', token: 'adm', body: JSON.stringify({ name: 'devices', role: 'reader' }) })).json()).token;
    const file = (m, compliant) => ({ skillhawkCheckup: 1, version: 't', machine: m, days: 30, from: '2026-12-01', to: '2026-12-18', repos: [], cost: { usd: 1, sessions: 1, unattendedUsd: 0, byModel: [], byRepo: [], noPriceFor: [] }, secrets: { found: 0, different: 0, byKind: {}, places: [] }, billing: { jobs: [], shell: [] }, rules: [], tests: [], unsaved: [], failed: [], policy: { policy: 'acme-eng', hash: 'abc', compliant, violations: compliant ? [] : [{ agent: 'codex', rule: 'policy-missing', where: 'x', message: 'm' }] } });
    assert.equal((await api('/api/fleet/checkups', { method: 'POST', body: JSON.stringify(file('a', true)) })).status, 401);
    for (const [m, c] of [['dana', true], ['eli', false]]) assert.equal((await api('/api/fleet/checkups', { method: 'POST', token: tok, body: JSON.stringify(file(m, c)) })).status, 200);
    const list = await (await api(`/api/orgs/${org}/fleet`, { token: 'adm' })).json();
    assert.deepEqual(list.devices.map((d) => [d.machine, d.compliant]).sort(), [['dana', true], ['eli', false]]);
    const html = await (await api(`/api/orgs/${org}/fleet/report`, { token: 'adm' })).text();
    assert.match(html, /1 of 2<\/b><span>devices out of the company agent policy/);
    assert.equal((await api(`/api/orgs/${org}/fleet/report`, { token: tok })).status, 403, 'a device token cannot read the fleet');
  } finally { server.close(); }
  assert.equal(combine([]).policy, null);
});
