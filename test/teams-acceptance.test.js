// Regressions from the Teams acceptance run (every promise on the Teams page, run for real against a live server).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TEST_KEY, TEST_PUB } from './_license.js';
import { createServer } from '../src/server.js';
import { RemoteRegistry } from '../src/client.js';
import { generateKeys, signFiles, verifyFiles, dirToFiles } from '../src/sign.js';
import { buildEvidence, verifyEvidence } from '../src/evidence.js';
import { buildGovernance } from '../src/governance.js';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'skillyard.js');
const PRELOAD = new URL('./_license.js', import.meta.url).href;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skillhawk-accept-'));
let server; let base;
const H = { authorization: 'Bearer root', 'content-type': 'application/json' };
const skill = (name) => ({
  'SKILL.md': Buffer.from(`---\nname: ${name}\ndescription: Does ${name} work for the team carefully. Use when asked to ${name}.\nlicense: MIT\n---\n\n# ${name}\n\n## Steps\n\nRun the migration, then check the logs for errors and report the result.\n\n## Rules\n\nRoll back on any error.\n`),
  'skill.json': Buffer.from(JSON.stringify({ name, version: '1.0.0', title: name, summary: `${name} summary`, category: 'engineering', tags: ['t'] })),
});
// async: the server runs in this process, so a blocking spawn would deadlock it
const cli = (args) => new Promise((res) => { const p = spawn(process.execPath, ['--import', PRELOAD, CLI, ...args], { env: { ...process.env, HOME: tmp, SKILLYARD_REGISTRY: base, SKILLYARD_TOKEN: 'root', SKILLHAWK_LICENSE: TEST_KEY, SH_TEST_PUB: TEST_PUB, SKILLHAWK_NO_HINTS: '1', SKILLYARD_DATA: '' }, cwd: tmp }); let stdout = ''; let stderr = ''; p.stdout.on('data', (d) => { stdout += d; }); p.stderr.on('data', (d) => { stderr += d; }); p.on('close', (status) => res({ status, stdout, stderr })); });

before(async () => {
  server = createServer({ dataDir: path.join(tmp, 'data'), adminToken: 'root' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  server.store.createOrg({ slug: 'acme' });
});
after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('the token API honours role: an editor token can publish', async () => {
  const r = await (await fetch(`${base}/api/orgs/acme/tokens`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'platform', role: 'editor' }) })).json();
  assert.deepEqual(r.scopes, ['read', 'publish']);
  const p = await new RemoteRegistry({ registry: base, token: r.token }).publish('acme', skill('runbook'));
  assert.equal(p.id, '@acme/runbook');
});

test('token create and org create reach the running server when a registry is configured', async () => {
  const o = await cli(['org', 'create', 'globex', '--name', 'Globex']);
  assert.equal(o.status, 0, o.stderr);
  assert.ok(server.store.getOrg('globex'), 'org exists on the live server');
  const t = await cli(['token', 'create', '--org', 'acme', '--role', 'reader', '--name', 'dana']);
  assert.equal(t.status, 0, t.stderr);
  const tok = t.stdout.match(/sy_[\w-]+/)[0];
  const who = await (await fetch(`${base}/api/whoami`, { headers: { authorization: `Bearer ${tok}` } })).json();
  assert.equal(who.org, 'acme');
});

test('a pulled copy verifies against the org key even with its lease file', () => {
  const { publicKey, privateKey } = generateKeys();
  const d = path.join(tmp, 'pulled'); fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'SKILL.md'), '# x\n');
  const sig = signFiles(dirToFiles(d), privateKey);
  fs.writeFileSync(path.join(d, '.skillyard-lease.json'), '{"expiresAt":"2099-01-01"}');
  assert.equal(verifyFiles(dirToFiles(d), sig, publicKey).ok, true);
});

test('evidence pack signs the report too; editing report.md fails verify', () => {
  const s = server.store;
  const out = path.join(tmp, 'ev');
  buildEvidence(s, { org: 'acme', leaked: 'unrelated text', out });
  assert.equal(verifyEvidence(out).ok, true);
  fs.appendFileSync(path.join(out, 'report.md'), '\nedited\n');
  const r = verifyEvidence(out);
  assert.equal(r.ok, false);
  assert.deepEqual(r.changed, ['report.md']);
});

