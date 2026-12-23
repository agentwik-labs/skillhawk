// skillhawk checkup: every check on this machine, in one file a team can share. `checkup` writes the file;
// `checkup report a.json b.json` turns many of them into one HTML report. Nothing is sent anywhere.
//
// The file is made to leave the machine, so it is built from a fixed list of fields: counts, costs, model names, rule
// names, file locations, commit ids and fixes written by Skillhawk. Text from your own files (commands, prompts, rule
// text, code, secret values, commit messages) is never copied in. A last pass removes anything that still looks like a key.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DAY = 86400e3;
const r2 = (n) => Math.round(n * 100) / 100;
const VERSION = () => JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const git = (cwd, args) => { try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64e6 }).trim(); } catch { return null; } };
const by = (xs, f) => xs.reduce((a, x) => { const k = f(x); a[k] = (a[k] || 0) + 1; return a; }, {});
/** A model id as it appears in the logs, or a family label when the log holds something else (an ARN, a gateway URL). */
export function modelLabel(m) {
  const tail = String(m || '').split(/[/@]/).filter(Boolean).pop() || '';
  if (/^(?:[a-z]{2}\.)?(?:anthropic\.)?claude-[a-z0-9.-]{1,60}(?::\d{1,3})?$/i.test(tail) || /^(?:gpt|o\d|gemini|codex)[a-z0-9.-]{0,60}$/i.test(tail)) return tail;
  const m2 = /(fable|mythos|opus|sonnet|haiku)/i.exec(String(m || ''));
  return m2 ? `${m2[1].toLowerCase()} (other id)` : 'other model';
}
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

// What each rule means, in words that hold no text from the scanned file. A rule that is not here shows its id.
export const RULES = {
  'wide-prefix': 'A permission rule allows far more than its name suggests', 'bypass': 'Every agent action runs without asking', 'permission-bypass': 'Every agent action runs without asking',
  'exfil-path': 'The agent can read files and send them to any website', 'home-access': 'The agent can read and change the whole home folder or disk', 'env-readable': 'The agent can read .env files without asking',
  'local-committed': 'One person\'s permission settings are committed for everyone', 'invalid-json': 'A settings file is broken, so the agent ignores its rules', 'codex-full-access': 'Codex runs without its sandbox', 'codex-never-ask': 'Codex never asks before acting', 'codex-network': 'Codex commands can reach the internet',
  'broad-tool-grant': 'An agent or skill may run almost any command', 'mcp-inline-secret': 'A secret is written into a tool server\'s settings', 'mcp-remote-package': 'A tool server runs code straight from a URL', 'mcp-unpinned': 'A tool server can change version without notice',
  'mcp-plain-http': 'A tool server is reached without encryption', 'mcp-broad-root': 'A tool server can reach far beyond the project', 'mcp-auto-enable': 'Tool servers declared by a repo start without a prompt',
  'pipe-to-shell': 'Downloads and runs remote code in one step', 'fetch-and-exec': 'Downloads and runs remote code in one step', 'download-then-run': 'Runs a downloaded file without checking it', 'remote-package-run': 'Installs or runs code from a URL',
  'hook-network': 'A hook sends data over the network', 'hook-write-outside': 'A hook writes outside the repo', 'hook-destructive': 'A hook deletes broad paths', 'hook-sudo': 'A hook runs as administrator',
  'test-deleted': 'A test file was deleted', 'test-only': 'Other tests in the file stopped running (.only)', 'test-skipped': 'Tests were skipped', 'assertions-removed': 'Checks were removed from a test', 'assertion-cannot-fail': 'A test check can never fail',
  'assertion-weakened': 'A specific check was replaced by a looser one', 'test-script-cannot-fail': 'The test command can no longer fail', 'test-script-removed': 'The test command was removed', 'ci-removed': 'An automated build was deleted',
  'automode-no-defaults': 'An auto-mode list replaces the built-in safety rules instead of adding to them', 'repo-loosens-sandbox': 'A repo\'s own settings loosen the sandbox for everyone who opens it', 'sandbox-soft-fail': 'Commands run unprotected if the sandbox cannot start',
  'sandbox-escape': 'A command that fails in the sandbox can be retried outside it', 'sandbox-excludes-runner': 'A test or build runner is left outside the sandbox', 'hook-editable': 'The agent can edit the script that checks its own work',
  'ci-tests-removed': 'The automated build stopped running tests', 'ci-may-fail': 'A failing build step no longer blocks', 'coverage-lowered': 'The required test coverage was lowered',
};
const FIXES = {
  permission: 'Allow exact commands, keep the rest on "ask", and deny reads of .env files.',
  setup: 'Pin versions, use https, keep secrets in environment variables, and remove hooks nobody needs.',
  test: 'Look at the commit. Restore the test, or write down why the behaviour changed.',
};
// Settings in these folders are samples and test data, not what an agent here runs with. They are counted, not listed.
const SAMPLES = /(?:^|\/)(?:tests?|__tests__|spec|fixtures?|__fixtures__|examples?|samples?|testdata|vendor)\//i;
const PERMISSION_RULES = new Set(['wide-prefix', 'bypass', 'permission-bypass', 'exfil-path', 'home-access', 'env-readable', 'local-committed', 'invalid-json', 'codex-full-access', 'codex-never-ask', 'codex-network', 'broad-tool-grant', 'mcp-auto-enable']);

