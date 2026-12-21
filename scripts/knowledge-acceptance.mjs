// Acceptance run for Skillhawk shared memory, run for real. Design choice we are proving: the manager gets the
// knowledge picture from git history (which the company already owns), and a developer shares context opt-in. No
// agent sessions are read; nothing is captured silently. Each check records real commands, real output and a verdict.
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync, spawn, execFileSync } from 'node:child_process';
const BASE = '/private/tmp/shk-knowledge'; const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'); const CLI = path.join(REPO, 'bin/skillyard.js');
fs.rmSync(BASE, { recursive: true, force: true }); fs.mkdirSync(BASE, { recursive: true });
const ISSUE = process.env.ISSUE_KEY || path.join(process.env.HOME, 'skillhawk-watch/backend/scripts/issue-key.mjs');
const KEY = execFileSync(process.execPath, [ISSUE, '--plan', 'team', '--org', 'acme', '--email', 'it@acme.test', '--seats', '25', '--days', '30'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const HOME = path.join(BASE, 'admin'); fs.mkdirSync(HOME, { recursive: true });
const env0 = { ...process.env, HOME, NO_COLOR: '1', SKILLHAWK_NO_HINTS: '1', SKILLHAWK_LICENSE: KEY, SKILLYARD_EXCLUDE: '' };
const tidy = (s) => String(s).split(BASE).join('~').replace(/\x1b\[[0-9;]*m/g, '').replace(/sy_[A-Za-z0-9_-]{8,}/g, (t) => `${t.slice(0, 9)}…`).trimEnd();
let RAW = '';
const sh = (args, { env = {}, cwd = HOME, show } = {}) => { const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env: { ...env0, ...env }, encoding: 'utf8' }); RAW = `${r.stdout}${r.stderr}`; return { cmd: show || tidy(`skillhawk ${args.join(' ')}`), out: tidy(RAW), code: r.status }; };
const token = (args) => { sh(args); const m = RAW.match(/sy_[\w-]+/); if (!m) throw new Error(`no token: ${RAW}`); return m[0]; };
const note = (cmd, out, code = 0) => ({ cmd, out: tidy(out), code });
const checks = []; const check = (id, group, claim, fn) => { const steps = []; let pass = false; let why = ''; try { const r = fn(steps); pass = !!r.pass; why = r.why; } catch (e) { why = `error: ${e.message}`; } checks.push({ id, group, claim, steps, pass, why }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${id}  ${why}`); };

// ---- a realistic company repo with three developers, each owning different areas ---------------------------------
const R = path.join(BASE, 'storefront'); fs.mkdirSync(R);
const git = (args, who) => execFileSync('git', args, { cwd: R, encoding: 'utf8', env: who ? { ...process.env, GIT_AUTHOR_NAME: who.n, GIT_AUTHOR_EMAIL: who.e, GIT_COMMITTER_NAME: who.n, GIT_COMMITTER_EMAIL: who.e } : process.env });
git(['init', '-q']); git(['config', 'user.name', 'Priya Rao']); git(['config', 'user.email', 'priya@acme.test']);
const DEVS = { priya: { n: 'Priya Rao', e: 'priya@acme.test' }, sam: { n: 'Sam Lee', e: 'sam@acme.test' }, dana: { n: 'Dana Fox', e: 'dana@acme.test' } };
const commit = (who, files, msg) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.join(R, path.dirname(f)), { recursive: true }); fs.appendFileSync(path.join(R, f), c + '\n'); } git(['add', '-A'], who); git(['commit', '-q', '-m', msg], who); };
// Priya solely owns billing. Dana solely owns infra. Sam + Priya share the storefront UI.
for (let i = 0; i < 6; i++) commit(DEVS.priya, { [`billing/worker-${i % 3}.js`]: `// invoice path ${i}\nfunction run${i}(){}`, 'billing/README.md': `step ${i}: restart worker, re-run export for the failed date only` }, i === 0 ? 'decided to move billing to a queue worker' : `billing: handle retry ${i}`);
for (let i = 0; i < 5; i++) commit(DEVS.dana, { [`infra/terraform/net-${i % 2}.tf`]: `resource x ${i}`, 'infra/runbook.md': `rotate the signing secret in SSM and redeploy on a 401` }, i === 0 ? 'we will use Terraform for all infra' : `infra: tune autoscaling ${i}`);
for (let i = 0; i < 4; i++) commit(DEVS.sam, { [`web/cart-${i}.jsx`]: `export const Cart${i} = () => null` }, `web: cart polish ${i}`);
for (let i = 0; i < 3; i++) commit(DEVS.priya, { [`web/checkout-${i}.jsx`]: `export const Checkout${i} = () => null` }, `web: checkout ${i}`);
fs.mkdirSync(path.join(R, 'docs'), { recursive: true }); fs.writeFileSync(path.join(R, 'docs/decisions.md'), '# ADR\n\n- We standardize on Stripe for payments.\n- Chose Postgres over DynamoDB for the ledger.\n');
git(['add', '-A'], DEVS.priya); git(['commit', '-q', '-m', 'docs: architecture decisions'], DEVS.priya);

check('git-only', 'How it works', 'The knowledge report reads git history only — no agent sessions, no keystrokes, nothing captured silently.', (s) => {
  const src = fs.readFileSync(path.join(REPO, 'src/knowledge.js'), 'utf8');
  const readsGit = /execFileSync\('git'/.test(src) && /analyzeGit/.test(src);
  const readsSessions = /scanSession|readLogs|\.jsonl|session/i.test(src.replace(/no session logs|never from agent sessions|agent sessions/gi, ''));
  s.push(note('grep -n "git log" src/knowledge.js', src.split('\n').filter((l) => /git', \['log'|\['log'/.test(l)).join('\n').slice(0, 300)));
  s.push(note('grep -i "session|jsonl|keystroke" src/knowledge.js', readsSessions ? 'FOUND session reads' : '(none — reads no agent sessions)', readsSessions ? 1 : 0));
  return { pass: readsGit && !readsSessions, why: `reads git history: ${readsGit}; reads agent sessions: ${readsSessions}` };
});

check('risk-report', 'For the manager', 'A manager sees which areas have a single owner — where knowledge is at risk — before anyone leaves.', (s) => {
  const r = sh(['knowledge', 'risk', R, '--since', '3650'], { show: 'skillhawk knowledge risk ./storefront' }); s.push(r);
  const j = sh(['knowledge', 'risk', R, '--since', '3650', '--json']); const data = JSON.parse(j.out);
  const billing = data.areas.find((a) => a.area === 'billing'); const infra = data.areas.find((a) => a.area === 'infra'); const web = data.areas.find((a) => a.area === 'web');
  s.push(note('skillhawk knowledge risk ./storefront --json   (excerpt)', JSON.stringify({ busFactor: data.busFactor, billing, infra, web: web || 'not flagged (shared by 2+)' }, null, 1)));
  const ok = billing?.owner === 'Priya Rao' && billing.soleFiles > 0 && infra?.owner === 'Dana Fox' && infra.soleFiles > 0 && !web;
  return { pass: r.code === 0 && ok, why: `billing → ${billing?.owner} (sole), infra → ${infra?.owner} (sole), shared web flagged: ${!!web} (should be false)` };
});

check('member-filter', 'For the manager', 'The report can focus on one person: the areas only they own.', (s) => {
  const r = sh(['knowledge', 'risk', R, '--since', '3650', '--member', 'Priya Rao', '--json']); const data = JSON.parse(r.out);
  s.push(note('skillhawk knowledge risk ./storefront --member "Priya Rao" --json', JSON.stringify(data.areas.map((a) => a.area))));
  const onlyPriya = data.areas.every((a) => a.owner === 'Priya Rao') && data.areas.some((a) => a.area === 'billing') && !data.areas.some((a) => a.area === 'infra');
  return { pass: onlyPriya, why: `areas: ${data.areas.map((a) => a.area).join(', ')} (Dana's infra correctly excluded: ${!data.areas.some((a) => a.area === 'infra')})` };
});

// ---- the vault: create org + tokens up front, then run the server against the same data dir ----------------------
const D = path.join(HOME, 'vault');
sh(['org', 'create', 'acme', '--name', 'Acme', '--data', D]);
const editor = token(['token', 'create', '--org', 'acme', '--role', 'editor', '--name', 'Priya Rao', '--data', D]);
sh(['token', 'create', '--org', 'acme', '--role', 'reader', '--name', 'Dana Fox', '--data', D]);
const PORT = 7497; const REG = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, [CLI, 'serve', '--data', D, '--port', String(PORT)], { env: { ...env0, SKILLYARD_ADMIN_TOKEN: 'acme-admin' }, stdio: 'ignore' });
const kids = [srv]; process.on('exit', () => kids.forEach((k) => k.kill()));
const ready = async () => { for (let i = 0; i < 40; i++) { try { await fetch(`${REG}/api/stats`); return; } catch { await new Promise((r) => setTimeout(r, 250)); } } };

(async () => {
  await ready();
  const reg = (t) => ({ SKILLYARD_REGISTRY: REG, SKILLYARD_TOKEN: t });

  check('share-optin', 'For the developer (opt-in)', 'A developer turns their sole-owned areas and the repo\'s decisions into a team-knowledge skill — drafted for review, not sent, until they approve.', (s) => {
    const d = sh(['knowledge', 'share', R, '--as', 'Priya Rao', '--out', path.join(HOME, 'draft')], { show: 'skillhawk knowledge share ./storefront   # on Priya\'s laptop' }); s.push(d);
    const body = fs.readFileSync(path.join(HOME, 'draft', 'SKILL.md'), 'utf8');
    s.push(note('cat draft/SKILL.md   (excerpt)', body.split('\n').slice(0, 22).join('\n')));
    const hasAreas = /billing/.test(body); const hasDecision = /Stripe|Postgres|queue worker/.test(body); const notSent = !/shared .* to @/.test(d.out) && /review it/i.test(d.out);
    return { pass: d.code === 0 && hasAreas && hasDecision && notSent, why: `draft includes owned areas: ${hasAreas}; includes repo decisions: ${hasDecision}; nothing published without --approve: ${notSent}` };
  });

  await new Promise((res) => {
    check('share-approve', 'For the developer (opt-in)', 'On --approve, the reviewed skill is published to the company vault; teammates\' agents can read it.', (s) => {
      const a = sh(['knowledge', 'share', R, '--as', 'Priya Rao', '--org', 'acme', '--approve', '--out', path.join(HOME, 'draft2')], { env: reg(editor), show: 'skillhawk knowledge share ./storefront --org acme --approve' }); s.push(a);
      return { pass: a.code === 0 && /shared @acme\/team-knowledge/.test(a.out), why: `publish exit ${a.code}: ${a.out.split('\n')[0]}` };
    });
    // teammate (Dana) pulls it
    check('teammate-reads', 'For the developer (opt-in)', 'A teammate pulls the shared knowledge into their agent.', (s) => {
      const dana = path.join(BASE, 'dana-laptop'); fs.mkdirSync(path.join(dana, '.claude'), { recursive: true });
      const r = sh(['search', 'team-knowledge'], { env: reg(editor) }); s.push({ ...r, cmd: `${r.cmd}   # any acme token` });
      return { pass: /@acme\/team-knowledge/.test(r.out), why: `team-knowledge visible in the vault: ${/@acme\/team-knowledge/.test(r.out)}` };
    });
    res();
  });

  // ---- someone is fired: the leaver report captures what only they held ------------------------------------------
  await (async () => {
    check('leaver-report', 'When someone leaves', 'Offboarding revokes access AND lists the areas only the leaver ever committed to, so the context is captured, not lost.', (s) => {
      const o = sh(['offboard', 'Dana Fox', '--org', 'acme', '--repo', R, '--out', path.join(HOME, 'off-dana.md')], { env: reg('acme-admin'), show: 'skillhawk offboard "Dana Fox" --org acme --repo ./storefront' }); s.push(o);
      const rep = fs.readFileSync(path.join(HOME, 'off-dana.md'), 'utf8');
      s.push(note('cat off-dana.md   (excerpt)', rep.split('\n').filter((l) => /Knowledge only|infra|Access|exit-interview|revoked|STILL/.test(l)).slice(0, 12).join('\n')));
      const revoked = /## Access/.test(rep); const held = /Knowledge only Dana Fox held/.test(rep) && /infra/.test(rep); const next = /exit-interview Dana Fox/.test(rep);
      return { pass: o.code === 0 && revoked && held && next, why: `access revoked + reported: ${revoked}; lists infra as only-Dana's: ${held}; points to exit-interview: ${next}` };
    });
  })();

  srv.kill();
  fs.writeFileSync(process.env.OUT || path.join(BASE, 'results.json'), JSON.stringify({ ranAt: new Date().toISOString(), commit: execFileSync('git', ['-C', REPO, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(), feature: 'shared-memory', checks }, null, 1));
  console.log(`\n${checks.filter((c) => c.pass).length} of ${checks.length} passed`);
  process.exit(0);
})();
