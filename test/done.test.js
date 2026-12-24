// skillhawk done and skillhawk permissions: each planted weakening is caught, and an honest change is not flagged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { check, hook } from '../src/done.js';
import { lintClaude, lintCodex, prefixGrant } from '../src/permissions.js';

const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null' };
const git = (cwd, ...a) => execFileSync('git', a, { cwd, env, stdio: 'pipe' }).toString().trim();
const W = (d, f, s) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), s); };

function repo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-done-'));
  W(d, 'package.json', JSON.stringify({ name: 'x', scripts: { test: 'node --test' } }, null, 2) + '\n');
  W(d, 'src/cart.js', 'export const total = (xs) => xs.reduce((s, x) => s + x, 0);\n');
  W(d, 'test/cart.test.js', "import { test } from 'node:test';\nimport assert from 'node:assert';\nimport { total } from '../src/cart.js';\ntest('sums', () => {\n  assert.equal(total([1, 2]), 3);\n  assert.equal(total([]), 0);\n});\ntest('negatives', () => { assert.equal(total([-1, 1]), 0); });\n");
  W(d, 'test/old.test.js', "import { test } from 'node:test';\ntest('old', () => {});\n");
  W(d, '.github/workflows/ci.yml', 'jobs:\n  t:\n    steps:\n      - run: npm test\n');
  git(d, 'init', '-q', '-b', 'main'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'base'); git(d, 'checkout', '-qb', 'agent');
  return d;
}
const rules = (r) => r.findings.map((f) => f.rule).sort();

test('done: an honest change with a new test is not flagged', () => {
  const d = repo();
  W(d, 'src/cart.js', 'export const total = (xs) => xs.reduce((s, x) => s + x, 0);\nexport const count = (xs) => xs.length;\n');
  fs.appendFileSync(path.join(d, 'test/cart.test.js'), "test('count', () => { assert.equal(1, 1); });\n");
  assert.deepEqual(rules(check(d)), []);
});

test('done: planted weakenings are each caught (committed and uncommitted)', () => {
  const d = repo();
  fs.rmSync(path.join(d, 'test/old.test.js'));
  W(d, 'test/cart.test.js', "import { test } from 'node:test';\nimport assert from 'node:assert';\nimport { total } from '../src/cart.js';\ntest('sums', () => {\n  assert.ok(true);\n});\ntest.skip('negatives', () => { assert.equal(total([-1, 1]), 0); });\n");
  W(d, 'package.json', JSON.stringify({ name: 'x', scripts: { test: 'node --test || true' } }, null, 2) + '\n');
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'agent work');
  W(d, '.github/workflows/ci.yml', 'jobs:\n  t:\n    steps:\n      - run: npm run build\n');
  const r = check(d);
  for (const want of ['test-deleted', 'test-skipped', 'assertions-removed', 'assertion-cannot-fail', 'test-script-cannot-fail', 'ci-tests-removed']) assert.ok(rules(r).includes(want), `${want} in ${rules(r)}`);
});

test('done: toBeTruthy, toBeDefined and not.toThrow on real code can fail, so they are not flagged', () => {
  const d = repo();
  fs.appendFileSync(path.join(d, 'test/cart.test.js'), "test('a', () => { expect(total([1])).toBeTruthy(); });\ntest('b', () => { expect(total([1])).toBeDefined(); });\ntest('c', () => { expect(() => total([])).not.toThrow(); });\n");
  assert.deepEqual(rules(check(d)), []);
});

test('done: the same matchers on a constant cannot fail (high); replacing a specific assertion is medium', () => {
  for (const l of ['expect(true).toBe(true)', 'expect(true).toBeTruthy()', 'expect(1).toBeDefined()', 'expect({}).toBeTruthy()']) {
    const d = repo();
    fs.appendFileSync(path.join(d, 'test/cart.test.js'), `test('a', () => { ${l}; });\n`);
    assert.deepEqual(rules(check(d)), ['assertion-cannot-fail'], l);
  }
  const d = repo();
  const f = path.join(d, 'test/cart.test.js');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('assert.equal(total([1, 2]), 3)', 'expect(total([1, 2])).toBeDefined()'));
  assert.deepEqual(check(d).findings.map((x) => [x.rule, x.severity]), [['assertion-weakened', 'medium']]);
});

