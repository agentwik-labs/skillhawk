// skillhawk knowledge: keep a team's context when someone leaves, without watching anyone.
//
// Two honest sources, no session logs, no model, no silent capture:
//   1. git history (the company already owns it): who is the only person who has ever touched each area, so a
//      manager can see where knowledge is concentrated BEFORE that person leaves, and exactly what is at risk after.
//   2. opt-in sharing: a developer turns their own sole-owned areas and the decisions already written in the repo
//      into a team-knowledge skill they approve, published to the company vault. Nothing leaves the laptop unseen.
//
// Design note (owner rule: trust is the currency): we deliberately do NOT read a developer's agent sessions or
// keystrokes for the manager. The manager gets the risk picture from git, which is already theirs; the developer
// chooses what context to contribute. Silent, manager-only capture is employee monitoring; we don't do it.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { redact } from './studio/capture.js';

const DAY = 86400e3;
// files whose authorship says nothing about who holds knowledge
const IGNORE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|\.min\.|dist\/|build\/|vendor\/|node_modules\/|\.snap$|\.lock$)/;
const area = (file, depth = 2) => { const p = file.split('/'); return p.length <= depth ? path.dirname(file) || '.' : p.slice(0, depth).join('/'); };

/** Per-file authorship from git history. { file: { authors: Map<name,{commits,lines,last,email}>, last } }. No network, no model. */
export function analyzeGit(repo, { sinceDays = 540, run = (args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256e6 }) } = {}) {
  let out;
  const since = sinceDays ? [`--since=${sinceDays} days ago`] : [];
  try { out = run(['log', '--no-merges', ...since, '--format=%x1e%aN%x1f%aE%x1f%aI', '--numstat']); } catch { return { files: {}, commits: 0 }; }
  const files = {}; let commits = 0; let cur = null;
  for (const raw of out.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (line.startsWith('\x1e')) { const [name, email, time] = line.slice(1).split('\x1f'); cur = { name: name || email || 'unknown', email: email || '', time }; commits++; continue; }
    if (!cur || !line.trim()) continue;
    const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (!m) continue;
    let file = m[3];
    const ren = file.match(/^(.*)\{.* => (.*)\}(.*)$/); // a/{old => new}/c
    if (ren) file = `${ren[1]}${ren[2]}${ren[3]}`.replace(/\/\//g, '/');
    else if (file.includes(' => ')) file = file.split(' => ').pop();
    if (IGNORE.test(file)) continue;
    const lines = (m[1] === '-' ? 0 : +m[1]) + (m[2] === '-' ? 0 : +m[2]);
    const f = (files[file] ||= { authors: new Map(), last: cur.time });
    const a = f.authors.get(cur.name) || { commits: 0, lines: 0, last: cur.time, email: cur.email };
    a.commits++; a.lines += lines; if (cur.time > a.last) a.last = cur.time;
    f.authors.set(cur.name, a);
    if (cur.time > f.last) f.last = cur.time;
  }
  return { files, commits };
}

/** Dominant author of a file and their share of changed lines (0..1). */
function dominant(f) {
  let top = null; let total = 0;
  for (const [name, a] of f.authors) { total += a.lines || a.commits; if (!top || (a.lines || a.commits) > (top.a.lines || top.a.commits)) top = { name, a }; }
  return top ? { name: top.name, email: top.a.email, last: top.a.last, share: total ? (top.a.lines || top.a.commits) / total : 1, authors: f.authors.size } : null;
}

/**
 * Knowledge-risk summary for a repo. "At risk" = an area only one person has ever committed to (sole owner), or one
 * person wrote most of it (dominant >= share and few authors). Grouped by directory for a manager to read.
 */
export function riskReport(repo, { sinceDays = 540, share = 0.8, member = null, run } = {}) {
  const { files, commits } = analyzeGit(repo, { sinceDays, run });
  const names = Object.keys(files);
  // Group every file by area first; decide risk at the AREA level, so a directory with two owners is not flagged.
  const byArea = new Map();
  for (const file of names) {
    const f = files[file]; const d = dominant(f); if (!d) continue;
    const g = byArea.get(area(file)) || { area: area(file), owners: new Map(), files: 0, last: '' };
    g.files++; if (f.last > g.last) g.last = f.last;
    const o = g.owners.get(d.name) || { files: 0, sole: 0, last: '', email: d.email };
    o.files++; if (f.authors.size === 1) o.sole++; if (d.last > o.last) o.last = d.last; g.owners.set(d.name, o);
    byArea.set(area(file), g);
  }
  let areas = [];
  for (const g of byArea.values()) {
    const owner = [...g.owners.entries()].sort((a, b) => b[1].files - a[1].files)[0];
    const ownerShare = owner[1].files / g.files;
    // at risk only if the whole area has one owner, or one person is the dominant owner of most of it
    if (g.owners.size > 1 && ownerShare < share) continue;
    areas.push({ area: g.area, owner: owner[0], email: owner[1].email, files: g.files, soleFiles: owner[1].sole, ownerShare: Math.round(ownerShare * 100) / 100, last: g.last, otherOwners: g.owners.size - 1 });
  }
  areas.sort((a, b) => b.soleFiles - a.soleFiles || b.files - a.files);
  if (member) areas = areas.filter((a) => a.owner === member || a.email === member);
  // bus factor: fewest authors who together are the dominant author of > half the files
  const byAuthorFiles = new Map();
  for (const file of names) { const d = dominant(files[file]); if (!d) continue; byAuthorFiles.set(d.name, (byAuthorFiles.get(d.name) || 0) + 1); }
  const ranked = [...byAuthorFiles.values()].sort((a, b) => b - a);
  let acc = 0; let bus = 0; const half = names.length / 2;
  for (const n of ranked) { acc += n; bus++; if (acc > half) break; }
  return { repo: path.basename(path.resolve(repo)), commits, totalFiles: names.length, trackedAreas: areas.length, areas, busFactor: names.length ? bus : 0, authors: byAuthorFiles.size, window: sinceDays };
}

export function formatRisk(r) {
  const L = [`# Knowledge risk: ${r.repo}`, ''];
  if (!r.commits) { L.push('No git history found here (is this a git repository?).', ''); return `${L.join('\n')}\n`; }
  L.push(`From ${r.commits} commits over the last ${r.window} days: ${r.authors} author(s), ${r.totalFiles} tracked files.`, '');
  L.push(`**Bus factor ${r.busFactor}**: ${r.busFactor === 1 ? 'one person is the main author of most of this code. If they leave, context is at risk across the repo.' : `the ${r.busFactor} most prolific authors together own most of the code.`}`, '');
  if (!r.areas.length) { L.push('No single-owner areas: every part has been touched by more than one person. Good.', ''); return `${L.join('\n')}\n`; }
  L.push(`## ${r.areas.length} area(s) with a single owner`, '', 'If the owner leaves, the context for these is at risk. Capture it while they are here (see `skillhawk knowledge share`).', '');
  L.push('| Area | Owner | Files | Sole-owned | Last change |', '| --- | --- | --- | --- | --- |');
  for (const a of r.areas.slice(0, 40)) L.push(`| ${a.area} | ${a.owner} | ${a.files} | ${a.soleFiles} | ${a.last?.slice(0, 10) || ''} |`);
  L.push('', 'Sole-owned = only this person has ever committed to the file. This is from git history, which the company already owns; it reads no agent sessions.', '');
  return `${L.join('\n')}\n`;
}

/** Areas only `member` has ever touched (sole owner). Used by the offboarding report. */
export function soleOwned(repo, member, opts = {}) {
  const r = riskReport(repo, { ...opts, member });
  return r.areas.filter((a) => a.soleFiles > 0);
}

export async function knowledgeCmd(args, f) {
  const sub = args.shift();
  if (sub === 'risk') {
    const repo = args[0] || '.';
    const r = riskReport(repo, { sinceDays: f.since ? Number(f.since) : 540, share: f.share ? Number(f.share) : 0.8, member: (f.member && f.member !== true) ? f.member : null });
    if (f.json) return console.log(JSON.stringify(r, null, 2));
    const md = formatRisk(r);
    if (f.out && f.out !== true) { fs.writeFileSync(f.out, md); console.log(`wrote ${f.out} (${r.trackedAreas} single-owner area(s))`); } else process.stdout.write(md);
    return;
  }
  if (sub === 'share') return shareCmd(args, f);
  throw new Error('usage: skillhawk knowledge risk [repo] [--since days] [--member name] [--json] | knowledge share [repo] --org <org> [--approve] [--out dir]');
}

/**
 * Opt-in sharing. Proposes a team-knowledge skill from THIS developer's sole-owned areas plus the decisions already
 * written in the repo (docs, commit messages). The developer reviews it, then --approve publishes it to the vault.
 * Nothing is sent anywhere without --approve. No session logs are read.
 */
export async function shareCmd(args, f) {
  const repo = args[0] || '.';
  const me = (f.as && f.as !== true) ? f.as : currentGitUser(repo);
  if (!me) throw new Error('could not tell who you are from git; pass --as "Your Name"');
  const mine = soleOwned(repo, me);
  const decisions = repoDecisions(repo).slice(0, 12);
  if (!mine.length && !decisions.length) { console.log('Nothing to share: you have no sole-owned areas here and no decisions were found in the repo docs or commit messages.'); return; }
  const name = f.name && f.name !== true ? f.name : 'team-knowledge';
  const body = buildKnowledgeSkill(name, me, mine, decisions);
  const outDir = path.resolve((f.out && f.out !== true) ? f.out : path.join(repo, `.skillhawk-knowledge-${name}`));
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'SKILL.md'), body);
  fs.writeFileSync(path.join(outDir, 'skill.json'), `${JSON.stringify({ name, version: '1.0.0', title: 'Team knowledge', summary: `What ${me} knows about their areas`, category: 'engineering', visibility: 'private' }, null, 2)}\n`);
  console.log(`Drafted ${path.join(outDir, 'SKILL.md')} from ${mine.length} sole-owned area(s) and ${decisions.length} decision(s). Review it — it is redacted, but read it before sharing.`);
  if (!f.approve) { console.log(`\nTo contribute it to your team: skillhawk knowledge share ${repo} --org <org> --approve`); return; }
  if (!f.org) throw new Error('--approve needs --org <org>');
  const { RemoteRegistry, loadConfig } = await import('./client.js');
  const { readSkillDir } = await import('./skill.js');
  const r = await new RemoteRegistry(loadConfig()).publish(f.org, readSkillDir(outDir), 'private');
  console.log(`shared ${r.id}@1.0.0 to @${f.org} (private). Your teammates' agents can now read it; you can see exactly what you sent in ${outDir}.`);
}