/** Tests weakened by recent commits: the `done` checks, run on each commit against its parent. */
export async function weakenedTests(repo, { days = 30, now = Date.now(), limit = 300 } = {}) {
  const { changes, judge, CODE_RULES } = await import('./done.js');
  const log = git(repo, ['log', '--no-merges', `--since=${new Date(now - days * DAY).toISOString()}`, '--format=%H %P', '-n', String(limit + 1)]);
  if (log === null) throw new Error('could not read the commit history');
  const commits = log.split('\n').filter(Boolean).map((l) => l.split(' ')).filter((c) => c.length > 1);
  const findings = [];
  for (const [sha, parent] of commits.slice(0, limit)) {
    for (const f of judge(changes(repo, parent, sha))) if (f.severity !== 'low' && !CODE_RULES.has(f.rule)) findings.push({ severity: f.severity, rule: f.rule, file: f.file, commit: sha.slice(0, 10) });
  }
  return { commits: Math.min(commits.length, limit), truncated: commits.length > limit, findings };
}

/** Everything for the file. `repos` defaults to the repos agents worked in during the period. Name repos to keep the
 *  rest of the machine out: cost then covers those repos only, and a key found elsewhere is counted without its place. */
export async function collect({ repos = null, days = 30, name = null, hideNames = false, now = Date.now(), policyFile = null } = {}) {
  const [tokens, secrets, agents, perms, secure, snapshot, chats] = await Promise.all(['tokens', 'logsecrets', 'agentwatch', 'permissions', 'secure', 'snapshot', 'review-chats'].map((m) => import(`./${m}.js`)));
  const failed = [];
  const safe = async (check, f, empty) => { try { return await f(); } catch (e) { failed.push({ check, code: e.code || e.name || 'Error' }); return empty; } };
  const home = os.homedir();
  const dirs = repos?.length ? [...new Set(repos.map((r) => { const t = git(path.resolve(r), ['rev-parse', '--show-toplevel']); if (!t) throw new Error(`${r} is not a git repository`); return t; }))]
    : await safe('repos', () => snapshot.agentRepos({ days, now }), []);
  // Names hidden with a salt made for this run, so nobody can recompute an alias from a guessed repo or file name.
  const salt = crypto.randomBytes(16).toString('hex');
  const alias = (kind, s, salted = true) => `${kind}-${hash(`${salted ? salt : ''}|${home}|${s}`).slice(0, 6)}`;
  const repoName = (s) => (hideNames ? alias('repo', s) : s);
  const fileName = (f, inRepo) => (hideNames ? alias('file', f) : inRepo ? f : f.replace(home, '~'));
  const labels = new Map();
  for (const d of dirs) { let l = path.basename(d); for (let i = 2; [...labels.values()].includes(l); i++) l = `${path.basename(d)}-${i}`; labels.set(d, l); }

  const named = !!repos?.length, bases = new Set(dirs.map((d) => path.basename(d)));
  const inside = (cwd) => dirs.some((d) => cwd === d || cwd.startsWith(d + path.sep));
  const logDirs = dirs.map((d) => path.join(home, '.claude', 'projects', d.replace(/[^A-Za-z0-9]/g, '-')));
  const excluded = chats.excluder([]);
  const t = await safe('cost', () => tokens.collect({ days, now, only: named ? (cwd, repo) => !!cwd && (inside(cwd) || bases.has(repo)) : null }), null);
  const found = (await safe('secrets', () => secrets.scanLogs({ since: now - days * DAY }), [])).filter((x) => !excluded(x.file));
  const place = (x) => (named && !logDirs.some((d) => x.file.startsWith(d + path.sep)) ? { kind: x.kind, file: '(outside the named repos)' } : { kind: x.kind, file: fileName(x.file), line: x.line });
  const a = await safe('billing', () => agents.collect({}, now), null);
  const workflows = await safe('billing', () => agents.findScheduled({ workflowDirs: dirs.map((d) => path.join(d, '.github', 'workflows')) }), []);
  const findings = new Map();
  const add = (repo, f) => { const k = `${repo}|${f.rule}|${f.file}|${f.line || ''}`; if (!findings.has(k)) findings.set(k, { kind: PERMISSION_RULES.has(f.rule) ? 'permission' : 'setup', severity: f.severity, rule: f.rule, repo, file: f.file, ...(f.line ? { line: f.line } : {}) }); };
  const testReports = [], unsaved = []; let inSamples = 0;
  for (const d of dirs.length ? dirs : [home]) {
    const label = dirs.length ? repoName(labels.get(d)) : null;
    await safe('permissions', () => { for (const f of perms.scanPermissions({ dir: d }).findings) if (f.severity !== 'low') { const own = /^~[/\\]\.(?:claude[/\\]settings\.json|codex[/\\]config\.toml)$/.test(f.file); const abs = f.file.replace(/^~/, home); add(own ? null : label, { ...f, file: own ? f.file : fileName(path.isAbsolute(abs) ? path.relative(d, abs) : f.file, true) }); } });
    if (!dirs.length) break;
    // Skill scripts and skill text are the skill scanner's job; here only what changes what an agent may do or reach.
    await safe('setup', () => { for (const f of secure.secureScan([d], { skills: false }).findings) { if (!RULES[f.rule] || f.rule === 'permission-bypass') continue; const rel = path.relative(d, path.resolve(f.file)); if (SAMPLES.test(rel.split(path.sep).join('/'))) { if (f.severity !== 'low' || f.confidence === 'possible') inSamples++; continue; } if (f.severity === 'low') continue; add(label, { ...f, file: fileName(rel, true) }); } });
    await safe('tests', async () => { const w = await weakenedTests(d, { days, now }); testReports.push({ repo: label, commits: w.commits, truncated: w.truncated, findings: w.findings.map((f) => ({ ...f, file: fileName(f.file, true), commit: hideNames ? alias('commit', f.commit) : f.commit })) }); });
    const p = snapshot.pending(d); if (p?.files) unsaved.push({ repo: label, files: p.files });
  }
  const merge = (rows) => [...rows.reduce((m, x) => { const o = m.get(x.model); if (o) { o.usd = r2(o.usd + x.usd); o.requests += x.requests; } else m.set(x.model, { ...x }); return m; }, new Map()).values()];
  const money = (rows, key, as = (x) => x) => rows.map((x) => ({ [key]: as(x[key]), usd: r2(x.cost), requests: x.turns }));
  const jobs = [...(a?.scheduled || []).filter((s) => s.kind !== 'github-actions'), ...workflows].map((s) => ({ kind: s.kind, agent: s.agent, bills: s.billing?.bills || 'unknown', keys: s.billing?.vars || [] }));
  const out = {
    skillhawkCheckup: 1, version: VERSION(), machine: name || alias('machine', os.hostname(), false), days, from: new Date(now - days * DAY).toISOString().slice(0, 10), to: new Date(now).toISOString().slice(0, 10),
    repos: dirs.map((d) => repoName(labels.get(d))),
    cost: t && { usd: r2(t.totals.cost), sessions: t.sessionsCounted, unattendedUsd: r2(t.headless.cost), byModel: merge(money(t.byModel, 'model', modelLabel)), byRepo: money(t.byRepo, 'repo', repoName), noPriceFor: [...new Set(t.unpricedModels.map(modelLabel))] },
    secrets: { found: found.length, different: new Set(found.map((x) => hash(x._value))).size, byKind: by(found, (x) => x.kind), places: [...new Map(found.map(place).map((x) => [`${x.file}|${x.kind}`, x])).values()].slice(0, 200) },
    billing: { jobs, shell: (a?.shell || []).map((s) => ({ file: s.file, keys: s.vars })) },
    rules: [...findings.values()], rulesInSampleFolders: inSamples,
    tests: testReports,
    unsaved, failed: [...new Map(failed.map((f) => [f.check, f])).values()],
  };
  if (policyFile) { const pol = await import('./policy.js'); out.policy = await safe('policy', () => pol.check(pol.loadPolicy(policyFile), { dirs, now }), null); }
  return scrub(out, secrets.secretsIn);
}

