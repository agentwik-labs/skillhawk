// Token Saver: a compact, zero-dependency knowledge map of a repo and its skills, so agents query instead of
// reading many files. No model calls, no network. `--engine graphify` shells out to the graphify CLI if installed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseFrontmatter } from './skill.js';

const SKIP_DIRS = new Set(['.git', '.yarn', 'node_modules', '.skillyard', '__pycache__', '.venv', 'venv', 'dist', 'build', 'coverage', '.next', '.cache', 'graphify-out']);
const EXTS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.md']);
const MAX_BYTES = 400 * 1024;
export const MAX_FILES = 20000; // files kept in the map; when a repo has more, the lowest-priority files are dropped and reported
const WALK_LIMIT = 200000; // safety stop for the walk itself
const MAP_VERSION = 1;
export const DEFAULT_OUT = path.join('.skillyard', 'map');

const sha = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const rel = (root, p) => path.relative(root, p).split(path.sep).join('/');

const TEST_PATH = /(^|\/)(tests?|__tests__|spec|e2e)\/|[._-](test|spec)\.[a-z]+$|(^|\/)test_[^/]*\.py$|_test\.py$/;
const LOW_PATH = /(^|\/)(docs?|generated|__generated__|gen|vendor|third[_-]party|examples?|fixtures|attached_assets|public|static|assets)\//;
/** 0 = source (and skills), 1 = tests, 2 = generated, vendored, docs and other prose. Lower is kept first. */
export function priority(r) {
  if (path.posix.basename(r) === 'SKILL.md') return 0;
  if (r.endsWith('.md') || /\.d\.ts$|\.min\.js$/.test(r) || LOW_PATH.test(r)) return 2;
  return TEST_PATH.test(r) ? 1 : 0;
}

/** Every eligible file under root, alphabetical within each folder. walkStopped = true when WALK_LIMIT was hit. */
function walk(root) {
  const out = [], configs = [];
  let walkStopped = false;
  const go = (d) => {
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    ents.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of ents) {
      if (out.length >= WALK_LIMIT) { walkStopped = true; return; }
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) go(p); }
      else if (e.isFile() && EXTS.has(path.extname(e.name).toLowerCase())) out.push(p);
      else if (e.isFile() && (e.name === 'tsconfig.json' || e.name === 'jsconfig.json')) configs.push(p);
    }
  };
  go(root);
  return { files: out, walkStopped, configs };
}

/** { count, folders: { top-level folder: n }, reasons: { cap, size, walk } } for files left out of the map. */
function skippedReport(root, list) {
  const folders = {}, reasons = {};
  for (const [abs, why] of list) {
    const r = rel(root, abs); const top = r.includes('/') ? r.split('/')[0] : '.';
    folders[top] = (folders[top] || 0) + 1; reasons[why] = (reasons[why] || 0) + 1;
  }
  return { count: list.length, folders, reasons };
}

export function skippedLine(sk) {
  if (!sk || !sk.count) return '';
  const tops = Object.entries(sk.folders).sort((a, b) => b[1] - a[1]).map(([d, n]) => `${d === '.' ? '(root)' : `${d}/`} (${n})`).join(', ');
  const why = [sk.reasons.cap && `${sk.reasons.cap} over the ${MAX_FILES}-file cap (docs and generated files first)`, sk.reasons.size && `${sk.reasons.size} over ${MAX_BYTES / 1024} KB`, sk.reasons.walk && 'the walk stopped early'].filter(Boolean).join(', ');
  return `skipped ${sk.count} file${sk.count === 1 ? '' : 's'} (${why}): ${tops}`;
}

// ---- per-file extraction ----------------------------------------------------------------

