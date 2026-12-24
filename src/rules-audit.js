// skillhawk rules: audit the always-loaded agent rules files (CLAUDE.md, .claude/CLAUDE.md, AGENTS.md) for lines newer
// models no longer need. Every line costs context on every turn, so the bar is "Claude could not learn this from the
// code, and no tool enforces it". Read-only; rerun after a model change.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const FILES = ['CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md', 'CLAUDE.local.md'];
const RANK = { low: 1, medium: 2, high: 3 };
const mk = (severity, rule, file, line, message, fix) => ({ severity, rule, file, line, message, fix });

// Words a formatter or linter config can enforce better than prose.
const LINTABLE = /\b(indent(ation)?|spaces?|tabs?|single quotes?|double quotes?|semicolons?|trailing commas?|line length|max(imum)? line|camelCase|snake_case|kebab-case|PascalCase|import order|sort(ed)? imports)\b/i;
const SHOUT = /\b(IMPORTANT|CRITICAL|MUST|NEVER|ALWAYS|DO NOT|YOU MUST)\b/;
const THINK = /\b(think (hard|harder|deeply|carefully|step[- ]by[- ]step)|ultrathink|take a deep breath)\b/i;
const TREE = /^\s*([│├└]|[|`]--|\|\s+[├└])/;
const STEP = /^\s*(\d+)[.)]\s+\S/;
const WHY = /\b(because|so that|so |since|otherwise|to avoid|to keep|reason|why)\b/i;

// A dash after a rule usually introduces its reason ("Do not edit dist/ \u2014 it is build output"), and nobody needs to be
// told why secrets stay out of the repo.
const EXPLAINED = /\s[\u2014\u2013]\s|\.env\b|\b(secrets?|passwords?|credentials?|api keys?)\b/i;

/** Every file and folder in the repo, as paths; null when that cannot be read. */
function repoPaths(dir) {
  const r = spawnSync('git', ['ls-files', '-z'], { cwd: dir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout) return null;
  const all = new Set();
  for (const p of r.stdout.split('\0')) { let q = p; while (q && !all.has(q)) { all.add(q); q = q.includes('/') ? q.slice(0, q.lastIndexOf('/')) : ''; } }
  return all;
}

/** True when a drawn folder tree is an example of a layout, not a copy of this repo: most of what it names is not here. */
function exampleTree(treeLines, root, paths) {
  if (!paths) return false;
  const stack = [], entries = [];
  for (const raw of treeLines) {
    const m = /^([\s\u2502|]*)(?:[\u251c\u2514][\u2500-]*|[|`]--)\s*(\S+)/.exec(raw);
    if (!m) continue;
    const name = m[2].replace(/\/$/, '');
    while (stack.length && stack.at(-1).col >= m[1].length) stack.pop();
    stack.push({ col: m[1].length, name });
    if (/^[\w.@()[\]-]+$/.test(name) && !/^\.+$/.test(name)) entries.push(stack.map((x) => x.name).join('/'));
  }
  if (entries.length < 3) return false;
  const base = (root || '').replace(/^\.?\//, '').replace(/\/$/, '');
  // The tree may be drawn from the repo root, from the folder named above it, or from one package of a monorepo.
  const nested = new Set(); for (const p of paths) { let q = p; while (q.includes('/')) { q = q.slice(q.indexOf('/') + 1); nested.add(q); } }
  const here = entries.filter((e) => [e, base && `${base}/${e}`].some((p) => p && (paths.has(p) || (p.includes('/') && nested.has(p)))));
  return here.length < entries.length / 2;
}