/** Last pass over every string: anything that still looks like a key is removed. */
export function scrub(x, secretsIn) {
  if (typeof x === 'string') return secretsIn(x).reduce((s, f) => s.split(f.value).join(`[removed:${f.kind}]`), x);
  if (Array.isArray(x)) return x.map((y) => scrub(y, secretsIn));
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, scrub(v, secretsIn)]));
  return x;
}

// ---- the report --------------------------------------------------------------------------------

const RANK = { high: 3, medium: 2 };
const SECRET_NAMES = { anthropic: 'Anthropic key', openai: 'OpenAI key', 'aws-access-key': 'AWS access key', github: 'GitHub token', slack: 'Slack token', stripe: 'Stripe key', google: 'Google key', 'private-key': 'Private key', 'url-password': 'Password in a connection address', assignment: 'Password or token' };
const CHECKS = { cost: 'cost', secrets: 'exposed keys', billing: 'who pays', permissions: 'agent permissions', setup: 'tool servers and hooks', tests: 'weakened tests', repos: 'which repos agents used' };

/** A checkup file comes from someone else's machine, so nothing in it is trusted: every field is rebuilt as a number
 *  within bounds, a short string, or one of a fixed set of words. Anything else is dropped. */
export function tidy(f) {
  if (f?.skillhawkCheckup !== 1) throw new Error('not a checkup file: make one with `skillhawk checkup`');
  const num = (x, max = 1e9) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(Math.max(x, 0), max) : 0);
  const str = (x, max = 300) => (typeof x === 'string' ? x.slice(0, max) : typeof x === 'number' ? String(x) : '');
  const arr = (x, max = 5000) => (Array.isArray(x) ? x.slice(0, max) : []);
  const one = (x, of) => (of.includes(x) ? x : of.at(-1));
  const day = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(x) ? x : '');
  const money = (rows, key) => arr(rows, 500).map((r) => ({ [key]: str(r?.[key]), usd: num(r?.usd), requests: num(r?.requests) }));
  const sev = ['high', 'medium'];
  return {
    skillhawkCheckup: 1, ...(f.sample === true ? { sample: true } : {}), version: str(f.version, 20), machine: str(f.machine, 80) || 'machine', days: num(f.days, 3660), from: day(f.from), to: day(f.to),
    repos: arr(f.repos, 500).map((r) => str(r)).filter(Boolean),
    cost: f.cost && typeof f.cost === 'object' ? { usd: num(f.cost.usd), sessions: num(f.cost.sessions), unattendedUsd: num(f.cost.unattendedUsd), byModel: money(f.cost.byModel, 'model'), byRepo: money(f.cost.byRepo, 'repo'), noPriceFor: arr(f.cost.noPriceFor, 50).map((m) => str(m, 80)) } : null,
    secrets: { found: num(f.secrets?.found, 1e5), different: num(f.secrets?.different, 1e5), byKind: Object.fromEntries(Object.entries(f.secrets?.byKind && typeof f.secrets.byKind === 'object' ? f.secrets.byKind : {}).slice(0, 30).map(([k, v]) => [str(k, 40), Math.floor(num(v, 1e5))])),
      places: arr(f.secrets?.places, 200).map((p) => ({ kind: str(p?.kind, 40), file: str(p?.file), ...(p?.line ? { line: num(p.line) } : {}) })) },
    billing: { jobs: arr(f.billing?.jobs, 500).map((j) => ({ kind: str(j?.kind, 30), agent: str(j?.agent, 30), bills: str(j?.bills, 20), keys: arr(j?.keys, 20).map((k) => str(k, 60)) })), shell: arr(f.billing?.shell, 50).map((s) => ({ file: str(s?.file), keys: arr(s?.keys, 20).map((k) => str(k, 60)) })) },
    rules: arr(f.rules).map((r) => ({ kind: one(r?.kind, ['permission', 'setup']), severity: one(r?.severity, sev), rule: str(r?.rule, 60), repo: r?.repo == null ? null : str(r.repo), file: str(r?.file), ...(r?.line ? { line: num(r.line) } : {}) })),
    rulesInSampleFolders: num(f.rulesInSampleFolders, 1e6),
    tests: arr(f.tests, 500).map((t) => ({ repo: str(t?.repo), commits: num(t?.commits, 1e6), truncated: t?.truncated === true, findings: arr(t?.findings).map((x) => ({ severity: one(x?.severity, sev), rule: str(x?.rule, 60), file: str(x?.file), commit: /^[0-9a-f]{7,40}$/.test(x?.commit) ? x.commit : '' })) })),
    unsaved: arr(f.unsaved, 500).map((u) => ({ repo: str(u?.repo), files: num(u?.files, 1e7) })),
    failed: arr(f.failed, 50).map((x) => ({ check: str(x?.check, 30), code: str(x?.code, 40) })),
    ...(f.policy && typeof f.policy === 'object' ? { policy: { policy: str(f.policy.policy, 80), hash: str(f.policy.hash, 20), compliant: f.policy.compliant === true, agents: arr(f.policy.agents, 20).map((a) => str(a, 30)), violations: arr(f.policy.violations, 100).map((x) => ({ agent: str(x?.agent, 30), rule: str(x?.rule, 40), where: str(x?.where), message: str(x?.message, 160) })) } } : {}),
  };
}