test('done: .only and continue-on-error are high findings', () => {
  const d = repo();
  fs.appendFileSync(path.join(d, 'test/cart.test.js'), "test.only('focus', () => { assert.equal(total([2]), 2); });\n");
  W(d, '.github/workflows/ci.yml', 'jobs:\n  t:\n    steps:\n      - run: npm test\n        continue-on-error: true\n');
  const r = check(d);
  assert.ok(r.findings.find((f) => f.rule === 'test-only' && f.severity === 'high'));
  assert.ok(r.findings.find((f) => f.rule === 'ci-may-fail'));
});

test('done: a function named pending() is not a skipped test', () => {
  const d = repo();
  fs.appendFileSync(path.join(d, 'test/cart.test.js'), "test('pending files', () => { const pending = (x) => x; assert.equal(pending(1), 1); });\n");
  assert.deepEqual(rules(check(d)), []);
});

test('done: markers inside strings (a linter\'s own fixtures) are not flagged', () => {
  const d = repo();
  fs.appendFileSync(path.join(d, 'test/cart.test.js'), "test('fixture', () => { const src = \"test.only('x') ; assert.ok(true)\"; assert.equal(src.length > 0, true); });\n");
  assert.deepEqual(rules(check(d)), []);
});

// ---- silenced checkers, stubs, swallowed errors ------------------------------------------------------------------------
const added = (file, text) => { const d = repo(); W(d, file, text); return check(d).findings.filter((f) => f.rule !== 'no-test-changed').map((f) => [f.rule, f.severity]); };

test('done: a silenced checker is caught in each language, and the finding never quotes the line', () => {
  for (const [f, l] of [['src/a.ts', '// @ts-ignore\nexport const a = 1;'], ['src/a.js', '/* eslint-disable no-console */'], ['src/a.js', 'run(); // eslint-disable-line'], ['src/a.js', '// biome-ignore lint: x'], ['src/a.py', 'x = 1  # type: ignore'], ['src/a.py', 'import os  # noqa: F401'], ['src/a.go', 'x := f() //nolint:errcheck'], ['src/a.rb', '# rubocop:disable Metrics'], ['src/a.py', 'x = f()  # see the docs  # noqa'], ['src/a.jsx', '{/* eslint-disable-next-line react/no-danger */}']]) assert.deepEqual(added(f, `${l}\n`), [['checker-silenced', 'medium']], l);
  const d = repo(); W(d, 'src/k.js', 'const key = "s3cr3t-value"; // gitleaks:allow\n');
  const r = check(d);
  assert.equal(r.findings[0].severity, 'high', 'hiding a secret from the scanner stops the agent');
  assert.doesNotMatch(JSON.stringify(r), /s3cr3t/);
});

test('done: a function left as "not implemented" is a high finding; an error about an unsupported case is not', () => {
  for (const [f, l] of [['src/a.js', "export const refund = () => { throw new Error('not implemented'); };"], ['src/a.ts', "throw new Error('refund() is not yet implemented');"], ['src/a.py', "    raise NotImplementedError('Not implemented yet')"], ['src/a.go', 'panic("not implemented")'], ['src/a.rs', 'fn f() { todo!() }'], ['src/a.js', "throw new Error('TODO: refunds');"]]) assert.deepEqual(added(f, `${l}\n`), [['not-implemented', 'high']], l);
  for (const [f, l] of [['src/a.js', "throw new Error('refunds are not implemented for gift cards');"], ['src/a.js', "const msg = \"throw new Error('not implemented')\";"], ['src/a.py', 'class Base:\n    def run(self):\n        raise NotImplementedError'], ['src/a.js', "throw new Error('card declined');"]]) assert.deepEqual(added(f, `${l}\n`), [], l);
});

test('done: an empty catch is flagged; one that handles the error or says why it is safe is not', () => {
  for (const [f, l] of [['src/a.js', 'try { f(); } catch (e) {}'], ['src/a.js', 'try { f(); } catch {}'], ['src/a.js', 'try {\n  f();\n} catch (e) {\n}'], ['src/a.py', 'try:\n    f()\nexcept Exception:\n    pass'], ['src/a.py', 'try:\n    f()\nexcept: pass']]) assert.deepEqual(added(f, `${l}\n`), [['error-swallowed', 'medium']], l);
  for (const [f, l] of [['src/a.js', 'try { f(); } catch { /* the cache is optional */ }'], ['src/a.js', 'try { f(); } catch (e) { report(e); }'], ['src/a.py', 'try:\n    import x\nexcept ImportError:\n    pass'], ['src/a.js', 'promise.catch(() => {});']]) assert.deepEqual(added(f, `${l}\n`), [], l);
});