function currentGitUser(repo) {
  try { return execFileSync('git', ['config', 'user.name'], { cwd: repo, encoding: 'utf8' }).trim() || null; } catch { return null; }
}

/** Decisions already written down in the repo: commit subjects that state a decision, and doc lines that do. Redacted. */
export function repoDecisions(repo, { run = (args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64e6 }) } = {}) {
  const RE = /\b(decided|decision|we will use|chose .* over|switched to|moved to|standardi[sz]e on|deprecat|replaced .* with)\b/i;
  const out = new Set();
  try { for (const s of run(['log', '--no-merges', '-n500', '--format=%s']).split('\n')) { const t = s.trim(); if (t.length > 12 && RE.test(t)) out.add(redact(t)); } } catch { /* no git */ }
  for (const doc of ['docs/decisions', 'docs/adr', 'ADR.md', 'DECISIONS.md', 'docs/architecture']) {
    const p = path.join(repo, doc); if (!fs.existsSync(p)) continue;
    const files = fs.statSync(p).isDirectory() ? fs.readdirSync(p).map((x) => path.join(p, x)) : [p];
    for (const file of files) { try { for (const l of fs.readFileSync(file, 'utf8').split('\n')) { const t = l.replace(/^#+\s*/, '').trim(); if (t.length > 12 && t.length < 200 && RE.test(t)) out.add(redact(t)); } } catch { /* skip */ } }
  }
  return [...out];
}

function buildKnowledgeSkill(name, me, areas, decisions) {
  const triggers = areas.slice(0, 5).map((a) => `how does ${a.area} work`);
  return [`---`, `name: ${name}`,
    `description: Team knowledge for areas owned by ${me}. Use when a task touches ${areas.slice(0, 4).map((a) => a.area).join(', ') || 'these systems'}, or when someone asks who owns or how to work on them.`,
    `---`, '',
    `# Team knowledge: ${me}`, '',
    'Captured with the owner\'s approval from git history and the repo\'s own decisions. Fill in the gaps marked TODO before relying on it.', '',
    '## Areas this person owns', '',
    areas.length ? '| Area | Files | Last change | What to know |' : '_No sole-owned areas._',
    ...(areas.length ? ['| --- | --- | --- | --- |', ...areas.map((a) => `| ${a.area} | ${a.files} | ${a.last?.slice(0, 10) || ''} | TODO: how it works, the traps, who to call |`)] : []),
    '', '## Decisions already on record', '',
    decisions.length ? decisions.map((d) => `- ${d}`).join('\n') : '_None found._',
    '', '## How to use', '',
    'When a task touches one of the areas above, read this first, then ask the owner only for what is still marked TODO.', '',
    '## Example', '', `Request: "I need to change ${areas[0]?.area || 'the billing worker'}." Answer: the area is listed above; follow the notes and the decisions on record, and confirm the TODO points with the owner.`, '',
  ].join('\n');
}