/** Many checkup files -> the numbers the report shows. */
export function combine(input) {
  const files = input.map(tidy);
  const names = files.map((f) => f.machine), twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice) throw new Error(`two files are both from "${twice}": keep the newest, or give machines different names with --name`);
  const sumBy = (rows, key) => { const o = new Map(); for (const r of rows) { const x = o.get(r[key]) || { [key]: r[key], usd: 0, requests: 0 }; x.usd += r.usd; x.requests += r.requests; o.set(r[key], x); } return [...o.values()].map((x) => ({ ...x, usd: r2(x.usd) })).sort((a, b) => b.usd - a.usd); };
  const costs = files.filter((f) => f.cost);
  const issues = new Map();
  const add = (key, base, machine, place) => { const x = issues.get(key) || { ...base, count: 0, machines: new Set(), places: [] }; x.count++; if (machine) x.machines.add(machine); if (place && !x.places.includes(place)) x.places.push(place); issues.set(key, x); };
  for (const f of files) {
    for (const [kind, n] of Object.entries(f.secrets.byKind)) for (let i = 0; i < n; i++) add(`secret:${kind}`, { group: 'Exposed keys', severity: 'high', title: `${SECRET_NAMES[kind] || kind} saved in agent logs`, fix: 'Replace the key with its provider first, then run skillhawk logs-secrets --redact.' }, f.machine);
    for (const s of f.secrets.places) { const x = issues.get(`secret:${s.kind}`); const p = `${f.machine}: ${s.file}${s.line ? `:${s.line}` : ''}`; if (x && !x.places.includes(p)) x.places.push(p); }
    for (const j of f.billing.jobs.filter((x) => x.bills === 'api-key')) add('bill:job', { group: 'Who pays', severity: 'medium', title: 'A scheduled agent is set to bill an API key, per token', fix: 'If it should use your plan, remove the key from that job. If not, set a spend limit on the key.' }, f.machine, `${f.machine}: ${j.kind}, ${j.agent} (${j.keys.join(', ')})`);
    for (const s of f.billing.shell) add('bill:shell', { group: 'Who pays', severity: 'medium', title: 'A shell sets an API key for every agent started from it', fix: 'Move the key out of the shell start-up file and into the one project that needs it.' }, f.machine, `${f.machine}: ${s.file} (${s.keys.join(', ')})`);
    for (const x of f.policy?.violations || []) add(`policy:${x.rule}:${x.agent}`, { group: 'Out of policy', severity: 'high', title: `${POLICY_NAMES[x.rule] || x.rule}${x.agent && x.agent !== 'any' ? ` (${x.agent})` : ''}`, fix: 'Reinstall the company policy with your MDM, or fix the setting on that machine.' }, f.machine, `${f.machine}: ${x.where}`);
    for (const r of f.rules) {
      const where = r.repo ? `${r.repo}: ${r.file}${r.line ? `:${r.line}` : ''}` : `${f.machine}: ${r.file}`;
      const x = issues.get(`rule:${r.rule}:${r.severity}`);
      if (x && r.repo && x.places.includes(where)) { x.machines.add(f.machine); continue; } // the same file in the same repo, seen from another machine
      add(`rule:${r.rule}:${r.severity}`, { group: r.kind === 'permission' ? 'Agent permissions' : 'Tool servers and hooks', severity: r.severity, title: RULES[r.rule] || r.rule, fix: FIXES[r.kind] }, f.machine, where);
    }
  }
  const first = [...issues.values()].filter((x) => x.group === 'Exposed keys');
  const tests = new Map();
  for (const f of files) for (const t of f.tests) for (const x of t.findings) tests.set(`${t.repo}|${x.commit}|${x.rule}|${x.file}`, { repo: t.repo, ...x });
  const list = [...issues.values()].map((x) => ({ ...x, machines: [...x.machines] })).sort((a, b) => RANK[b.severity] - RANK[a.severity] || b.count - a.count);
  // "Fix these first" shows all exposed keys as one job, so five key types do not push everything else off the list.
  const keys = first.length ? [{ ...first[0], title: 'Keys and passwords saved in agent logs', count: first.reduce((s, x) => s + x.count, 0) }] : [];
  return {
    top: [...keys, ...list.filter((x) => x.group !== 'Exposed keys')].slice(0, 6).map(({ severity, title, count, fix }) => ({ severity, title, count, fix })),
    sample: files.some((f) => f.sample), machines: names, from: files.map((f) => f.from).sort()[0], to: files.map((f) => f.to).sort().at(-1),
    days: [...new Set(files.map((f) => f.days))], versions: [...new Set(files.map((f) => f.version))], repos: [...new Set(files.flatMap((f) => f.repos))].sort(),
    cost: { machines: costs.length, usd: r2(costs.reduce((s, f) => s + f.cost.usd, 0)), unattendedUsd: r2(costs.reduce((s, f) => s + f.cost.unattendedUsd, 0)), byModel: sumBy(costs.flatMap((f) => f.cost.byModel), 'model'), byRepo: sumBy(costs.flatMap((f) => f.cost.byRepo), 'repo'), byMachine: costs.map((f) => ({ machine: f.machine, usd: f.cost.usd, requests: f.cost.byModel.reduce((s, m) => s + m.requests, 0) })).sort((a, b) => b.usd - a.usd), noPriceFor: [...new Set(costs.flatMap((f) => f.cost.noPriceFor))] },
    secretsFound: files.reduce((s, f) => s + f.secrets.found, 0), secretMachines: files.filter((f) => f.secrets.found).length,
    issues: list, tests: [...tests.values()].sort((a, b) => RANK[b.severity] - RANK[a.severity] || a.repo.localeCompare(b.repo)),
    commits: [...files.flatMap((f) => f.tests).reduce((m, t) => m.set(t.repo, Math.max(m.get(t.repo) || 0, t.commits)), new Map()).values()].reduce((s, n) => s + n, 0),
    truncated: [...new Set(files.flatMap((f) => f.tests).filter((t) => t.truncated).map((t) => t.repo))],
    unsaved: files.flatMap((f) => f.unsaved.map((u) => ({ machine: f.machine, ...u }))),
    inSamples: Math.max(0, ...files.map((f) => f.rulesInSampleFolders || 0)),
    failed: files.flatMap((f) => f.failed.map((x) => ({ machine: f.machine, ...x }))),
    policy: files.some((f) => f.policy) ? { checked: files.filter((f) => f.policy).length, out: files.filter((f) => f.policy && !f.policy.compliant).map((f) => f.machine), names: [...new Set(files.filter((f) => f.policy).map((f) => `${f.policy.policy} (${f.policy.hash})`))] } : null,
  };
}