function firstComment(text, lang) {
  const lines = text.split('\n').slice(0, 40);
  const got = [];
  if (lang === 'py') {
    const d = /^\s*(?:#![^\n]*\n)?\s*(?:"""|''')([\s\S]*?)(?:"""|''')/.exec(text);
    if (d) return d[1].trim().split(/\n\s*\n/)[0].replace(/\s+/g, ' ').slice(0, 160);
    for (const l of lines) { if (/^#!/.test(l)) continue; const m = /^#\s?(.*)/.exec(l); if (m) got.push(m[1]); else if (got.length || l.trim()) break; }
  } else {
    let inBlock = false;
    for (const l of lines) {
      const t = l.trim();
      if (!got.length && (!t || t.startsWith('#!') || /^['"]use strict['"];?$/.test(t))) continue;
      if (inBlock) { if (t.includes('*/')) break; got.push(t.replace(/^\*\s?/, '')); continue; }
      if (t.startsWith('/*')) { inBlock = !t.includes('*/'); got.push(t.replace(/^\/\*+\s?|\*\/$/g, '')); if (!inBlock) break; continue; }
      const m = /^\/\/\s?(.*)/.exec(t);
      if (m) got.push(m[1]); else break;
    }
  }
  return got.join(' ').replace(/\s+/g, ' ').trim().slice(0, 160);
}

function mdInfo(text) {
  const fm = parseFrontmatter(text);
  const body = fm.body;
  const offset = text.split('\n').length - body.split('\n').length;
  const headings = [];
  let fence = false;
  body.split('\n').forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const m = !fence && /^(#{1,4})\s+(.+?)\s*#*$/.exec(l);
    if (m) headings.push({ name: m[2], kind: `h${m[1].length}`, line: i + 1 + offset });
  });
  let summary = fm.data?.description || '';
  if (!summary) {
    const para = body.split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !p.startsWith('#') && !p.startsWith('|') && !p.startsWith('```') && !p.startsWith('<'));
    summary = para || '';
  }
  return { fm: fm.data, headings, summary: summary.replace(/\s+/g, ' ').slice(0, 160) };
}

function jsSymbols(text) {
  const syms = [];
  const imports = [];
  text.split('\n').forEach((l, i) => {
    let m;
    if ((m = /^export\s+(?:default\s+)?(?:async\s+)?(function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(l))) syms.push({ name: m[2], kind: m[1].startsWith('function') ? 'function' : m[1], line: i + 1, exported: true });
    else if ((m = /^(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/.exec(l))) syms.push({ name: m[1], kind: 'function', line: i + 1 });
    else if ((m = /^class\s+([A-Za-z_$][\w$]*)/.exec(l))) syms.push({ name: m[1], kind: 'class', line: i + 1 });
    else if ((m = /^const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/.exec(l))) syms.push({ name: m[1], kind: 'function', line: i + 1 });
    else if ((m = /^export\s*\{([^}]*)\}/.exec(l))) for (const n of m[1].split(',')) { const nm = n.trim().split(/\s+as\s+/).pop(); if (nm) syms.push({ name: nm, kind: 'export', line: i + 1, exported: true }); }
  });
  const typeOnly = jsTypeImports(text);
  return { syms, imports: jsImports(text), ...(typeOnly.length ? { typeImports: typeOnly } : {}) };
}

// Over the whole text, so `import {\n a,\n b\n} from "x"` is one import. The clause between the keyword and `from` may
// hold only names, braces, commas, `*`, `as`, `type` and comments, so a match cannot run into code or strings.
const IMPORT_RES = [
  /(?:^|[\n;])[ \t]*(?:import|export)\s+(?:type\s+)?[\w$\s{},*/]*?\bfrom\s*['"]([^'"\n]+)['"]/g,
  /(?:^|[\n;])[ \t]*import\s*['"]([^'"\n]+)['"]/g,
  /\b(?:require|import)\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
];
/** Specifiers imported only as types (import type / export type / every name marked type): no runtime dependency. */
export function jsTypeImports(text) {
  const kind = new Map(); // spec -> 'type' | 'value'
  const re = /(?:^|[\n;])[ \t]*(?:import|export)\s+((?:type\s+)?[\w$\s{},*/]*?)\bfrom\s*['"]([^'"\n]+)['"]/g;
  let m;
  while ((m = re.exec(text))) {
    const clause = m[1].trim();
    const names = /^\{([\s\S]*)\}$/.exec(clause)?.[1].split(',').map((x) => x.trim()).filter(Boolean);
    const typeOnly = /^type\b/.test(clause) || (names?.length > 0 && names.every((x) => /^type\s/.test(x)));
    if (!typeOnly) kind.set(m[2], 'value'); else if (!kind.has(m[2])) kind.set(m[2], 'type');
  }
  for (const r of IMPORT_RES.slice(1)) { r.lastIndex = 0; while ((m = r.exec(text))) kind.set(m[1], 'value'); }
  return [...kind].filter(([, k]) => k === 'type').map(([sp]) => sp);
}

export function jsImports(text) {
  const out = [];
  for (const re of IMPORT_RES) { re.lastIndex = 0; let m; while ((m = re.exec(text))) out.push(m[1]); }
  return [...new Set(out)];
}

function pySymbols(text) {
  const syms = [];
  const imports = [];
  text.split('\n').forEach((l, i) => {
    let m;
    if ((m = /^(?:async\s+)?def\s+(\w+)/.exec(l))) syms.push({ name: m[1], kind: 'function', line: i + 1 });
    else if ((m = /^class\s+(\w+)/.exec(l))) syms.push({ name: m[1], kind: 'class', line: i + 1 });
    else if ((m = /^from\s+([.\w]+)\s+import\s/.exec(l))) imports.push(m[1]);
    else if ((m = /^import\s+([\w., ]+)/.exec(l))) for (const n of m[1].split(',')) imports.push(n.trim().split(/\s+as\s+/)[0]);
  });
  return { syms, imports };
}

function extract(abs, relPath, text) {
  const ext = path.extname(relPath).toLowerCase();
  if (ext === '.md') {
    const md = mdInfo(text);
    const isSkill = path.basename(relPath) === 'SKILL.md';
    const f = { lang: 'md', summary: md.summary, symbols: md.headings, imports: [] };
    if (isSkill) f.skill = { name: String(md.fm?.name || path.basename(path.dirname(abs))), description: String(md.fm?.description || md.summary) };
    return f;
  }
  const lang = ext === '.py' ? 'py' : 'js';
  const { syms, imports, typeImports } = lang === 'py' ? pySymbols(text) : jsSymbols(text);
  const seen = new Set();
  const symbols = syms.filter((s) => { const k = `${s.name}:${s.line}`; if (seen.has(k)) return false; seen.add(k); return true; });
  return { lang, summary: firstComment(text, lang), symbols, imports, ...(typeImports ? { typeImports } : {}) };
}

// ---- tsconfig paths ---------------------------------------------------------------------------------

/** JSON with comments and trailing commas, as tsconfig allows. */
export function parseJsonc(text) {
  let o = '', i = 0, str = false;
  while (i < text.length) {
    const c = text[i];
    if (str) { o += c; if (c === '\\') { o += text[i + 1] || ''; i += 2; continue; } if (c === '"') str = false; i++; continue; }
    if (c === '"') { str = true; o += c; i++; continue; }
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? text.length : e + 2; continue; }
    o += c; i++;
  }
  return JSON.parse(o.replace(/,(\s*[}\]])/g, '$1'));
}

/** { paths, base } for one tsconfig, following "extends" (relative files and packages in node_modules). */
export function readTsconfig(file, seen = new Set()) {
  if (seen.has(file) || seen.size > 10) return {};
  seen.add(file);
  let cfg;
  try { cfg = parseJsonc(fs.readFileSync(file, 'utf8')); } catch { return {}; }
  const dir = path.dirname(file);
  let out = {};
  for (const ext of [].concat(cfg.extends || [])) {
    const cands = ext.startsWith('.') || path.isAbsolute(ext) ? [path.resolve(dir, ext)] : (() => { const c = []; for (let d = dir; ; d = path.dirname(d)) { c.push(path.join(d, 'node_modules', ext)); if (path.dirname(d) === d) break; } return c; })();
    const hit = cands.flatMap((c) => [c, `${c}.json`, path.join(c, 'tsconfig.json')]).find((c) => { try { return fs.statSync(c).isFile(); } catch { return false; } });
    if (hit) out = { ...out, ...readTsconfig(hit, seen) };
  }
  const co = cfg.compilerOptions || {};
  if (co.baseUrl) out.baseUrl = path.resolve(dir, co.baseUrl);
  if (co.paths) { out.paths = co.paths; out.pathsDir = dir; }
  // paths resolve against baseUrl when set, else against the tsconfig that declared them
  if (out.paths) out.base = out.baseUrl || out.pathsDir;
  return out;
}

/** Aliases per folder: [{ dir (repo-relative), paths, base (repo-relative) }], deepest folder first. */
function loadAliases(root, configs) {
  return configs.map((f) => ({ f, c: readTsconfig(f) })).map(({ f, c }) => ({ dir: rel(root, path.dirname(f)), paths: c.paths || null, base: c.base ? rel(root, c.base) : null }))
    .sort((a, b) => b.dir.split('/').length - a.dir.split('/').length || b.dir.length - a.dir.length);
}

const JS_EXT = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.mjs'];
function tryJs(files, base) {
  for (const e of JS_EXT) if (files.has(base + e)) return base + e;
  for (const [js, ts] of [['.js', '.ts'], ['.js', '.tsx'], ['.jsx', '.tsx'], ['.mjs', '.mts'], ['.cjs', '.cts']]) if (base.endsWith(js) && files.has(base.slice(0, -js.length) + ts)) return base.slice(0, -js.length) + ts;
  return null;
}

/** The nearest tsconfig to a file decides its aliases (as TypeScript does); the longest matching pattern wins. */
function resolveAlias(files, aliases, from, spec) {
  const cfg = aliases.find((a) => a.dir === '' || a.dir === '.' || from === a.dir || from.startsWith(`${a.dir}/`));
  if (!cfg?.paths) return null;
  let best = null;
  for (const [pat, targets] of Object.entries(cfg.paths)) {
    const star = pat.indexOf('*');
    let rest = null;
    if (star < 0) { if (spec === pat) rest = ''; } else if (spec.startsWith(pat.slice(0, star)) && spec.endsWith(pat.slice(star + 1)) && spec.length >= pat.length - 1) rest = spec.slice(star, spec.length - (pat.length - star - 1));
    if (rest !== null && (!best || pat.length > best.pat.length)) best = { pat, targets, rest };
  }
  if (!best) return null;
  for (const t of [].concat(best.targets)) {
    const hit = tryJs(files, path.posix.normalize(path.posix.join(cfg.base === '.' ? '' : cfg.base, t.replace('*', best.rest))).replace(/^\.\//, ''));
    if (hit) return hit;
  }
  return null;
}

function resolveImport(files, from, spec, lang, aliases = []) {
  const dir = path.posix.dirname(from);
  let base;
  if (lang === 'py') {
    if (spec.startsWith('.')) { const dots = /^\.+/.exec(spec)[0].length; let d = dir; for (let i = 1; i < dots; i++) d = path.posix.dirname(d); base = path.posix.join(d, spec.slice(dots).replace(/\./g, '/')); }
    else base = spec.replace(/\./g, '/');
    for (const c of [`${base}.py`, `${base}/__init__.py`, path.posix.join(dir, `${base}.py`)]) if (files.has(c)) return c;
    return null;
  }
  if (!spec.startsWith('.')) return resolveAlias(files, aliases, from, spec);
  return tryJs(files, path.posix.join(dir, spec));
}

// ---- build ----------------------------------------------------------------------------------

/** Build (or incrementally update) the map in memory. prev = previously saved map, used when update is true. */
export function buildMap(root, { prev = null, update = false, maxFiles = MAX_FILES } = {}) {
  root = path.resolve(root);
  const old = update && prev?.v === MAP_VERSION ? prev.files : {};
  const files = {};
  const stats = { read: 0, reused: 0 };
  const { files: all, walkStopped, configs } = walk(root);
  const aliases = loadAliases(root, configs);
  // keep source first, then tests, then docs and generated files; the walk order is kept within each group
  const ranked = all.map((abs, i) => [abs, priority(rel(root, abs)), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([abs]) => abs);
  const left = ranked.slice(maxFiles).map((abs) => [abs, 'cap']);
  if (walkStopped) left.push([path.join(root, '…'), 'walk']);
  for (const abs of ranked.slice(0, maxFiles)) {
    const r = rel(root, abs);
    let st;
    try { st = fs.statSync(abs); } catch { continue; }
    if (st.size > MAX_BYTES) { left.push([abs, 'size']); continue; }
    const hit = old[r];
    if (hit && hit.mtime === Math.floor(st.mtimeMs) && hit.size === st.size) { files[r] = hit; stats.reused++; continue; }
    let text;
    try { text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
    const hash = sha(text);
    if (hit && hit.hash === hash) { files[r] = { ...hit, mtime: Math.floor(st.mtimeMs), size: st.size }; stats.reused++; continue; }
    files[r] = { mtime: Math.floor(st.mtimeMs), size: st.size, hash, lines: text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0, ...extract(abs, r, text) };
    stats.read++;
  }
  const names = new Set(Object.keys(files));
  const importedBy = {};
  for (const [r, f] of Object.entries(files)) {
    f.deps = [...new Set((f.imports || []).map((s) => resolveImport(names, r, s, f.lang, aliases)).filter(Boolean))];
    // deps reached only through type imports: real for reading the code, not for runtime import cycles
    if (f.typeImports) {
      const value = new Set((f.imports || []).filter((s) => !f.typeImports.includes(s)).map((s) => resolveImport(names, r, s, f.lang, aliases)).filter(Boolean));
      const typeDeps = f.typeImports.map((s) => resolveImport(names, r, s, f.lang, aliases)).filter((d) => d && !value.has(d));
      if (typeDeps.length) f.typeDeps = [...new Set(typeDeps)]; else delete f.typeDeps;
    }
    for (const d of f.deps) (importedBy[d] ||= []).push(r);
  }
  for (const [r, f] of Object.entries(files)) f.usedBy = importedBy[r] || [];
  const skills = Object.entries(files).filter(([, f]) => f.skill).map(([r, f]) => ({ name: f.skill.name, description: f.skill.description.slice(0, 220), path: r, sections: f.symbols.filter((s) => s.kind === 'h2' || s.kind === 'h1').length }));
  const folders = folderSummaries(files);
  stats.skipped = skippedReport(root, left);
  const map = { v: MAP_VERSION, root: path.basename(root), engine: 'builtin', built: new Date().toISOString(), files, skills, folders };
  if (stats.skipped.count) map.skipped = stats.skipped;
  return { map, stats };
}

function folderSummaries(files) {
  const byDir = {};
  for (const [r, f] of Object.entries(files)) (byDir[path.posix.dirname(r)] ||= []).push([r, f]);
  const out = {};
  for (const [d, list] of Object.entries(byDir)) {
    const readme = list.find(([r]) => /(^|\/)readme\.md$/i.test(r));
    const lead = readme?.[1].summary || list.map(([, f]) => f.summary).find(Boolean) || '';
    out[d] = { files: list.length, summary: lead.slice(0, 120) };
  }
  return out;
}

export function overview(map, budgetChars = 7500) {
  const files = Object.entries(map.files);
  const out = [`# Map of ${map.root}`, '', `${files.length} files, ${map.skills.length} skills. Query before opening files: \`skillhawk map query "<question>"\` (or the \`map_query\` MCP tool). Built ${map.built.slice(0, 10)}.`, ''];
  if (map.skipped?.count) out.splice(3, 0, `Partial map: ${skippedLine(map.skipped).replace(/^skipped (\d+ files?)/, '$1 skipped')}. Those files are not in the map; read them directly.`);
  out.push('## Folders');
  const dirs = Object.entries(map.folders).filter(([, v]) => v.summary || v.files > 2).sort((a, b) => a[0].split('/').length - b[0].split('/').length || b[1].files - a[1].files);
  let used = out.join('\n').length;
  const add = (line) => { if (used + line.length > budgetChars) return false; out.push(line); used += line.length + 1; return true; };
  for (const [d, v] of dirs.slice(0, 40)) if (!add(`- ${d}/ (${v.files}) ${v.summary}`.trim())) break;
  add(''); add('## Key files (most imported)');
  const hubs = files.filter(([, f]) => f.usedBy.length).sort((a, b) => b[1].usedBy.length - a[1].usedBy.length).slice(0, 15);
  for (const [r, f] of hubs) if (!add(`- ${r} (used by ${f.usedBy.length}) ${f.summary.slice(0, 80)}`.trim())) break;
  add(''); add('## Skills');
  for (const s of map.skills.slice(0, 60)) if (!add(`- ${s.name} [${s.path}]: ${s.description.slice(0, 90)}`)) { add(`- ... ${map.skills.length - out.length} more; use \`map query\``); break; }
  return out.join('\n') + '\n';
}

// ---- persistence -------------------------------------------------------------------------------

export function loadMap(root, out = DEFAULT_OUT) {
  try { return JSON.parse(fs.readFileSync(path.join(path.resolve(root), out, 'map.json'), 'utf8')); } catch { return null; }
}

export function writeMap(root, out, map) {
  const dir = path.resolve(root, out);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'map.json'), JSON.stringify(map));
  fs.writeFileSync(path.join(dir, 'MAP.md'), overview(map));
  return dir;
}

// ---- query (BM25-style, no model) ---------------------------------------------------------------------

const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'for', 'and', 'or', 'is', 'how', 'what', 'where', 'does', 'do', 'with', 'on']);
export function tokenize(s) {
  return String(s).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1 && !STOP.has(t)).map((t) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t));
}

