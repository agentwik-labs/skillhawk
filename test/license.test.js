import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { signKey, TEST_KEY, TEST_PUB } from './_license.js';
import { verify, requireTeams, renewIfDue, load } from '../src/license.js';

const BIN = path.resolve('bin/skillyard.js');
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const base = { v: 1, id: 'x', email: 'a@b.c', org: 'acme', seats: 5 };
const run = (args, env) => {
  try { return { code: 0, out: execFileSync('node', [BIN, ...args], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: 'pipe' }) }; }
  catch (e) { return { code: e.status, out: `${e.stdout}${e.stderr}` }; }
};

test('a valid Teams key verifies; Autopilot, tampered and expired keys do not', () => {
  assert.equal(verify(TEST_KEY).ok, true);
  assert.match(verify(signKey({ ...base, plan: 'watch', exp: day(30) })).reason, /not a Teams license/);
  assert.match(verify(`${TEST_KEY}x`).reason, /not issued by Skillhawk/);
  const old = verify(signKey({ ...base, plan: 'team', exp: day(-30) }));
  assert.equal(old.ok, false); assert.equal(old.signed, true);
  assert.equal(verify(signKey({ ...base, plan: 'team', exp: day(-3) })).inGrace, true);
});

test('gated commands refuse without a key, and free commands still run', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lic-'));
  const env = { SKILLHAWK_LICENSE: '', SKILLHAWK_HOME: home };
  for (const args of [['offboard', 'alice'], ['exit-interview', 'pat'], ['serve'], ['org', 'create', 'x'], ['mcp', '--stream'], ['trace', 'a.md']]) {
    const r = run(args, env);
    assert.equal(r.code, 1, args.join(' ')); assert.match(r.out, /part of Skillhawk Teams/);
    assert.match(r.out, /skillhawk\.ai\/teams/); assert.doesNotMatch(r.out, /not on sale/);
  }
  assert.equal(run(['--version'], env).code, 0);
  assert.match(run(['license'], env).out, /No Teams license/);
});

test('revoke and offboard pass the gate on an expired key; other Teams commands do not', () => {
  const old = signKey({ ...base, plan: 'team', exp: day(-60) });
  const env = { SKILLHAWK_LICENSE: old };
  assert.doesNotThrow(() => requireTeams('revoke', { env: { ...process.env, ...env } }));
  assert.doesNotThrow(() => requireTeams('offboard', { env: { ...process.env, ...env } }));
  assert.throws(() => requireTeams('serve', { env: { ...process.env, ...env } }), /expired/);
});

test('no environment variable makes a home-made key valid', () => {
  const r = spawnSync(process.execPath, ['bin/skillyard.js', 'policy', 'compile', 'x.json'], { encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: 'child', SKILLHAWK_TEST_LICENSE_PUBKEY: TEST_PUB, SH_TEST_PUB: TEST_PUB, SKILLHAWK_LICENSE: TEST_KEY } });
  assert.match(r.stderr, /not issued by Skillhawk, or altered/);
});

test('a subscription key renews near its end or after it; the environment key of a server picks up the renewed copy', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lic-')); const was = process.env.SKILLHAWK_HOME; process.env.SKILLHAWK_HOME = home;
  try {
    const key = (n, o = {}) => signKey({ ...base, plan: 'team', sub: 'sub_1', exp: day(n), ...o });
    const env = (k) => ({ ...process.env, SKILLHAWK_LICENSE: k }); const sent = [];
    const server = (reply, ok = true) => async (url, o) => { sent.push([url, JSON.parse(o.body)]); return { ok, json: async () => ({ key: reply }) }; };
    assert.equal(await renewIfDue({ env: env(key(200)), fetchImpl: server(key(300)) }), false);
    assert.equal(await renewIfDue({ env: env(key(3, { sub: 'manual' })), fetchImpl: server(key(300)) }), false, 'a pilot key never calls out');
    assert.equal(sent.length, 0);
    const old = key(-40);
    assert.equal(await renewIfDue({ env: env(old), fetchImpl: server(null, false) }), false, 'not paid');
    assert.equal(await renewIfDue({ env: env(old), fetchImpl: server('x.y') }), false, 'a reply we did not sign is ignored');
    assert.equal(await renewIfDue({ env: env(old), fetchImpl: async () => { throw new Error('offline'); } }), false);
    assert.throws(() => requireTeams('serve', { env: env(old) }), /expired/);
    assert.equal(await renewIfDue({ env: env(old), fetchImpl: server(key(300)) }), true);
    assert.deepEqual(Object.keys(sent.at(-1)[1]), ['key'], 'only the key is sent'); assert.match(sent.at(-1)[0], /\/license\/refresh$/);
    assert.equal(requireTeams('serve', { env: env(old) }).payload.exp, day(300));
    assert.equal(load(env(key(5, { sub: 'sub_2' }))), key(5, { sub: 'sub_2' }), 'a different subscription is not replaced');
  } finally { if (was === undefined) delete process.env.SKILLHAWK_HOME; else process.env.SKILLHAWK_HOME = was; }
});
