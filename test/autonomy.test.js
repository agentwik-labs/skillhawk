// usage, snapshot/restore, tidy, stuck, logs-secrets, brief: the free checks Autopilot runs on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
function repo() {
  const d = tmp('sh-auto-repo-');
  git(d, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(d, 'a.txt'), 'one\n'); fs.writeFileSync(path.join(d, '.gitignore'), 'ignored.log\n');
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'init');
  return d;
}
const line = (o) => JSON.stringify(o);

test('usage: limit hits teach the cap; pace and reset time come from your own logs', async () => {
  const { scan, pace, limitKind, resetTime } = await import('../src/usage.js');
  assert.equal(limitKind("You've hit your session limit · resets 2:10pm (America/New_York)"), 'session');
  assert.equal(limitKind("You've hit your weekly limit · resets Mon 9am"), 'weekly');
  const at = new Date('2026-11-20T10:00:00').getTime();
  assert.equal(new Date(resetTime('resets 2:10pm', at)).getHours(), 14);
  const logs = tmp('sh-usage-'); fs.mkdirSync(path.join(logs, 'p'));
  const base = Date.parse('2026-11-20T00:00:00Z');
  const recs = [];
  for (let i = 0; i < 10; i++) recs.push({ type: 'assistant', timestamp: new Date(base + i * 60e3).toISOString(), requestId: `r${i}`, message: { id: `m${i}`, model: 'claude-sonnet-4', usage: { input_tokens: 0, output_tokens: 100000 } } }); // $1.50 each
  recs.push({ type: 'assistant', timestamp: new Date(base + 11 * 60e3).toISOString(), error: 'rate_limit', isApiErrorMessage: true, message: { model: '<synthetic>', content: [{ type: 'text', text: "You've hit your session limit · resets 4:00am" }] } });
  recs.push(recs[0]); // duplicate streaming record: counted once
  fs.writeFileSync(path.join(logs, 'p', 's.jsonl'), recs.map(line).join('\n'));
  const s = await scan({ logs, since: base - 1 });
  assert.equal(s.turns.length, 10);
  assert.equal(s.hits.length, 1);
  const p = pace(s, { now: base + 20 * 60e3 });
  assert.equal(p.sessionCap.value, 15);
  assert.equal(p.windowPct, 100);
  assert.equal(pace(s, { now: base + 20 * 60e3, weeklyCap: 30 }).weekPct, 50);
});

test('snapshot: saves uncommitted and new files without touching the working tree, index or branches; restore makes a branch', async () => {
  const { snapshotOne, list, restore, pending } = await import('../src/snapshot.js');
  const d = repo();
  fs.writeFileSync(path.join(d, 'a.txt'), 'one\ntwo\n'); fs.writeFileSync(path.join(d, 'new.txt'), 'new\n'); fs.writeFileSync(path.join(d, 'ignored.log'), 'x');
  fs.writeFileSync(path.join(d, 'staged.txt'), 's'); git(d, 'add', 'staged.txt');
  const statusBefore = git(d, 'status', '--porcelain');
  assert.equal(pending(d).files, 3, "modified, new and staged; not the ignored file");
  const r = snapshotOne(d, { now: Date.parse('2026-11-20T03:00:00Z') });
  assert.ok(r.ref.startsWith('refs/skillhawk/snapshots/'));
  assert.equal(git(d, 'status', '--porcelain'), statusBefore, 'working tree and index untouched');
  assert.equal(git(d, 'branch', '--list').trim(), '* main');
  const files = git(d, 'ls-tree', '-r', '--name-only', r.commit);
  assert.match(files, /new\.txt/); assert.match(files, /staged\.txt/); assert.doesNotMatch(files, /ignored\.log/);
  assert.equal(snapshotOne(d, { now: Date.parse('2026-11-20T04:00:00Z') }).unchanged, true, 'no duplicate when nothing changed');
  assert.equal(list([d]).length, 1);
  const out = restore([d], r.commit);
  assert.equal(git(d, 'show', `${out.branch}:a.txt`), 'one\ntwo');
});

