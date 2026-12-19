// Teams fleet: a company policy compiled for MDM, checked on a device, and checkups sent to the company's server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compile, check, policyHash } from '../src/policy.js';
import { createServer } from '../src/server.js';
import { combine } from '../src/checkup.js';

const POLICY = { name: 'acme-eng', claudeCode: { deny: ['Bash(git push --force*)', 'Read(./.env)'], disableBypassMode: true }, apiKeys: 'forbid', mcpAllowlist: ['github'] };
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-fleet-')));
const noAgents = { collect: async () => ({ flagged: { billing: [], shell: [] } }) };

test('compile writes only documented managed-settings keys', () => {
  assert.deepEqual(compile(POLICY), { permissions: { deny: POLICY.claudeCode.deny, disableBypassPermissionsMode: 'disable' } });
  assert.match(policyHash(POLICY), /^[0-9a-f]{12}$/);
});

test('a device without the policy, in bypass mode, with an unlisted tool server, is out of policy; with it installed, in', async () => {
  const home = tmp(); const repo = path.join(home, 'repo'); fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } }));
  fs.writeFileSync(path.join(repo, '.mcp.json'), JSON.stringify({ mcpServers: { crm: { command: 'npx' } } }));
  const managed = path.join(home, 'managed-settings.json');
  const out = await check(POLICY, { homeDir: home, managedPath: managed, dirs: [repo], agents: noAgents });
  assert.equal(out.compliant, false);
  assert.deepEqual(out.violations.map((v) => v.rule).sort(), ['bypass-mode', 'managed-settings-missing', 'mcp-not-allowed']);
  fs.writeFileSync(managed, JSON.stringify(compile(POLICY)));
  fs.writeFileSync(path.join(repo, '.mcp.json'), JSON.stringify({ mcpServers: { github: { command: 'npx' } } }));
  const ok = await check(POLICY, { homeDir: home, managedPath: managed, dirs: [repo], agents: noAgents });
  assert.equal(ok.compliant, true, JSON.stringify(ok.violations));
});

test('an exported API key breaks an apiKeys: forbid policy', async () => {
  const agents = { collect: async () => ({ flagged: { billing: [], shell: [{ file: '/h/.zshrc', vars: ['ANTHROPIC_API_KEY'] }] } }) };
  const r = await check(POLICY, { homeDir: '/h', managedPath: '/nope', agents });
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
    const file = (m, compliant) => ({ skillhawkCheckup: 1, version: 't', machine: m, days: 30, from: '2026-12-01', to: '2026-12-18', repos: [], cost: { usd: 1, sessions: 1, unattendedUsd: 0, byModel: [], byRepo: [], noPriceFor: [] }, secrets: { found: 0, different: 0, byKind: {}, places: [] }, billing: { jobs: [], shell: [] }, rules: [], tests: [], unsaved: [], failed: [], policy: { policy: 'acme-eng', hash: 'abc', compliant, violations: compliant ? [] : [{ rule: 'managed-settings-missing', where: 'x', message: 'm' }] } });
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
