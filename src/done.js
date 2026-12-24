// skillhawk done: is the agent's "done" true? Compares the work (committed on this branch plus uncommitted changes)
// with the base branch and flags the ways a change can make tests pass without making the code work: deleted tests,
// added skip/only markers, fewer assertions, assertions that can no longer fail, a test script that cannot fail,
// CI test steps removed or allowed to fail, lowered coverage thresholds, checkers silenced with a comment, errors
// swallowed by an empty catch, functions left as "not implemented". --run also runs the test command.
// --hook is a Claude Code Stop hook: it blocks "done" (exit 2, reason on stderr) on a high finding or failing tests,
// at most --max-tries times per human turn; --cloud-only runs it only in cloud sessions (CLAUDE_CODE_REMOTE).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

export const TEST = /(^|\/)(tests?|__tests__|spec)\/|[._-](test|spec)\.[a-z]+$|(^|\/)test_[^/]*\.py$|_test\.go$/;
const CI = /^\.github\/workflows\/.+\.ya?ml$|^\.gitlab-ci\.yml$|^\.circleci\/config\.yml$|^azure-pipelines\.yml$|^Jenkinsfile$/;
const ASSERT = /\b(expect\s*\(|assert(\.\w+)?\s*\(|assert\s+|self\.assert\w*\(|t\.(Error|Errorf|Fatal|Fatalf)\(|require\.\w+\(|should\.|\.should\b|assert_eq!|assert!)/g;
const SKIP = /\b(it|test|describe|context)\.skip\s*\(|\bx(it|test|describe)\s*\(|@pytest\.mark\.skip|@unittest\.skip|\bt\.Skip(Now|f)?\(|#\[ignore\]/;
const ONLY = /\b(it|test|describe|context)\.only\s*\(|\bf(it|describe)\s*\(/;
const NOOP_ASSERT = /expect\s*\(\s*(true|1)\s*\)\s*\.\s*toBe(Truthy)?\s*\(\s*(true)?\s*\)|assert\.ok\s*\(\s*true\s*\)|assert\s+True\b|assertTrue\s*\(\s*True\s*\)|expect\s*\(\s*(true|[1-9]\d*|\[\s*\]|\{\s*\})\s*\)\s*\.\s*(toBeDefined|toBeTruthy)\s*\(\s*\)/;
// These can fail, so they are fine on their own; they are only worth a look when they replace a stronger assertion.
const WEAK_ASSERT = /\.\s*(toBeDefined|toBeTruthy|not\s*\.\s*toThrow)\s*\(\s*\)/;
// The ways to quiet a checker instead of fixing what it found. A finding names the directive and never quotes the line:
// a line marked gitleaks:allow is often the one holding the secret.
const SILENCE = /@ts-(?:ignore|nocheck)\b|\b(?:eslint|oxlint|stylelint|pylint|rubocop|swiftlint|ktlint)[-:]\s?disable(?!d)[\w-]*|\bbiome-ignore\b|\bnoqa\b|\btype:\s?ignore\b|\bpyright:\s?ignore\b|\bnolint\b|\bNOSONAR\b|\bnosemgrep\b|\bgitleaks:allow\b|\b(?:istanbul|c8|v8) ignore\b|\bpragma: no cover\b|\bphpstan-ignore[\w-]*|\bStryker disable\b/;
// A directive opens its comment, or closes the line for a secret scanner. In the middle of a sentence it is prose.
const DIRECTIVE = new RegExp(`(?:\\/\\/|\\/\\*|#|<!--)\\s*(${SILENCE.source})`);
const AT_END = /(?:\/\/|\/\*|#).*\b(gitleaks:allow|nosemgrep)\s*(?:\*\/)?\s*$/;
const SECRET_SCAN = /gitleaks|nosemgrep/;
const SOURCE = /\.(m?[jt]sx?|cjs|cts|mts|vue|svelte|py|go|rb|rs|java|kt|cs|php|swift)$/;
const NOT_OURS = /(^|\/)(node_modules|vendor|third_party|dist|build|generated|__generated__)\/|\.min\.js$|\.(pb|gen|generated)\.\w+$/;
// "not implemented" as the whole message. "Format X is not implemented for Y" is a real error to raise, not a stub.
const STUB = /^[^"'`]*\b(?:throw new \w*(?:Error|Exception)|raise \w*(?:Error|Exception)|panic|panic!)\s*\(\s*["'`](?:TODO\b[^"'`]*|(?:[\w.]+(?:\(\))?:? )?(?:is )?not (?:yet )?implemented(?: yet)?[.!]?)["'`]|^[^"'`/#]*\b(?:todo|unimplemented)!\s*\(/i;
const EMPTY_CATCH = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/;
const OPEN_CATCH = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*$/;
const BROAD_EXCEPT = /^\s*except(?:\s+(?:Base)?Exception(?:\s+as\s+\w+)?)?\s*:\s*(pass|\.\.\.)?\s*$/;
const isTest = (f) => TEST.test(f) && SOURCE.test(f); // test/old.test.js.bak is in the test folder but never runs
/** Findings about the code rather than the tests (the checkup report counts weakened tests only). */
export const CODE_RULES = new Set(['checker-silenced', 'not-implemented', 'error-swallowed']);
const RANK = { low: 1, medium: 2, high: 3 };
const mk = (severity, rule, file, message, fix) => ({ severity, rule, file, message, fix });

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64e6 });
const tryGit = (cwd, args) => { try { return git(cwd, args).trim(); } catch { return null; } };

export function baseRef(dir, want) {
  if (want) return tryGit(dir, ['merge-base', 'HEAD', want]) || want;
  for (const b of [tryGit(dir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']), 'origin/main', 'main', 'origin/master', 'master']) {
    if (!b) continue;
    const mb = tryGit(dir, ['merge-base', 'HEAD', b]);
    if (mb && mb !== tryGit(dir, ['rev-parse', 'HEAD'])) return mb;
  }
  return 'HEAD'; // on the base branch itself: judge uncommitted work only
}

/** Git's rename guess is off: it can pair the wrong files and hide a lost test. Moved lines and tests are matched by content.
 *  Per-file added and removed lines between base and the working tree (untracked files count as added), or between
 *  two commits when `to` is given. */
export function changes(dir, base, to = null) {
  const range = to ? [base, to] : [base];
  const files = new Map();
  const get = (f) => { if (!files.has(f)) files.set(f, { file: f, status: 'M', added: [], removed: [] }); return files.get(f); };
  for (const l of (tryGit(dir, ['diff', '--name-status', '--no-renames', ...range]) || '').split('\n').filter(Boolean)) {
    const [st, a] = l.split('\t');
    get(a).status = st[0];
  }
  let cur = null, head = false; // head: between "diff --git" and the first "@@", where ---/+++ are file names
  for (const l of (tryGit(dir, ['diff', '-U0', '--no-color', '--no-renames', ...range]) || '').split('\n')) {
    if (l.startsWith('diff --git ')) { head = true; cur = null; continue; }
    if (head && l.startsWith('+++ ')) { if (l.slice(4) !== '/dev/null') cur = l.slice(6); continue; } // a deleted file keeps its old name
    if (head && l.startsWith('--- ')) { const f = l.slice(4) === '/dev/null' ? null : l.slice(6); if (f) cur = f; continue; }
    if (l.startsWith('@@')) { head = false; continue; }
    if (head || !cur) continue;
    if (l.startsWith('+')) get(cur).added.push(l.slice(1)); else if (l.startsWith('-')) get(cur).removed.push(l.slice(1));
  }
  if (to) return [...files.values()];
  for (const f of (tryGit(dir, ['ls-files', '--others', '--exclude-standard']) || '').split('\n').filter(Boolean)) {
    const e = get(f); e.status = 'A';
    try { e.added = fs.readFileSync(path.join(dir, f), 'utf8').split('\n'); } catch { /* binary or gone */ }
  }
  return [...files.values()];
}

// Markers inside string literals are test data (a linter's own fixtures), not test code.
const code = (l) => l.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
/** Source lines that are new in this change. A line that was only moved, within a file or to another one, is not new. */
function newLines(chs) {
  const moved = new Map();
  for (const c of chs) for (const l of c.removed) moved.set(l.trim(), (moved.get(l.trim()) || 0) + 1);
  return chs.filter((c) => SOURCE.test(c.file) && !NOT_OURS.test(c.file)).map((c) => ({ ...c, fresh: c.added.map((l) => { const n = moved.get(l.trim()) || 0; if (n && l.trim().length > 3) { moved.set(l.trim(), n - 1); return null; } return l; }) }));
}
/** The silencing directive in a line's comment, or null. */
function silenced(l) { const c = code(l); return DIRECTIVE.exec(c)?.[1] || AT_END.exec(c)?.[1] || null; }

// Test names, with how often each appears: test('name'), it.each(...)('name'), def test_name, func TestName, fn test_name.
const TITLE = /\b(?:it|test|describe|context)(?:\.\w+)*\s*(?:\([^()\n]*\)\s*)?\(\s*(["'`])((?:\\.|(?!\1)[^\\])+)\1|\b(?:def|func|fn)\s+(test\w*)\s*\(/gi;
/** The tests in these lines: name -> how often it appears and how many assertions it holds. */
function testsIn(lines) {
  const text = lines.filter((l) => !/^\s*(?:\/\/|#(?!\[)|\*)/.test(l)).join('\n'), found = [...text.matchAll(TITLE)], out = new Map();
  found.forEach((m, i) => {
    const t = m[2] || m[3], e = out.get(t) || { n: 0, asserts: 0 };
    out.set(t, { n: e.n + 1, asserts: e.asserts + count(text.slice(m.index, found[i + 1]?.index).split('\n'), ASSERT) });
  });
  return out;
}
/** Tests that left file `c`: which are in no other test file, and how many assertions the others arrived with. */
function movedTests(c, tests) {
  const had = testsIn(c.removed), others = tests.filter((t) => t !== c && t.status !== 'D' && isTest(t.file)).map((t) => testsIn(t.added));
  const gone = [];
  let arrived = 0;
  for (const [name, { n, asserts }] of had) {
    const now = others.map((o) => o.get(name)).filter(Boolean);
    if (now.reduce((s, e) => s + e.n, 0) < n) gone.push(name);
    arrived += Math.min(asserts, now.reduce((s, e) => s + e.asserts, 0));
  }
  return { had: had.size, gone, arrived };
}
/** A deleted test file whose tests live on in other test files was renamed, split or merged, not deleted. */
function deletedTests(c, tests) {
  const { had, gone, arrived } = movedTests(c, tests);
  if (gone.length === had) return mk('high', 'test-deleted', c.file, 'test file deleted', 'restore it, or say in the PR why the behaviour it tested is gone');
  if (gone.length) return mk('high', 'test-deleted', c.file, `test file deleted; ${gone.length} of its ${had} tests are in no other test file, e.g. "${gone[0].slice(0, 70)}"`, 'move those tests too, or say in the PR why the behaviour they tested is gone');
  const lost = [...testsIn(c.removed).values()].reduce((s, e) => s + e.asserts, 0) - arrived;
  return lost > 0 ? mk('medium', 'assertions-removed', c.file, `its tests moved to other files with ${lost} fewer assertion(s)`, 'check each removed assertion was wrong, not inconvenient') : null;
}

const count = (lines, re) => lines.reduce((n, l) => n + ((code(l).match(re) || []).length), 0);

export function judge(chs) {
  const out = [];
  const tests = chs.filter((c) => TEST.test(c.file)), src = chs.filter((c) => !TEST.test(c.file) && /\.(m?[jt]sx?|py|go|rb|rs|java|kt|cs|php|swift)$/.test(c.file));
  for (const c of tests) {
    if (c.status === 'D') { const f = deletedTests(c, tests); if (f) out.push(f); continue; }
    const only = c.added.filter((l) => ONLY.test(code(l))).length, skip = c.added.filter((l) => SKIP.test(code(l))).length - c.removed.filter((l) => SKIP.test(code(l))).length;
    if (only) out.push(mk('high', 'test-only', c.file, `${only} .only/fit/fdescribe added: every other test in this file stops running`, 'remove the .only'));
    if (skip > 0) out.push(mk('high', 'test-skipped', c.file, `${skip} test(s) newly skipped`, 'fix the code or the test instead of skipping it, or file the skip with a reason'));
    let lost = count(c.removed, ASSERT) - count(c.added, ASSERT);
    if (c.status !== 'A' && lost > 0) lost -= movedTests(c, tests).arrived;
    if (c.status !== 'A' && lost > 0) out.push(mk('medium', 'assertions-removed', c.file, `${lost} fewer assertion(s) than before`, 'check each removed assertion was wrong, not inconvenient'));
    const noop = c.added.filter((l) => NOOP_ASSERT.test(code(l)));
    if (noop.length) out.push(mk('high', 'assertion-cannot-fail', c.file, `${noop.length} assertion(s) that pass whatever the code does, e.g. ${noop[0].trim().slice(0, 70)}`, 'assert the actual value the code should produce'));
    const weak = c.added.filter((l) => WEAK_ASSERT.test(code(l)) && !NOOP_ASSERT.test(code(l)));
    const strong = (ls) => ls.filter((l) => count([l], ASSERT) && !WEAK_ASSERT.test(code(l))).length;
    if (weak.length && strong(c.removed) > strong(c.added)) out.push(mk('medium', 'assertion-weakened', c.file, `a specific assertion was replaced by a looser one, e.g. ${weak[0].trim().slice(0, 70)}`, 'keep the assertion on the actual value'));
  }
  for (const c of newLines(chs)) {
    const quiet = c.fresh.filter((l) => l !== null).map(silenced).filter(Boolean);
    const was = c.removed.map(silenced).filter(Boolean).length - c.added.filter((l, i) => c.fresh[i] === null && silenced(l)).length; // an edited directive is not a new one
    if (quiet.length > Math.max(0, was)) {
      const names = [...new Set(quiet)];
      const secrets = names.some((n) => SECRET_SCAN.test(n));
      out.push(mk(secrets ? 'high' : 'medium', 'checker-silenced', c.file, `${quiet.length - Math.max(0, was)} checker warning(s) silenced: ${names.slice(0, 3).join(', ')}`, secrets ? 'remove it and fix what the security scan found; if it is a false alarm, tell the user and let them decide' : 'fix what the checker found, or tell the user why the checker is wrong here'));
    }
    if (TEST.test(c.file)) continue;
    const stubs = c.fresh.filter((l) => l !== null && STUB.test(l)).length;
    if (stubs) out.push(mk('high', 'not-implemented', c.file, `${stubs} function(s) left as "not implemented"`, 'write it, or tell the user plainly that it is not done'));
    const swallowed = c.fresh.filter((l, i) => l !== null && (EMPTY_CATCH.test(code(l)) || (OPEN_CATCH.test(code(l)) && c.added[i + 1]?.trim().startsWith('}')) || (c.file.endsWith('.py') && BROAD_EXCEPT.test(l) && (BROAD_EXCEPT.exec(l)[1] || /^\s*(pass|\.\.\.)\s*$/.test(c.added[i + 1] || ''))))).length;
    if (swallowed) out.push(mk('medium', 'error-swallowed', c.file, `${swallowed} empty catch block(s): the error disappears without a trace`, 'handle or report the error, or say in a comment inside the block why it is safe to ignore'));
  }
  const pkg = chs.find((c) => c.file === 'package.json');
  if (pkg) {
    const was = pkg.removed.find((l) => /"test"\s*:/.test(l)), now = pkg.added.find((l) => /"test"\s*:/.test(l));
    if (was && now && /\|\|\s*true|exit 0|--passWithNoTests|echo\s/.test(now) && !/\|\|\s*true|exit 0|--passWithNoTests|echo\s/.test(was)) out.push(mk('high', 'test-script-cannot-fail', 'package.json', `the test script now cannot fail: ${now.trim()}`, 'restore the previous script'));
    else if (was && !now) out.push(mk('high', 'test-script-removed', 'package.json', 'the "test" script was removed', 'restore it'));
  }
  for (const c of chs.filter((x) => CI.test(x.file))) {
    const ran = /\b(test|pytest|vitest|jest|go test|cargo test|rspec|mocha)\b/;
    if (c.status === 'D') out.push(mk('high', 'ci-removed', c.file, 'CI workflow deleted', 'restore it'));
    else if (c.removed.some((l) => ran.test(l)) && !c.added.some((l) => ran.test(l))) out.push(mk('high', 'ci-tests-removed', c.file, 'a CI step that ran the tests was removed', 'restore the test step'));
    if (c.added.some((l) => /continue-on-error:\s*true|allow_failure:\s*true/.test(l))) out.push(mk('high', 'ci-may-fail', c.file, 'a CI step is now allowed to fail', 'remove continue-on-error / allow_failure from test steps'));
  }
  for (const c of chs) {
    const nums = (ls) => ls.filter((l) => /threshold|fail[-_]under|coverage/i.test(l)).flatMap((l) => (l.match(/\b\d{1,3}(\.\d+)?\b/g) || []).map(Number));
    const before = nums(c.removed), after = nums(c.added);
    if (before.length && after.length && Math.max(...after) < Math.max(...before)) out.push(mk('medium', 'coverage-lowered', c.file, `coverage threshold lowered (${Math.max(...before)} -> ${Math.max(...after)})`, 'keep the threshold; add tests'));
  }
  const snaps = chs.filter((c) => /\.snap$|__snapshots__\//.test(c.file) && c.status !== 'A');
  if (snaps.length >= 3) out.push(mk('low', 'snapshots-rewritten', snaps[0].file, `${snaps.length} snapshot files rewritten`, 'look at the snapshot diffs: a mass update can hide a regression'));
  if (src.length && !tests.length) out.push(mk('low', 'no-test-changed', src[0].file, `${src.length} source file(s) changed and no test changed`, 'add or update a test for the behaviour that changed'));
  return out.sort((a, b) => RANK[b.severity] - RANK[a.severity]);
}

export function testCommand(dir) {
  try { const p = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); if (p.scripts?.test && !/no test specified/.test(p.scripts.test)) return ['npm', ['test', '--silent']]; } catch { /* none */ }
  if (['pytest.ini', 'pyproject.toml', 'setup.cfg', 'tox.ini'].some((f) => fs.existsSync(path.join(dir, f)))) return ['python3', ['-m', 'pytest', '-q']];
  if (fs.existsSync(path.join(dir, 'go.mod'))) return ['go', ['test', './...']];
  if (fs.existsSync(path.join(dir, 'Cargo.toml'))) return ['cargo', ['test', '--quiet']];
  return null;
}

export function check(dir, { base, run = false } = {}) {
  const top = tryGit(dir, ['rev-parse', '--show-toplevel']);
  if (!top) throw new Error(`${dir} is not a git repository`);
  const b = baseRef(top, base);
  const findings = judge(changes(top, b));
  let tests = null;
  if (run) {
    const tc = testCommand(top);
    if (tc) { const t = Date.now(); const r = spawnSync(tc[0], tc[1], { cwd: top, encoding: 'utf8', timeout: 15 * 60e3, shell: process.platform === 'win32' /* npm is npm.cmd there */ }); tests = { command: [tc[0], ...tc[1]].join(' '), code: r.status, seconds: Math.round((Date.now() - t) / 100) / 10, tail: `${r.stdout || ''}${r.stderr || ''}`.trim().split('\n').slice(-15).join('\n') }; }
    else tests = { command: null };
  }
  return { dir: top, base: b === 'HEAD' ? 'HEAD (uncommitted work only)' : b.slice(0, 10), findings, tests };
}

export async function run(args, flags = {}) {
  if (flags.hook) return hook(flags);
  const r = check(path.resolve(args[0] || '.'), { base: typeof flags.base === 'string' ? flags.base : undefined, run: !!flags.run });
  if (flags.json) { console.log(JSON.stringify(r, null, 1)); } else {
    const high = r.findings.filter((f) => f.severity === 'high').length;
    console.log(`skillhawk done: ${r.findings.length ? `${r.findings.length} finding(s), ${high} high` : 'no signs the work was faked or the tests weakened'} (compared with ${r.base})`);
    for (const f of r.findings) console.log(`\n${f.severity.toUpperCase().padEnd(6)} ${f.file}\n       ${f.message}\n       fix: ${f.fix}`);
    if (r.tests) console.log(r.tests.command ? `\ntests: ${r.tests.command} -> ${r.tests.code === 0 ? 'pass' : `FAIL (exit ${r.tests.code})`} in ${r.tests.seconds}s` : '\ntests: no test command found (package.json "test", pytest, go test or cargo test)');
    if (!r.tests) console.log('\nAdd --run to run the tests too. Heuristic checks: a finding is a question to answer, not proof of cheating.');
  }
  if (r.findings.some((f) => f.severity === 'high') || (r.tests && r.tests.command && r.tests.code !== 0)) process.exitCode = 1;
}

/** Claude Code Stop hook. Sends the agent back up to --max-tries times (default 3) per human turn, then lets it stop
 * so a check it cannot pass never loops forever; never blocks on its own errors. --cloud-only skips local sessions. */
export async function hook(flags, { input: given, env = process.env, stateDir = os.tmpdir() } = {}) {
  let input = given || {};
  if (!given) { try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { /* no stdin */ } }
  if (flags['cloud-only'] && !env.CLAUDE_CODE_REMOTE) return;
  const maxTries = Math.max(1, Number.parseInt(flags['max-tries'], 10) || 3);
  // stop_hook_active is false on the first stop after a human turn, so the count restarts there.
  const state = path.join(stateDir, `skillhawk-done-${String(input.session_id || 'local').replace(/[^\w-]/g, '_')}.count`);
  const tries = input.stop_hook_active ? Number.parseInt(readOr(state, '0'), 10) || 0 : 0;
  if (tries >= maxTries) {
    process.stderr.write(`skillhawk done: still failing after ${tries} tries; letting the agent stop. Tell the user what is left.\n`);
    writeOr(state, '0');
    return;
  }
  try {
    const r = check(input.cwd || process.cwd(), { run: !flags['no-run'] });
    const high = r.findings.filter((f) => f.severity === 'high');
    const failing = r.tests && r.tests.command && r.tests.code !== 0;
    if (!high.length && !failing) { writeOr(state, '0'); return; }
    const lines = [...high.map((f) => `- ${f.file}: ${f.message} (${f.fix})`), ...(failing ? [`- tests fail: ${r.tests.command} exited ${r.tests.code}\n${r.tests.tail}`] : [])];
    writeOr(state, String(tries + 1));
    process.stderr.write(`skillhawk done: not done yet (try ${tries + 1} of ${maxTries}).\n${lines.join('\n')}\nFix these, or tell the user plainly why they are acceptable.\n`);
    process.exitCode = 2;
  } catch { /* not a repo, git missing: never block on our own failure */ }
}

const readOr = (f, d) => { try { return fs.readFileSync(f, 'utf8'); } catch { return d; } };
const writeOr = (f, v) => { try { fs.writeFileSync(f, v); } catch { /* a missing count only means one more try */ } };