test('tidy: merged, idle worktrees are listed, snapshotted and removed only on apply; logs are archived and restorable', async () => {
  process.env.SKILLHAWK_HOME = tmp('sh-tidyhome-');
  const { find, apply, restoreLogs } = await import('../src/tidy.js');
  const d = repo();
  const wt = path.join(tmp('sh-wt-'), 'feature');
  git(d, 'worktree', 'add', '-q', '-b', 'feature', wt);
  fs.writeFileSync(path.join(wt, 'f.txt'), 'f'); git(wt, 'add', '-A'); git(wt, 'commit', '-qm', 'feature');
  git(d, 'merge', '-q', 'feature');
  fs.writeFileSync(path.join(wt, 'scratch.txt'), 'unsaved');
  const logs = tmp('sh-tidylogs-'); fs.mkdirSync(path.join(logs, 'p')); fs.writeFileSync(path.join(logs, 'p', 'old.jsonl'), '{"a":1}\n');
  const later = Date.now() + 30 * 86400e3;
  const f = await find({ dirs: [d, wt], now: later, logs, servers: [], rules: { worktreeDays: 14, nodeModulesDays: null, logDays: 20 } });
  assert.deepEqual(f.items.map((x) => x.category).sort(), ['logs', 'worktrees']);
  assert.ok(fs.existsSync(wt), 'find changes nothing');
  const done = apply(f, { now: later, logsRoot: logs });
  assert.ok(done.every((x) => !x.error), JSON.stringify(done));
  assert.ok(!fs.existsSync(wt));
  assert.match(git(d, 'for-each-ref', 'refs/skillhawk/snapshots'), /snapshots/, 'unsaved work was snapshotted first');
  assert.match(git(d, 'branch', '--list', 'feature'), /feature/, 'branch kept');
  assert.ok(!fs.existsSync(path.join(logs, 'p', 'old.jsonl')));
  assert.equal(restoreLogs({ logsRoot: logs }), 1);
  assert.equal(fs.readFileSync(path.join(logs, 'p', 'old.jsonl'), 'utf8'), '{"a":1}\n');
  delete process.env.SKILLHAWK_HOME;
});