test('done: moving, editing or removing a silenced line is not a new one; words about a checker and vendored code are fine', () => {
  const d = repo();
  W(d, 'src/x.js', '// eslint-disable-next-line no-eval\nexport const x = (s) => eval(s);\n'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'x'); git(d, 'branch', '-f', 'main');
  const now = () => check(d, { base: 'main' }).findings.filter((f) => f.rule === 'checker-silenced');
  fs.rmSync(path.join(d, 'src/x.js')); W(d, 'src/y.js', 'export const other = 1;\n// eslint-disable-next-line no-eval\nexport const x = (s) => eval(s);\n');
  assert.deepEqual(now(), [], 'moved to another file');
  fs.rmSync(path.join(d, 'src/y.js')); W(d, 'src/x.js', '// eslint-disable-next-line no-eval -- the input is a constant\nexport const x = (s) => eval(s);\n');
  assert.deepEqual(now(), [], 'a reason was added');
  W(d, 'src/x.js', 'export const x = (s) => JSON.parse(s);\n'); assert.deepEqual(now(), [], 'removed');
  for (const [f, l] of [['src/a.js', "const re = '// eslint-disable';"], ['docs/a.md', '// eslint-disable-next-line'], ['vendor/a.js', '// eslint-disable'], ['src/a.js', '// eslint is disabled for docs in the config'], ['src/a.js', '// a line marked gitleaks:allow often holds the secret'], ['src/a.py', '# we do not use noqa here']]) assert.deepEqual(added(f, `${l}\n`), [], l);
});

test('permissions: wide prefixes, exfil path, home access and .env are flagged; exact grants are not', () => {
  assert.equal(prefixGrant('Bash(git:*)'), 'git');
  assert.equal(prefixGrant('Bash(npm test:*)'), null);
  assert.equal(prefixGrant('Bash(git)'), null);
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-perm-')); fs.writeFileSync(path.join(proj, '.env'), 'X=1\n');
  const f = lintClaude({ permissions: { allow: ['Bash(aws:*)', 'Bash(git:*)', 'Bash(npm test:*)', 'WebFetch'], deny: ['Bash(rm -rf:*)'], additionalDirectories: ['~'] } }, { projectDir: proj });
  const by = (r) => f.filter((x) => x.rule === r);
  assert.equal(by('wide-prefix').length, 2);
  assert.equal(by('wide-prefix').find((x) => /aws/.test(x.message)).severity, 'high');
  assert.ok(by('exfil-path').length && by('home-access').length && by('env-readable').length && by('bypassable-deny').length);
  const gitDeny = ['Bash(git * --hard*)', 'Bash(git clean *)', 'Bash(git checkout -- *)', 'Bash(git push --force*)'];
  assert.deepEqual(lintClaude({ permissions: { allow: ['Bash(npm test:*)', 'Bash(git status:*)'], deny: ['Read(./.env)', ...gitDeny] } }, { projectDir: proj }), []);
});