/** Findings for one rules file's text. With the repo's paths, a folder tree that is only an example is left alone. */
export function auditRules(text, file = 'CLAUDE.md', paths = null) {
  const out = [];
  const lines = String(text).split('\n');
  let fence = false, treeLines = 0, treeStart = 0, steps = 0, stepStart = 0, labelled = 0;
  const flushTree = () => { if (treeLines >= 3 && !exampleTree(lines.slice(treeStart - 1, treeStart - 1 + treeLines), (lines[treeStart - 2] || '').trim().split(/\s/)[0], paths)) out.push(mk('medium', 'folder-tree', file, treeStart, `a ${treeLines}-line folder tree; Claude reads the layout from the repo itself, and the copy goes stale`, 'delete it; keep one line only for a folder whose purpose the code does not show')); treeLines = 0; };
  const flushSteps = () => { if (steps >= 5 && labelled < steps / 2) out.push(mk('low', 'procedure', file, stepStart, `a ${steps}-step procedure loaded on every turn`, 'move it into a skill (.claude/skills/<name>/SKILL.md) that loads only when the task needs it')); steps = 0; labelled = 0; };
  lines.forEach((raw, i) => {
    const n = i + 1, l = raw.trim();
    if (/^```/.test(l)) { if (fence) flushTree(); fence = !fence; return; }
    if (TREE.test(raw)) { if (!treeLines) treeStart = n; treeLines++; return; }
    if (!fence) flushTree();
    if (fence) return;
    const sm = STEP.exec(raw);
    if (sm) { if (!steps) stepStart = n; steps++; if (/^\s*\d+[.)]\s+\*\*/.test(raw)) labelled++; } else if (l && !/^\s{2,}/.test(raw)) flushSteps();
    if (!l || l.startsWith('#') || l.startsWith('<!--') || l.startsWith('@')) return;
    if (THINK.test(l)) out.push(mk('medium', 'think-prompt', file, n, `"${THINK.exec(l)[0]}" no longer changes how hard the model works`, 'delete it; set the effort level instead'));
    if (SHOUT.test(l)) out.push(mk('low', 'shouting', file, n, `"${SHOUT.exec(l)[0]}" in capitals; newer models follow plain rules and over-apply shouted ones`, 'write it plainly and say why; if it must never break, make it a deny rule, hook or CI check'));
    // The whole bullet, wrapped lines included: the reason is often on the next line.
    let rule = l;
    for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j]) && !/^\s*([-*]|\d+[.)])\s/.test(lines[j]); j++) rule += ` ${lines[j].trim()}`;
    const lintable = LINTABLE.test(l) && /^[-*]\s/.test(l);
    if (lintable) out.push(mk('low', 'lintable', file, n, 'a style rule a formatter or linter can enforce', 'put it in the formatter/linter config and run that in a hook or CI; delete the line'));
    if (!lintable && /^[-*]\s/.test(l) && /\b(never|always|must|do not|don't)\b/i.test(l) && !WHY.test(rule) && !EXPLAINED.test(rule) && rule.length < 120) out.push(mk('low', 'no-reason', file, n, 'a rule with no reason; without the why the model cannot tell when it applies', 'add the reason in a few words'));
  });
  flushTree(); flushSteps();
  return out;
}

// A path in backticks whose first folder is in the repo but which itself is not: the file moved and the rule did not.
const PATH_REF = /`((?:\.\/)?[A-Za-z0-9_.@-]+(?:\/[A-Za-z0-9_.@-]+)+\/?)`/g;
// A rule about something that must stay gone names a path that is rightly missing.
const GONE_ON_PURPOSE = /\b(never|do not|don't|no longer|removed|deleted|was moved|used to|instead of|generated|created?|will be|if (it )?exists|if present|installed package|source repository|for example|e\.g\.)\b/i;
const ignored = (dir, rel) => spawnSync('git', ['check-ignore', '-q', '--', rel], { cwd: dir, stdio: 'ignore' }).status === 0;

/** Findings for paths a rules file names that are no longer in the repo. Paths git ignores (build output) are skipped. */
export function missingPaths(text, file, dir) {
  const out = [], seen = new Set();
  let fence = false, top = [];
  try { top = fs.readdirSync(dir); } catch { return out; } // exact names: PostHog/posthog is a repository, not the posthog/ folder
  String(text).split('\n').forEach((raw, i) => {
    if (/^\s*```/.test(raw)) { fence = !fence; return; }
    if (fence || GONE_ON_PURPOSE.test(raw)) return;
    for (const m of raw.matchAll(PATH_REF)) {
      const rel = m[1].replace(/^\.\//, '').replace(/\/$/, '');
      const first = rel.split('/')[0];
      if (seen.has(rel) || /(^|\/)\.\.+(\/|$)|\.\.\./.test(rel) || /^https?$/.test(first)) continue; // ../x and docs/....md are not repo paths
      seen.add(rel);
      if (!top.includes(first) || fs.existsSync(path.join(dir, rel)) || ignored(dir, rel)) continue;
      out.push(mk('medium', 'missing-path', file, i + 1, `names ${m[1]}, which is not in the repo; a stale path sends the agent to the wrong place`, 'point it at where the code lives now, or delete the line'));
    }
  });
  return out;
}

export function scanRules(dir) {
  const read = [], findings = [], seen = new Set();
  const lineIn = new Map();
  let paths;
  for (const f of FILES) {
    let text; try { text = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { continue; }
    // CLAUDE.md is often a link to AGENTS.md: report the file once.
    const real = fs.realpathSync(path.join(dir, f));
    if (seen.has(real) || seen.has(text)) continue; // or an exact copy of it
    seen.add(real); seen.add(text);
    if (paths === undefined) paths = repoPaths(dir);
    read.push({ file: f, lines: text.split('\n').length });
    // Two files that share most of their lines: the same line is reported once, in the first file.
    const src = text.split('\n');
    for (const x of [...auditRules(text, f, paths), ...missingPaths(text, f, dir)]) {
      const key = `${x.rule}\0${src[x.line - 1].trim()}`;
      if (!lineIn.has(key)) lineIn.set(key, f);
      if (lineIn.get(key) === f) findings.push(x);
    }
  }
  findings.sort((a, b) => RANK[b.severity] - RANK[a.severity] || a.file.localeCompare(b.file) || a.line - b.line);
  return { dir, read, findings };
}

export async function run(args, flags = {}) {
  const r = scanRules(path.resolve(args[0] || '.'));
  if (flags.json) return void console.log(JSON.stringify(r, null, 1));
  if (!r.read.length) return void console.log('No CLAUDE.md or AGENTS.md found here.');
  console.log(`skillhawk rules: ${r.findings.length ? `${r.findings.length} line(s) to cut, move or fix` : 'nothing to cut'} in ${r.read.map((x) => `${x.file} (${x.lines} lines)`).join(', ')}`);
  for (const f of r.findings) console.log(`\n${f.severity.toUpperCase().padEnd(6)} ${f.file}:${f.line}\n       ${f.message}\n       fix: ${f.fix}`);
  console.log('\nKeep only what Claude cannot see in the code (test commands, why a rule exists). Rerun after a model change.');
  if (flags['fail-on'] && r.findings.some((f) => RANK[f.severity] >= RANK[flags['fail-on']])) process.exitCode = 1;
}