test('stuck: a tool call with no result is waiting on you; a limit message waits for the reset', async () => {
  const { findStuck } = await import('../src/stuck.js');
  const logs = tmp('sh-stuck-'); fs.mkdirSync(path.join(logs, 'p'));
  const now = Date.now(); const t = (m) => new Date(now - m * 60e3).toISOString();
  fs.writeFileSync(path.join(logs, 'p', 'aaaaaaaa-1.jsonl'), [
    { type: 'user', timestamp: t(30), cwd: '/work/shop', message: { content: 'deploy it' } },
    { type: 'assistant', timestamp: t(20), message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm run deploy -- --prod' } }] } },
  ].map(line).join('\n'));
  fs.writeFileSync(path.join(logs, 'p', 'bbbbbbbb-2.jsonl'), [
    { type: 'user', timestamp: t(2), cwd: '/work/busy', message: { content: 'go' } },
    { type: 'assistant', timestamp: t(1), message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/x' } }] } },
  ].map(line).join('\n'));
  const xs = findStuck({ logs, now });
  assert.equal(xs.length, 1, 'a tool call 1 minute old is just running');
  assert.equal(xs[0].kind, 'tool');
  assert.match(xs[0].what, /^Bash: npm run deploy/);
});

test('logs-secrets: finds real-looking keys, ignores slugs and placeholders, redacts in place', async () => {
  const { secretsIn, scanLogs, redactLogs } = await import('../src/logsecrets.js');
  const key = 'sk-ant-api03-' + 'Ab3dEf9hIjK1mNoP4qRsTuV7wXyZ0aBcD2eF';
  assert.equal(secretsIn(`export ANTHROPIC_API_KEY=${key}`)[0].kind, 'anthropic');
  assert.equal(secretsIn('branch sk-my-long-feature-branch-name-for-testing-things').length, 0);
  assert.equal(secretsIn('OPENAI_API_KEY=your-key-here-xxxxxxxxxxxxxxxx').length, 0);
  const logs = tmp('sh-sec-'); fs.mkdirSync(path.join(logs, 'p'));
  const f = path.join(logs, 'p', 's.jsonl');
  fs.writeFileSync(f, `${line({ type: 'user', message: { content: `use ${key} please` } })}\n`);
  const old = Date.now() - 3600e3; fs.utimesSync(f, old / 1000, old / 1000);
  const found = scanLogs({ roots: [logs] });
  assert.equal(found.length, 1);
  assert.ok(!JSON.stringify(found.map(({ _value, ...x }) => x)).includes(key), 'value is never in the output');
  redactLogs(found);
  const after = fs.readFileSync(f, 'utf8');
  assert.ok(!after.includes(key)); assert.match(after, /\[redacted:anthropic\]/);
  assert.doesNotThrow(() => JSON.parse(after.trim()));
});

// Fake keys, built at run time so no secret scanner mistakes this file for a leak.
const fakePem = (type, lines = 26) => [`-----BEGIN ${type}-----`, ...Array.from({ length: lines }, (_, i) => `MIIEpAIBAAKCAQEA${String(i).padStart(4, '0')}${'aB3dE5fG7hJ9'.repeat(4)}`.slice(0, 64)), 'Qx7Zk2==', `-----END ${type}-----`].join('\n');

test('logs-secrets: a private key is redacted whole, and the log stays valid JSON', async () => {
  const { secretsIn, scanLogs, redactLogs } = await import('../src/logsecrets.js');
  const logs = tmp('sh-pem-'), f = path.join(logs, 's.jsonl');
  const nested = JSON.stringify({ result: fakePem('EC PRIVATE KEY') }); // escaped twice once it is in the log
  const cut = fakePem('RSA PRIVATE KEY').split('\n').slice(0, 5).join('\n');
  fs.writeFileSync(f, ['RSA PRIVATE KEY', 'PRIVATE KEY', 'OPENSSH PRIVATE KEY', 'ENCRYPTED PRIVATE KEY', 'PGP PRIVATE KEY BLOCK'].map((t) => `before ${fakePem(t)} after`)
    .concat([fakePem('PRIVATE KEY', 110), fakePem('PRIVATE KEY').replace(/\n/g, '\r\n'), nested, cut]).map((c) => `${line({ type: 'user', message: { content: c } })}\n`).join(''));
  const old = Date.now() / 1000 - 3600; fs.utimesSync(f, old, old);
  const found = scanLogs({ roots: [logs] });
  assert.deepEqual(found.map((x) => x.kind), Array(9).fill('private-key'));
  redactLogs(found);
  const after = fs.readFileSync(f, 'utf8');
  assert.ok(!after.includes('MIIEpAIBAAKCAQEA'), 'no key material left');
  assert.ok(!after.includes('aB3dE5fG7hJ9'), 'no key material left');
  for (const l of after.trim().split('\n')) JSON.parse(l);
  assert.equal(JSON.parse(after.split('\n')[0]).message.content, 'before [redacted:private-key] after');
  // a header with no key is not a secret, and a match never runs from one JSON string into the next
  assert.equal(secretsIn('grep for -----BEGIN PRIVATE KEY----- in the repo').length, 0);
  assert.equal(secretsIn('-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----').length, 0);
  assert.equal(secretsIn(JSON.stringify({ a: '-----BEGIN PRIVATE KEY-----', b: 'Ab3dEf9hIjK1mNoP4qRsTuV7', c: '-----END PRIVATE KEY-----' })).length, 0);
});

test('logs-secrets: hex secrets, passwords in URLs and lowercase names; code and placeholders are left alone', async () => {
  const { secretsIn, scanLogs, redactLogs } = await import('../src/logsecrets.js');
  const kinds = (s) => secretsIn(s).map((x) => x.kind);
  const hex = '9f8e7d6c5b4a3928' + '1706f5e4d3c2b1a0', aws = 'wJalrXUtnFEMI7MDENG' + 'bPxRfiCYzzQQ112233445';
  assert.deepEqual(kinds(`DB_PASSWORD=${hex}`), ['assignment']);
  assert.deepEqual(kinds(`aws_secret_access_key = ${aws}`), ['assignment']);
  assert.deepEqual(kinds(`AWS_SECRET_ACCESS_KEY=${aws}`), ['assignment']);
  assert.deepEqual(kinds('postgres://admin:Sup3rS3cret@db.prod.internal:5432/app'), ['url-password']);
  assert.deepEqual(kinds('redis://:Sup3rS3cret@cache.internal:6379'), ['url-password']);
  for (const s of ['postgres://postgres:postgres@db:5432/app', 'postgres://app:hunter22@localhost:5432/app', 'postgres://user:password@host/db', 'postgres://u:${DB_PASS}@host/db', 'postgres://u:$DB_PASS@host/db',
    'https://user:hunter22@example.com/x', 'http://localhost:3000/@scope/pkg', 'https://registry.npmjs.org:443/@types/node',
    'const access_token = getAccessTokenForUser42X(req)', 'my_token = request.headers.authToken123X', 'input_tokens: 1234567890123456', 'DB_PASSWORD=process.env.DB_PASSWORD', 'API_TOKEN=some-long-branch-name-here'])
    assert.deepEqual(kinds(s), [], s);
  // redacting a URL must not touch the same word elsewhere in the log
  const logs = tmp('sh-url-'), f = path.join(logs, 's.jsonl');
  fs.writeFileSync(f, `${line({ content: 'postgres://app:messages@db.internal/app' })}\n${line({ messages: 'all messages kept' })}\n`);
  const old = Date.now() / 1000 - 3600; fs.utimesSync(f, old, old);
  redactLogs(scanLogs({ roots: [logs] }));
  assert.equal(fs.readFileSync(f, 'utf8'), `${line({ content: '[redacted:url-password]db.internal/app' })}\n${line({ messages: 'all messages kept' })}\n`);
});

test('logs-secrets: subagent logs, saved tool output and prompt history are searched too', async () => {
  const { agentFiles, scanLogs, redactLogs } = await import('../src/logsecrets.js');
  const home = tmp('sh-home-'), key = (c) => `sk-ant-api03-${c}b3dEf9hIjK1mNoP4qRsTuV7wXyZ0aBcD2eF`;
  const W = (f, s) => { fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true }); fs.writeFileSync(path.join(home, f), `${s}\n`); };
  W('.claude/projects/p/s1.jsonl', line({ content: key('A') }));
  W('.claude/projects/p/s1/subagents/agent-1.jsonl', line({ content: key('B') }));
  W('.claude/projects/p/s1/tool-results/out.txt', key('C'));
  W('.claude/projects/p/s1/tool-results/key.txt', `$ cat id_rsa\n${fakePem('RSA PRIVATE KEY')}\ndone`);
  W('.claude/history.jsonl', line({ display: key('D') }));
  W('.claude/projects/p/notes.txt', 'not a log');
  assert.equal(agentFiles(home).length, 5);
  const was = process.env.HOME; process.env.HOME = home;
  try {
    const found = scanLogs();
    assert.equal(new Set(found.map((x) => x.file)).size, 5);
    const pem = found.find((x) => x.kind === 'private-key');
    assert.equal(pem.line, 2, 'a key spread over many lines of a plain text file is found, at its first line');
    const f = path.join(home, '.claude/projects/p/s1/tool-results/key.txt'), old = Date.now() / 1000 - 3600; fs.utimesSync(f, old, old);
    redactLogs([pem]);
    assert.equal(fs.readFileSync(f, 'utf8'), '$ cat id_rsa\n[redacted:private-key]\ndone\n');
  } finally { process.env.HOME = was; }
});

