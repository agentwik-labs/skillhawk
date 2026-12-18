// skillhawk rules: audit the always-loaded agent rules files (CLAUDE.md, .claude/CLAUDE.md, AGENTS.md) for lines newer
// models no longer need. Every line costs context on every turn, so the bar is "Claude could not learn this from the
// code, and no tool enforces it". Read-only; rerun after a model change.
import fs from 'node:fs';
import path from 'node:path';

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

/** Findings for one rules file's text. */
export function auditRules(text, file = 'CLAUDE.md') {
  const out = [];
  const lines = String(text).split('\n');
  let fence = false, treeLines = 0, treeStart = 0, steps = 0, stepStart = 0;
  const flushTree = () => { if (treeLines >= 3) out.push(mk('medium', 'folder-tree', file, treeStart, `a ${treeLines}-line folder tree; Claude reads the layout from the repo itself, and the copy goes stale`, 'delete it; keep one line only for a folder whose purpose the code does not show')); treeLines = 0; };
  const flushSteps = () => { if (steps >= 5) out.push(mk('low', 'procedure', file, stepStart, `a ${steps}-step procedure loaded on every turn`, 'move it into a skill (.claude/skills/<name>/SKILL.md) that loads only when the task needs it')); steps = 0; };
  lines.forEach((raw, i) => {
    const n = i + 1, l = raw.trim();
    if (/^```/.test(l)) { if (fence) flushTree(); fence = !fence; return; }
    if (TREE.test(raw)) { if (!treeLines) treeStart = n; treeLines++; return; }
    if (!fence) flushTree();
    if (fence) return;
    const sm = STEP.exec(raw);
    if (sm) { if (!steps) stepStart = n; steps++; } else if (l && !/^\s{2,}/.test(raw)) flushSteps();
    if (!l || l.startsWith('#') || l.startsWith('<!--') || l.startsWith('@')) return;
    if (THINK.test(l)) out.push(mk('medium', 'think-prompt', file, n, `"${THINK.exec(l)[0]}" no longer changes how hard the model works`, 'delete it; set the effort level instead'));
    if (SHOUT.test(l)) out.push(mk('low', 'shouting', file, n, `"${SHOUT.exec(l)[0]}" in capitals; newer models follow plain rules and over-apply shouted ones`, 'write it plainly and say why; if it must never break, make it a deny rule, hook or CI check'));
    const lintable = LINTABLE.test(l) && /^[-*]\s/.test(l);
    if (lintable) out.push(mk('low', 'lintable', file, n, 'a style rule a formatter or linter can enforce', 'put it in the formatter/linter config and run that in a hook or CI; delete the line'));
    if (!lintable && /^[-*]\s/.test(l) && /\b(never|always|must|do not|don't)\b/i.test(l) && !WHY.test(l) && l.length < 120) out.push(mk('low', 'no-reason', file, n, 'a rule with no reason; without the why the model cannot tell when it applies', 'add the reason in a few words'));
  });
  flushTree(); flushSteps();
  return out;
}

export function scanRules(dir) {
  const read = [], findings = [];
  for (const f of FILES) {
    let text; try { text = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { continue; }
    read.push({ file: f, lines: text.split('\n').length });
    findings.push(...auditRules(text, f));
  }
  findings.sort((a, b) => RANK[b.severity] - RANK[a.severity] || a.file.localeCompare(b.file) || a.line - b.line);
  return { dir, read, findings };
}

export async function run(args, flags = {}) {
  const r = scanRules(path.resolve(args[0] || '.'));
  if (flags.json) return void console.log(JSON.stringify(r, null, 1));
  if (!r.read.length) return void console.log('No CLAUDE.md or AGENTS.md found here.');
  console.log(`skillhawk rules: ${r.findings.length ? `${r.findings.length} line(s) to cut or move` : 'nothing to cut'} in ${r.read.map((x) => `${x.file} (${x.lines} lines)`).join(', ')}`);
  for (const f of r.findings) console.log(`\n${f.severity.toUpperCase().padEnd(6)} ${f.file}:${f.line}\n       ${f.message}\n       fix: ${f.fix}`);
  console.log('\nKeep only what Claude cannot see in the code (test commands, why a rule exists). Rerun after a model change.');
  if (flags['fail-on'] && r.findings.some((f) => RANK[f.severity] >= RANK[flags['fail-on']])) process.exitCode = 1;
}