test('governance counts member revocations (revoke, offboard) and only active tokens; one override counts once', async () => {
  const s = server.store;
  s.createToken({ org: 'acme', name: 'bob', role: 'reader' });
  s.revokeMember('acme', 'bob', { name: 'admin' });
  const weak = { 'SKILL.md': Buffer.from('---\nname: notes\ndescription: notes\n---\n\nWrite notes.\n'), 'skill.json': Buffer.from(JSON.stringify({ name: 'notes', version: '1.0.0' })) };
  await new RemoteRegistry({ registry: base, token: 'root' }).publish('acme', weak, 'private', { force: true });
  const out = path.join(tmp, 'gov');
  buildGovernance(s, { org: 'acme', out });
  const md = fs.readFileSync(path.join(out, 'governance.md'), 'utf8');
  assert.match(md, /revocations on record: 1\b/);
  assert.match(md, /forced overrides: 1\b/);
  const access = JSON.parse(fs.readFileSync(path.join(out, 'access-control.json'), 'utf8'));
  assert.equal(access.tokens.some((t) => t.name === 'bob'), false);
  assert.equal(access.revocations[0].member, 'bob');
});

test('more people than the license covers: the admin gets a note and nobody is blocked', async () => {
  const s = createServer({ dataDir: path.join(tmp, 'seats'), adminToken: 'root', licenseSeats: () => 2 });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}`;
  for (const o of ['one', 'two']) s.store.createOrg({ slug: o });
  const add = async (org, name, extra = {}) => (await fetch(`${url}/api/orgs/${org}/tokens`, { method: 'POST', headers: H, body: JSON.stringify({ name, role: 'reader', ...extra }) })).json();
  assert.equal((await add('one', 'owner')).notice, undefined);
  assert.equal((await add('one', 'ana')).notice, undefined);
  assert.equal((await add('one', 'ben')).notice, undefined, 'exactly at the limit is fine');
  assert.equal((await add('two', 'ana')).notice, undefined, 'the same person in a second org counts once');
  assert.equal((await add('one', 'ci', { role: undefined, kind: 'service' })).notice, undefined);
  const over = await add('one', 'cy');
  assert.match(over.token, /^sy_/, 'the member is still added');
  assert.match(over.notice, /3 people have access and your Teams license covers 2\. Nobody is blocked/);
  s.store.revokeMember('one', 'cy');
  assert.equal(s.store.seatNotice(), null, 'gone once someone is removed');
  s.close();
  // From the command line, with the 5-seat test license.
  const dir = path.join(tmp, 'seats-cli');
  const local = (name) => new Promise((res) => { const p = spawn(process.execPath, ['--import', PRELOAD, CLI, 'token', 'create', '--org', 'acme', '--role', 'reader', '--name', name, '--data', dir], { env: { ...process.env, HOME: tmp, SKILLYARD_REGISTRY: '', SKILLHAWK_LICENSE: TEST_KEY, SH_TEST_PUB: TEST_PUB } }); let e = ''; p.stderr.on('data', (d) => (e += d)); p.on('close', (status) => res({ status, e })); });
  new (await import('../src/store.js')).Store(dir).createOrg({ slug: 'acme' });
  for (const n of ['a', 'b', 'c', 'd', 'e']) assert.doesNotMatch((await local(n)).e, /people have access/);
  const six = await local('f');
  assert.equal(six.status, 0); assert.match(six.e, /note: 6 people have access and your Teams license covers 5/);
});

test('an editor cannot hand out or remove access, so nobody keeps a way in after being removed', async () => {
  const s = createServer({ dataDir: path.join(tmp, 'access'), adminToken: 'root' });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}`;
  const api = async (m, p, t, b) => { const r = await fetch(url + p, { method: m, headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  s.store.createOrg({ slug: 'acme' });
  const T = '/api/orgs/acme/tokens'; const add = async (t, name, role) => (await api('POST', T, t, { name, role })).body;
  const owner = await add('root', 'owner', 'admin'), eve = await add(owner.token, 'eve', 'editor'), bob = await add(owner.token, 'bob', 'reader');
  assert.equal((await api('POST', T, eve.token, { name: 'build-bot', role: 'reader' })).status, 403);
  assert.equal((await api('DELETE', `${T}/${owner.id}`, eve.token)).status, 403);
  assert.equal((await api('DELETE', `${T}/${owner.id}`, owner.token)).status, 409, 'the last admin cannot lock everyone out');
  assert.equal((await api('DELETE', `${T}/${bob.id}`, bob.token)).status, 200, 'anyone may give up their own');
  assert.equal((await api('GET', '/api/whoami', bob.token)).status, 401);
  assert.equal(s.store.auditLog({ org: 'acme' }).find((e) => e.action === 'token.revoke').who, 'bob', 'the log names who did it');
  // An admin who leaves may have made a second way in: revoke lists it.
  const ann = await add(owner.token, 'ann', 'admin'); const spare = await add(ann.token, 'ci-bot', 'editor');
  const cut = (await api('POST', '/api/orgs/acme/revoke', owner.token, { member: 'ann' })).body;
  assert.deepEqual(cut.stillActive.map((t) => t.id), [spare.id]);
  s.close();
});