/** Documents: one per file (path, summary, skill text) and one per symbol (name boosted). */
function docsOf(map) {
  const docs = [];
  for (const [r, f] of Object.entries(map.files)) {
    docs.push({ type: f.skill ? 'skill' : 'file', file: r, line: 1, label: f.skill ? `skill ${f.skill.name}: ${f.skill.description.slice(0, 100)}` : `${r}${f.summary ? ` - ${f.summary.slice(0, 100)}` : ''}`, toks: [...tokenize(r), ...tokenize(r), ...tokenize(f.summary || ''), ...tokenize(f.skill ? `${f.skill.name} ${f.skill.description}` : '')] });
    for (const s of f.symbols) docs.push({ type: 'symbol', file: r, line: s.line, label: `${s.kind} ${s.name}  (${r}:${s.line})`, toks: [...tokenize(s.name), ...tokenize(s.name), ...tokenize(path.posix.basename(r))] });
  }
  return docs;
}

export function queryMap(map, question, limit = 8) {
  const q = [...new Set(tokenize(question))];
  if (!q.length) return [];
  const docs = docsOf(map);
  const N = docs.length || 1;
  const avg = docs.reduce((n, d) => n + d.toks.length, 0) / N || 1;
  const df = {};
  for (const d of docs) for (const t of new Set(d.toks)) df[t] = (df[t] || 0) + 1;
  const k1 = 1.4, b = 0.6;
  const scored = [];
  for (const d of docs) {
    const tf = {};
    for (const t of d.toks) tf[t] = (tf[t] || 0) + 1;
    let score = 0, hit = 0;
    for (const t of q) {
      // prefix match lets "scan" find "scanner"/"scanFiles"
      let f = tf[t] || 0;
      if (!f) for (const k in tf) if ((k.length > t.length && k.startsWith(t) && t.length >= 3) || (k.length >= 5 && t.length >= 5 && k.slice(0, 5) === t.slice(0, 5))) f += 0.5 * tf[k];
      if (!f) continue;
      hit++;
      const idf = Math.log(1 + (N - (df[t] || 0) + 0.5) / ((df[t] || 0) + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.toks.length) / avg)));
    }
    if (score > 0) scored.push({ ...d, score: score * (1 + 0.5 * (hit / q.length)) * (d.type === 'symbol' ? 0.9 : 1) });
  }
  scored.sort((a, b) => b.score - a.score);
  // at most 3 hits per file so one big file cannot fill the answer
  const per = {};
  const out = [];
  for (const s of scored) { per[s.file] = (per[s.file] || 0) + 1; if (per[s.file] <= 3) out.push(s); if (out.length >= limit) break; }
  return out.map(({ toks, ...s }) => ({ ...s, score: Math.round(s.score * 100) / 100 }));
}