const POLICY_NAMES = { 'policy-missing': 'The company agent policy is not installed for an agent', 'policy-changed': 'An agent\'s installed policy differs from the company one', 'bypass-mode': 'Agents run every action without asking', 'api-key-exported': 'A shell exports an API key the policy forbids', 'scheduled-agent-api-key': 'A scheduled agent bills an API key the policy forbids', 'mcp-not-allowed': 'A tool server that is not on the company list' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = (n) => `$${n.toLocaleString('en-US', n >= 100 ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const n = (x, one, many = `${one}s`) => `${x.toLocaleString('en-US')} ${x === 1 ? one : many}`;

export function renderHtml(r, { company = null, date = new Date().toLocaleDateString('en-CA') } = {}) {
  const table = (head, rows, nums = []) => `<div class="t"><table><thead><tr>${head.map((h, i) => `<th${nums.includes(i) ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((c, i) => `<td${nums.includes(i) ? ' class="n"' : ''}>${c?.html ?? esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const places = (xs, max = 8) => ({ html: xs.length ? `<ul>${xs.slice(0, max).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>${xs.length > max ? `<p class="m">and ${xs.length - max} more</p>` : ''}` : '' });
  const pill = (s) => ({ html: `<span class="p ${s}">${s === 'high' ? 'High' : 'Medium'}</span>` });
  const costSection = r.cost.machines ? `<h2>What the agents cost</h2>
    <p>${usd(r.cost.usd)} of Claude Code use at API list prices, ${esc(r.from)} to ${esc(r.to)}.${r.cost.unattendedUsd ? ` ${usd(r.cost.unattendedUsd)} of it ran from scripts, with nobody at the keyboard.` : ''} <b>This is an estimate, not your bill.</b> On a subscription plan you pay the plan price instead. Codex and other agents are not in this figure.${r.days.length > 1 ? ' Machines were checked over different periods, so do not compare them directly.' : ''}</p>
    ${r.cost.noPriceFor.length ? `<p class="w">No price on file for ${esc(r.cost.noPriceFor.join(', '))}, so that part may be wrong.</p>` : ''}
    <h3>By model</h3>${table(['Model', 'Cost', 'Requests'], r.cost.byModel.map((x) => [x.model, usd(x.usd), x.requests.toLocaleString('en-US')]), [1, 2])}
    <h3>By repo</h3>${table(['Repo', 'Cost', 'Requests'], r.cost.byRepo.slice(0, 15).map((x) => [x.repo, usd(x.usd), x.requests.toLocaleString('en-US')]), [1, 2])}
    <h3>By machine</h3>${table(['Machine', 'Cost', 'Requests'], r.cost.byMachine.map((x) => [x.machine, usd(x.usd), x.requests.toLocaleString('en-US')]), [1, 2])}` : '';
  const groups = [...new Set(r.issues.map((x) => x.group))].sort((x, y) => (y === 'Out of policy') - (x === 'Out of policy'));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>AI agent checkup${company ? `: ${esc(company)}` : ''}</title>
<style>
:root{color-scheme:light;--ink:#171717;--m:#595959;--l:#dedede;--r:#b3150f}
*{box-sizing:border-box}body{margin:0;background:#fff;color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:880px;margin:0 auto;padding:40px 20px 72px}h1{font-size:32px;line-height:1.15;margin:0 0 6px}h2{font-size:22px;margin:44px 0 8px}h3{font-size:16px;margin:24px 0 6px}
p{margin:0 0 12px;max-width:70ch}.m{color:var(--m);font-size:14px;margin:0}.w,.s{border-left:4px solid var(--r);padding:8px 12px;background:#fdf3f2}
.s{margin-bottom:24px}.k{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:20px;margin:28px 0 0;padding:0;list-style:none}.k b{display:block;font-size:30px;line-height:1.15;font-variant-numeric:tabular-nums}.k span{color:var(--m);font-size:14px}
.t{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:15px}th,td{text-align:left;vertical-align:top;padding:9px 14px 9px 0;border-bottom:1px solid var(--l)}th{font-size:13px;color:var(--m);font-weight:600}.n{text-align:right;font-variant-numeric:tabular-nums}
td ul{margin:0;padding-left:16px;font-size:13px;overflow-wrap:anywhere}.p{display:inline-block;font-size:13px;font-weight:600;white-space:nowrap}.p.high{color:var(--r)}.p.medium{color:#7a4a00}
@media print{main{padding:0}h2,h3{break-after:avoid}tr{break-inside:avoid}}
</style></head><body><main>
${r.sample ? '<p class="s"><b>Made-up example.</b> The company, machines, repos and numbers below are invented to show what the report looks like.</p>' : ''}
<h1>AI agent checkup${company ? `: ${esc(company)}` : ''}</h1>
<p class="m">${n(r.machines.length, 'machine')} and ${n(r.repos.length, 'repo')}, ${esc(r.from)} to ${esc(r.to)}. Made ${esc(date)} with Skillhawk ${esc(r.versions.join(', '))}.</p>
<ul class="k">${r.policy ? `<li><b>${r.policy.out.length} of ${r.policy.checked}</b><span>devices out of the company agent policy</span></li>` : ""}<li><b>${r.cost.machines ? usd(r.cost.usd) : 'n/a'}</b><span>agent use at list prices</span></li><li><b>${r.secretsFound}</b><span>keys or passwords in agent logs, on ${n(r.secretMachines, 'machine')}</span></li><li><b>${r.issues.filter((x) => x.severity === 'high' && x.group !== 'Exposed keys').reduce((s, x) => s + x.count, 0)}</b><span>high-risk settings</span></li><li><b>${r.tests.length}</b><span>test changes to look at</span></li></ul>
${r.failed.length ? `<p class="w" style="margin-top:28px"><b>Not everything could be checked.</b> ${r.failed.map((f) => `${esc(f.machine)}: ${esc(CHECKS[f.check] || f.check)}`).join('; ')}. Treat those as unknown, not as clear.</p>` : ''}
<h2>Fix these first</h2>
${r.issues.length ? table(['Risk', 'What', 'How many', 'Fix'], r.top.map((x) => [pill(x.severity), x.title, x.count, x.fix]), [2]) : '<p>No problems found in the checks that ran.</p>'}
${costSection}
${groups.map((g) => `<h2>${esc(g)}</h2>${table(['Risk', 'What', 'How many', 'Where'], r.issues.filter((x) => x.group === g).map((x) => [pill(x.severity), x.title, x.count, places(x.places)]), [2])}`).join('\n')}
<h2>Test changes to look at</h2>
${r.tests.length ? `<p>Commits that made tests weaker, from ${n(r.commits, 'commit')} checked. <b>Each is a question, not proof of a problem.</b> A person or an agent may have written the commit, and the change may have been right.</p>${table(['Risk', 'What', 'Repo', 'Commit', 'File'], r.tests.slice(0, 60).map((x) => [pill(x.severity), RULES[x.rule] || x.rule, x.repo, x.commit, x.file]))}${r.tests.length > 60 ? `<p class="m">and ${r.tests.length - 60} more</p>` : ''}` : `<p>No commit made tests weaker, from ${n(r.commits, 'commit')} checked.</p>`}
${r.truncated.length ? `<p class="w">Only the newest 300 commits were checked in ${esc(r.truncated.join(', '))}.</p>` : ''}
${r.inSamples ? `<p class="m" style="margin-top:28px">${n(r.inSamples, 'risky setting')} in test or example folders left out of this report.</p>` : ''}
${r.unsaved.length ? `<h2>Unsaved work</h2>${table(['Machine', 'Repo', 'Files not committed'], r.unsaved.map((u) => [u.machine, u.repo, u.files]), [2])}` : ''}
<h2>How this was made</h2>
<p>Each developer ran <code>skillhawk checkup</code> on their own machine and shared the file it wrote. The file holds counts, costs, file locations and commit ids. It does not hold keys, prompts or code. Checks look for known patterns, so they can miss a problem or flag something harmless. Keys in other places, such as source code, are not covered.</p>
</main></body></html>
`;
}

export async function run(args, flags = {}) {
  if (args[0] === 'report') {
    const files = args.slice(1);
    if (!files.length) throw new Error('usage: skillhawk checkup report <file.json...> [--for "Company"] [--out report.html]');
    const data = files.map((f) => { let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { throw new Error(`could not read ${f}: ${e.message.split('\n')[0]}`); } if (j?.skillhawkCheckup !== 1) throw new Error(`${f} is not a checkup file: make one with \`skillhawk checkup\``); return j; });
    const out = path.resolve(typeof flags.out === 'string' ? flags.out : 'skillhawk-report.html');
    fs.writeFileSync(out, renderHtml(combine(data), { company: typeof flags.for === 'string' ? flags.for : null }));
    return void console.log(`wrote ${out} from ${files.length} machine${files.length === 1 ? '' : 's'}`);
  }
  const days = flags.days === undefined ? 30 : Number(flags.days);
  if (!(days > 0)) throw new Error('--days must be a number above 0');
  if (typeof flags['hide-names'] === 'string') args = [flags['hide-names'], ...args]; // `--hide-names ~/dev/shop`
  const r = await collect({ repos: args, days, name: typeof flags.name === 'string' ? flags.name : null, hideNames: !!flags['hide-names'], policyFile: typeof flags.policy === 'string' ? flags.policy : null });
  const out = path.resolve(typeof flags.out === 'string' ? flags.out : `skillhawk-checkup-${r.machine.replace(/[^\w.-]+/g, '-')}.json`);
  fs.writeFileSync(out, `${JSON.stringify(r, null, 2)}\n`, { mode: 0o600 });
  const bad = r.rules.filter((x) => x.severity === 'high').length, tests = r.tests.reduce((s, t) => s + t.findings.length, 0);
  console.log([`skillhawk checkup: last ${days} days, ${r.repos.length} repo${r.repos.length === 1 ? '' : 's'}`,
    `  agent use      ${r.cost ? `$${r.cost.usd.toFixed(2)} at API list prices (an estimate, not a bill)` : 'could not check'}`,
    `  keys in logs   ${r.secrets.found}`, `  high-risk settings  ${bad}`, `  test changes to look at  ${tests}`,
    ...(r.failed.length ? [`  could not check: ${r.failed.map((f) => CHECKS[f.check] || f.check).join(', ')}`] : []), '',
    ...(r.policy ? [`  policy         ${r.policy.compliant ? `in policy (${r.policy.policy})` : `${r.policy.violations.length} problem(s) against ${r.policy.policy}`}`] : []),
    `wrote ${out}`, typeof flags.send === 'string' ? await send(flags.send, r) : 'Nothing was sent. The file has no keys, prompts or code in it; it does have repo and file names (--hide-names replaces them).', 'Read it before you share it.'].join('\n'));
}

/** Send a checkup file to the company's own Skillhawk server (Teams). The file has no keys, prompts or code in it. */
async function send(url, file) {
  const token = process.env.SKILLYARD_TOKEN || process.env.SKILLHAWK_TOKEN;
  if (!token) throw new Error('--send needs the device token your admin set up (SKILLHAWK_TOKEN)');
  if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url)) throw new Error('--send needs an https:// address');
  const res = await fetch(url.replace(/\/+$/, '') + (url.endsWith('/checkups') ? '' : '/checkups'), { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(file), signal: AbortSignal.timeout(20e3) });
  if (!res.ok) throw new Error(`the server refused the checkup: ${res.status} ${(await res.text()).slice(0, 120)}`);
  return `Sent to ${new URL(url).host}. The file has no keys, prompts or code in it.`;
}
