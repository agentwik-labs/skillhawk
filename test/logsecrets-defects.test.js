// Regressions from an adversarial review of logs-secrets and checkup (2026-12-18). Every secret here is made up and
// built at run time, so no real-looking key is committed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { secretsIn, scanLogs, redactLogs } from '../src/logsecrets.js';
import { modelLabel } from '../src/checkup.js';

const rnd = (n, seed) => { let s = ''; let i = 0; while (s.length < n) s += crypto.createHash('sha512').update(`${seed}${i++}`).digest('base64').replace(/[=+/]/g, ''); return s.slice(0, n); };
const rec = (text) => JSON.stringify({ type: 'user', message: { content: text } });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sh-defects-'));
const old = (f) => { const t = new Date(Date.now() - 3600e3); fs.utimesSync(f, t, t); return t; };
const keyLines = (seed, n = 5) => Array.from({ length: n }, (_, i) => rnd(64, seed + i));
const BEGIN = (k) => `-----BEGIN ${k}PRIVATE KEY-----`, END = (k) => `-----END ${k}PRIVATE KEY-----`;

/** Write one JSONL log, redact it, and return its text. */
function redactOne(lines) {
  const dir = tmp(); const f = path.join(dir, 'p', 's.jsonl');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, `${lines.map(rec).join('\n')}\n`); old(f);
  const found = scanLogs({ roots: [dir] });
  const r = redactLogs(found);
  const text = fs.readFileSync(f, 'utf8');
  for (const l of text.split('\n').filter(Boolean)) JSON.parse(l);
  return { text, found, r };
}