export function formatHits(hits) {
  if (!hits.length) return 'No matches. Try other keywords.';
  return hits.map((h) => `${h.file}:${h.line}  ${h.type === 'symbol' ? h.label.replace(/\s+\(.*\)$/, '') : h.label}`).join('\n');
}

// ---- skill sections (lean loading) ---------------------------------------------------------------------

/** Return one heading-section of a markdown doc, or the outline when heading is empty. */
export function sectionOf(md, heading) {
  const lines = md.split('\n');
  const heads = [];
  let fence = false;
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const m = !fence && /^(#{1,6})\s+(.+?)\s*#*$/.exec(l);
    if (m) heads.push({ level: m[1].length, name: m[2], line: i });
  });
  if (!heading) return { outline: heads.map((h) => `${'  '.repeat(h.level - 1)}${h.name} (line ${h.line + 1})`) };
  const want = heading.trim().toLowerCase();
  const idx = heads.findIndex((h) => h.name.toLowerCase() === want) >= 0 ? heads.findIndex((h) => h.name.toLowerCase() === want) : heads.findIndex((h) => h.name.toLowerCase().includes(want));
  if (idx < 0) return { outline: heads.map((h) => h.name), missing: true };
  const h = heads[idx];
  const end = heads.slice(idx + 1).find((n) => n.level <= h.level);
  return { heading: h.name, text: lines.slice(h.line, end ? end.line : lines.length).join('\n').trim() };
}