test('brief: agents billing an API key are collected and shown', async () => {
  const { collectBrief, renderBrief } = await import('../src/brief.js');
  const mods = (over = {}) => ({
    usage: { scan: () => [], pace: () => ({ week: 1 }) }, stuck: { findStuck: () => [] }, snapshot: { agentRepos: () => [], pending: (x) => x }, tidy: { find: () => ({ bytes: 0 }) }, secrets: { scanLogs: () => [] },
    agents: { collect: () => ({ flagged: { billing: [{ kind: 'cron', agent: 'claude' }], shell: [{ file: '~/.zshrc', vars: ['ANTHROPIC_API_KEY'] }] } }) }, ...over });
  const r = renderBrief(await collectBrief({ mods: mods() }));
  assert.equal(r.needsYou, 1);
  assert.match(r.text, /^1 thing needs you\.[\s\S]*Billing an API key: 1 scheduled agent \(cron claude\); your shell exports ANTHROPIC_API_KEY/);
  const quiet = { collect: () => ({ flagged: { billing: [], shell: [] } }) };
  assert.match(renderBrief(await collectBrief({ mods: mods({ agents: quiet }) })).text, /^Nothing needs you\.\n/);
  // every check that breaks is named, and none of them reads as "all clear"
  const boom = () => { throw new Error('EACCES'); };
  const broken = renderBrief(await collectBrief({ mods: mods({ agents: { collect: boom }, stuck: { findStuck: boom }, snapshot: { agentRepos: () => [1], pending: boom }, usage: { scan: boom }, tidy: { find: boom }, secrets: { scanLogs: boom } }) })).text;
  assert.match(broken, /^Nothing needs you in the checks that ran; 6 could not run\./);
  for (const c of ['usage', 'stuck sessions', 'unsaved work', 'clutter', 'secrets in logs', 'agents billing an API key']) assert.ok(broken.includes(`${c} (EACCES)`), c);
});