test('url passwords with @ / $ # and JSON escapes are removed whole', () => {
  for (const pw of ['Hq7Zx2@Lm9Pw4Kd', 'Hq7Zx2/Lm9Pw4Kd', '$Hq7Zx2Lm9Pw4Kd', 'Hq7Zx2!Lm9#Pw4Kd']) {
    const { text } = redactOne([`DATABASE_URL is postgres://svc_user:${pw}@db.prod.acme-corp.io:5432/app KEEP`]);
    for (const part of pw.split(/[@/$#!]/).filter((x) => x.length > 4)) assert.ok(!text.includes(part), `${pw}: ${part} left`);
    assert.ok(text.includes('KEEP') && text.includes('db.prod.acme-corp.io'));
  }
  const esc = secretsIn('mysql://root:Pa55\\u0026WordXyz9@db.prod.acme-corp.io/app');
  assert.ok(esc.some((x) => x.value.includes('WordXyz9')));
  // not a password: a port, a template, a plain URL with an @ in its path
  assert.deepEqual(secretsIn('see https://api.acme-corp.io:8443/users/someone@acme-corp.io/profile'), []);
  assert.deepEqual(secretsIn('postgres://app:${DB_PASSWORD}@db.prod.acme-corp.io/app'), []);
});

test('NAME=value keeps going past ! and #', () => {
  const v = `Abcdef1234567890!${rnd(10, 'tail')}#More`;
  const { text } = redactOne([`export DB_PASSWORD=${v}\nKEEP`]);
  assert.ok(!text.includes(v.split('!')[1]), 'tail after ! left behind');
  assert.ok(text.includes('KEEP'));
});

test('private keys: split over two records, truncated with a short last line, encrypted, PGP, numbered lines', () => {
  const l = keyLines('split', 8);
  const split = redactOne([`${BEGIN('RSA ')}\n${l.slice(0, 4).join('\n')}`, `${l.slice(4).join('\n')}\n${END('RSA ')}\nKEEP`]);
  for (const x of l) assert.ok(!split.text.includes(x), 'split key line left');
  assert.ok(split.text.includes('KEEP'));

  const t = keyLines('trunc'); const short = `${rnd(10, 'short')}9`;
  const trunc = redactOne([`${BEGIN('OPENSSH ')}\n${t.join('\n')}\n${short}\nKEEP_after`]);
  for (const x of [...t, short]) assert.ok(!trunc.text.includes(x));
  assert.ok(trunc.text.includes('KEEP_after'));

  const e = keyLines('enc');
  const enc = redactOne([`${BEGIN('RSA ')}\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF\n\n${e.join('\n')}`]);
  for (const x of e) assert.ok(!enc.text.includes(x), 'encrypted key line left');

  const p = keyLines('pgp');
  const pgp = redactOne([`-----BEGIN PGP PRIVATE KEY BLOCK-----\nVersion: GnuPG v2\n\n${p.join('\n')}`]);
  for (const x of p) assert.ok(!pgp.text.includes(x), 'pgp key line left');

  const n = keyLines('num');
  const num = redactOne([`     1\t${BEGIN('OPENSSH ')}\n${n.map((x, i) => `     ${i + 2}\t${x}`).join('\n')}`]);
  for (const x of n) assert.ok(!num.text.includes(x), 'numbered key line left');
});

test('a long base64 line (an image) does not make the footer search slow', () => {
  const big = `${'A1b2C3d4'.repeat(400000)}\n-----END RSA PRIVATE KEY-----`;
  const t0 = Date.now(); secretsIn(big); assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
});

test('formats that were missed are found', () => {
  const tok = rnd(30, 'tok');
  const cases = [
    `{"password": "${rnd(18, 'jp')}7"}`, `{"DB_PASSWORD": "${rnd(18, 'jd')}7"}`, `Authorization: Bearer ${tok}`,
    `eyJ${rnd(20, 'h')}.eyJ${rnd(30, 'p')}.${rnd(30, 's')}`, `glpat-${rnd(20, 'gl')}`, `//registry.npmjs.org/:_authToken=npm_${rnd(36, 'npm')}`,
    `hf_${rnd(34, 'hf')}`, `password: ${rnd(16, 'pw')}9`, `api_key = "${rnd(18, 'ak')}9"`, `token=${rnd(18, 'tk')}9`,
    `curl -u admin:${rnd(16, 'cu')}9 https://db.prod.acme-corp.io/`, `mysql -u root -p${rnd(16, 'my')}9 appdb`,
  ];
  for (const c of cases) assert.ok(secretsIn(c).length, `missed: ${c.slice(0, 40)}`);
});

test('harmless text is left alone', () => {
  for (const c of [`GET /v1/items?limit=50&next_page_token=${rnd(40, 'pg')}`, `/tmp/task-${rnd(40, 'task')}/out.log`, `disk-${rnd(40, 'disk')}`,
    'const cache_token = computeCacheKeyV2ForUser(user)', 'SSH_PRIVATE_KEY=/Users/dev/.ssh/id_ed25519_Work2', 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
    'mkdir -p build/output && cp -pr src dist']) assert.deepEqual(secretsIn(c), [], c.slice(0, 50));
});

test('redact keeps non-UTF-8 bytes, keeps the modified time, and skips links', () => {
  const dir = tmp(); const key = `sk-ant-api03-${rnd(80, 'bin')}`;
  const bin = path.join(dir, 'dump.bin');
  const before = Buffer.concat([Buffer.from([0xff, 0xfe, 0x00, 0x80]), Buffer.from(' caf'), Buffer.from([0xe9]), Buffer.from(` ${key}\n`), Buffer.from([0xf0, 0x28, 0x8c])]);
  fs.writeFileSync(bin, before); const t = old(bin);
  const r = redactLogs([{ file: bin, kind: 'anthropic', _value: key }]);
  const after = fs.readFileSync(bin);
  assert.equal(r.done.length, 1);
  assert.ok(!after.includes(key));
  assert.deepEqual(after.subarray(0, 10), before.subarray(0, 10), 'bytes before the key changed');
  assert.deepEqual(after.subarray(-4), before.subarray(-4), 'bytes after the key changed');
  assert.equal(Math.round(fs.statSync(bin).mtimeMs / 1000), Math.round(t.getTime() / 1000), 'modified time changed');

  const real = path.join(dir, 'real-history.jsonl'); const link = path.join(dir, 'history.jsonl');
  fs.writeFileSync(real, `${rec(`x ${key}`)}\n`); fs.symlinkSync(real, link); old(real);
  const r2 = redactLogs([{ file: link, kind: 'anthropic', _value: key }]);
  assert.deepEqual(r2.linked, [link]);
  assert.ok(fs.lstatSync(link).isSymbolicLink(), 'the link was replaced by a file');
  assert.ok(fs.readFileSync(real, 'utf8').includes(key), 'a file outside the logs was changed');
});

test('a folder that cannot be written is reported, and the run goes on', { skip: process.getuid?.() === 0 }, () => {
  const dir = tmp(); const key = `sk-ant-api03-${rnd(80, 'ro')}`;
  const a = path.join(dir, 'ro', 's.jsonl'), b = path.join(dir, 'rw', 's.jsonl');
  for (const f of [a, b]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${rec(key)}\n`); old(f); }
  fs.chmodSync(path.dirname(a), 0o555);
  try {
    const r = redactLogs([{ file: a, kind: 'anthropic', _value: key }, { file: b, kind: 'anthropic', _value: key }]);
    assert.equal(r.failed.length, 1);
    assert.equal(r.done.length, 1);
  } finally { fs.chmodSync(path.dirname(a), 0o755); }
});

test('checkup model names hold no free text from the logs', () => {
  assert.equal(modelLabel('claude-sonnet-5-5'), 'claude-sonnet-5-5');
  assert.equal(modelLabel('us.anthropic.claude-opus-5-5-v1:0'), 'us.anthropic.claude-opus-5-5-v1:0');
  assert.equal(modelLabel('arn:aws:bedrock:us-east-1:111122223333:application-inference-profile/MARKER'), 'other model');
  assert.equal(modelLabel('https://gw.corp/someone@corp.test'), 'other model');
});

test('secrets on the lines after the first of a printed .env are found in the raw JSON log', () => {
  const v = rnd(40, 'env-line-2');
  const raw = JSON.stringify({ content: `FOO=bar\nAWS_SECRET_ACCESS_KEY=${v}\nghp_${v.slice(2, 38)}` });
  const found = secretsIn(raw);
  assert.deepEqual(found.map((s) => s.kind).sort(), ['assignment', 'github']);
  // every value is a substring of the raw log, so --redact can replace it in place
  assert.ok(found.every((s) => raw.includes(s.value)));
});

test('a live Stripe key is found even when its random part has no digit', () => {
  const body = rnd(60, 'stripe-letters').replace(/\d/g, 'x').replace(/x{6,}/g, 'xQ');
  assert.deepEqual(secretsIn(`STRIPE_KEY=sk_live_${body}`).map((s) => s.kind), ['stripe']);
});

test('secure --json and review --json print JSON alone on stdout', async () => {
  const { execFileSync } = await import('node:child_process');
  const run = (args) => { try { return execFileSync(process.execPath, ['bin/skillyard.js', ...args], { encoding: 'utf8' }); } catch (e) { return e.stdout; } };
  assert.ok(Array.isArray(JSON.parse(run(['secure', 'registry/public', '--json'])).findings));
  assert.ok(JSON.parse(run(['review', 'registry/public', '--json'])).summary.skills > 0);
});