/** Local skill lookup through the map; returns SKILL.md text or null. Paths come from the map only. */
export function localSkillText(root, name, out = DEFAULT_OUT) {
  const map = loadMap(root, out);
  if (!map) return null;
  const n = String(name).replace(/^@[^/]+\//, '').toLowerCase();
  const s = map.skills.find((k) => k.name.toLowerCase() === n);
  if (!s) return null;
  const abs = path.resolve(root, s.path);
  if (!abs.startsWith(path.resolve(root) + path.sep)) return null;
  try { return fs.readFileSync(abs, 'utf8'); } catch { return null; }
}

// ---- CLI ------------------------------------------------------------------------------------------------

export async function run(args, flags) {
  // the CLI parser lets a boolean flag swallow the next word (`--update .`); give it back
  for (const k of ['update', 'json']) if (typeof flags[k] === 'string') { if (k === 'update' || args[0] === 'query') args.push(flags[k]); flags[k] = true; }
  if (args[0] === 'query') {
    const q = args.slice(1).join(' ');
    if (!q) throw new Error('usage: skillhawk map query "<question>" [--dir .] [--out .skillyard/map] [--limit 8] [--json]');
    const root = flags.dir || '.';
    const map = loadMap(root, flags.out || DEFAULT_OUT);
    if (!map) throw new Error(`no map in ${path.resolve(root)}. Run: skillhawk map ${root}`);
    const hits = queryMap(map, q, Number(flags.limit) || 8);
    console.log(flags.json ? JSON.stringify(hits, null, 2) : formatHits(hits));
    return;
  }
  const root = args[0] || '.';
  const out = flags.out || DEFAULT_OUT;
  if (!fs.existsSync(root)) throw new Error(`no such folder: ${root}`);
  if (flags.engine === 'graphify') {
    const probe = spawnSync('graphify', ['--help'], { encoding: 'utf8' });
    if (probe.error) throw new Error('graphify is not on PATH. Install it, or omit --engine to use the built-in index.');
    const r = spawnSync('graphify', [path.resolve(root)], { stdio: 'inherit', cwd: path.resolve(root) });
    if (r.status !== 0) throw new Error(`graphify exited with ${r.status}`);
    console.log('graphify finished; its output is in graphify-out/ (skillhawk map query uses the built-in index only).');
    return;
  }
  if (flags.engine && flags.engine !== 'builtin') throw new Error(`unknown engine "${flags.engine}" (builtin, graphify)`);
  const prev = flags.update ? loadMap(root, out) : null;
  const { map, stats } = buildMap(root, { prev, update: !!flags.update });
  const dir = writeMap(root, out, map);
  console.log(`mapped ${Object.keys(map.files).length} files, ${map.skills.length} skills (${stats.read} read, ${stats.reused} reused) -> ${path.relative(process.cwd(), dir) || dir}/{map.json,MAP.md}`);
  if (stats.skipped.count) console.log(skippedLine(stats.skipped));
}