test('brief: counts what needs a human; "Nothing needs you." when nothing does', async () => {
  const { renderBrief } = await import('../src/brief.js');
  assert.match(renderBrief({ usage: { week: 10, typicalWeek: 20 }, stuck: [], unsaved: [], tidy: { bytes: 0 }, secrets: [] }).text, /^Nothing needs you\.[\s\S]*Checked: usage, stuck sessions, unsaved work, clutter, secrets in logs\.$/);
  const r = renderBrief({ usage: { limitedNow: true, resetsAt: Date.now() + 3600e3 }, stuck: [{ project: 'shop', kind: 'tool', what: 'Bash: npm test' }], unsaved: [{ files: 3 }], tidy: { bytes: 5e9 }, secrets: [] }, ['saved 3 files in shop']);
  assert.equal(r.needsYou, 2);
  assert.match(r.text, /2 things need you[\s\S]*Done for you:\n  saved 3 files in shop[\s\S]*Waiting for you: shop \(Bash\)[\s\S]*5\.0 GB/);
});

test('snapshot: new files are capped (count and size) so build output cannot bloat the repo', async () => {
  const { snapshotOne } = await import('../src/snapshot.js');
  const d = repo();
  for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(d, `gen-${String(i).padStart(2, '0')}.txt`), 'x'.repeat(10 + i));
  fs.writeFileSync(path.join(d, 'a.txt'), 'changed\n');
  const r = snapshotOne(d, { maxNewFiles: 5 });
  assert.equal(r.skipped, 25);
  const files = git(d, 'ls-tree', '-r', '--name-only', r.commit).split('\n');
  assert.equal(files.filter((f) => f.startsWith('gen-')).length, 5);
  assert.equal(git(d, 'show', `${r.commit}:a.txt`), 'changed', 'tracked changes are always kept');
});