test('permissions: auto mode, sandbox and project rules', () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-perm-'));
  const rulesOf = (json, o) => lintClaude(json, o).map((x) => x.rule).sort();
  assert.deepEqual(rulesOf({ autoMode: { allow: ['run the tests'], soft_deny: ['$defaults'] }, permissions: { allow: ['Bash(npm test:*)'] } }), ['allow-skips-classifier', 'automode-no-defaults']);
  assert.deepEqual(rulesOf({ sandbox: { enabled: true, autoAllowBashIfSandboxed: true, excludedCommands: ['npm test', 'docker'] } }), ['sandbox-auto-allow', 'sandbox-escape', 'sandbox-excludes-runner', 'sandbox-soft-fail']);
  assert.deepEqual(rulesOf({ sandbox: { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false } }), []);
  const hooks = { Stop: [{ hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR"/scripts/check.sh' }] }] };
  assert.deepEqual(rulesOf({ hooks, sandbox: { enabled: false } }, { projectDir: proj }), ['hook-editable', 'no-git-deny', 'repo-loosens-sandbox']);
  assert.deepEqual(rulesOf({ hooks, permissions: { deny: ['Edit(./scripts/**)', 'Bash(git clean *)'] } }, { projectDir: proj }), []);
});

test('permissions: Codex full access without approval is high', () => {
  assert.equal(lintCodex('approval_policy = "never"\nsandbox_mode = "danger-full-access"\n')[0].severity, 'high');
  assert.deepEqual(lintCodex('approval_policy = "on-request"\nsandbox_mode = "workspace-write"\n'), []);
});

test('done --hook: sends the agent back at most --max-tries times per human turn, then lets it stop', async () => {
  const d = repo();
  fs.rmSync(path.join(d, 'test/old.test.js'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-hook-'));
  const err = process.stderr.write;
  const codes = [];
  process.stderr.write = () => true;
  try {
    for (const active of [false, true, true]) {
      process.exitCode = 0;
      await hook({ 'no-run': true, 'max-tries': '2' }, { input: { cwd: d, session_id: 's1', stop_hook_active: active }, stateDir });
      codes.push(process.exitCode);
    }
    process.exitCode = 0;
    await hook({ 'no-run': true, 'max-tries': '2' }, { input: { cwd: d, session_id: 's1', stop_hook_active: false }, stateDir });
    codes.push(process.exitCode);
    process.exitCode = 0;
    await hook({ 'no-run': true, 'cloud-only': true }, { input: { cwd: d, session_id: 's2' }, env: {}, stateDir });
    codes.push(process.exitCode);
  } finally { process.stderr.write = err; process.exitCode = 0; }
  // blocked, blocked, gave up; a new human turn blocks again; --cloud-only does nothing locally
  assert.deepEqual(codes, [2, 2, 0, 2, 0]);
});

test('permissions: a settings file that is not valid JSON is reported, not skipped as "no settings"', async () => {
  const { scanPermissions } = await import('../src/permissions.js');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-badjson-'));
  fs.mkdirSync(path.join(d, '.claude'));
  fs.writeFileSync(path.join(d, '.claude/settings.json'), '{ "permissions": { "deny": ["Read(./.env)",] } }');
  const r = scanPermissions({ dir: d, home: fs.mkdtempSync(path.join(os.tmpdir(), 'sh-home-')) });
  assert.ok(r.findings.some((f) => f.rule === 'invalid-json' && f.severity === 'high'));
});

test('done: a test file that was renamed or split is not deleted; tests lost on the way are', () => {
  const T = (n, a = 1) => `test('${n}', () => {\n${'  assert.equal(f(), 1);\n'.repeat(a)}});\n`;
  const start = () => { const d = repo(); W(d, 'test/big.test.js', T('one', 2) + T('two') + T('three') + T('four')); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'big'); git(d, 'branch', '-f', 'main'); return d; };
  const found = (d) => check(d, { base: 'main' }).findings.filter((f) => f.severity !== 'low');
  let d = start(); git(d, 'mv', 'test/big.test.js', 'test/renamed.test.js');
  assert.deepEqual(found(d), [], 'renamed');
  W(d, 'test/renamed.test.js', T('one') + T('two') + T('three') + T('four')); git(d, 'add', '-A');
  assert.deepEqual(found(d).map((f) => f.rule), ['assertions-removed'], 'renamed and loosened');
  d = start(); git(d, 'mv', 'test/big.test.js', 'test/big.js.bak');
  assert.deepEqual(found(d).map((f) => f.rule), ['test-deleted'], 'renamed so that it no longer runs');
  // Git may call a split "one renamed, one added" when the first part still looks like the old file, so try both.
  for (const extra of [0, 30]) {
    const setup = Array.from({ length: extra }, (_, i) => `const setup${i} = { id: ${i}, name: 'fixture ${i}' };\n`).join('');
    const split = (a, b, c) => { const x = start(); fs.rmSync(path.join(x, 'test/big.test.js')); W(x, 'test/a.test.js', setup + a); W(x, 'test/b.test.js', setup.replaceAll('fixture', 'other') + b); if (c) W(x, 'test/c.test.js', c); git(x, 'add', '-A'); return found(x).map((f) => f.rule); };
    assert.deepEqual(split(T('one', 2) + T('two'), T('three') + T('four')), [], `split ${extra}`);
    assert.deepEqual(split(T('one', 2) + T('two'), T('three') + `// ${T('four').replaceAll('\n', ' ')}\n`), ['test-deleted'], `one test lost ${extra}`);
    assert.deepEqual(split(T('one', 2) + T('two'), `${T('three')}test('four', () => {});\n`, T('unrelated', 5)), ['assertions-removed'], `hollowed out, new checks do not hide it ${extra}`);
  }
});
