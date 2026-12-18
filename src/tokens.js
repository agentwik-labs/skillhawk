// Token dashboard: tokens and estimated cost from Claude Code session logs (the `usage` fields), per day, repo,
// skill and session. Reads logs on this machine only. Reuses Studio's repo/worktree resolution.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { repoOf, projectName } from './studio/capture.js';
import { excluder } from './review-chats.js';

// USD per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-16).
// Estimates only; edit here when prices change. cacheWrite is the 5-minute price; a 1-hour write costs 2x input.
const P = (input, output, cacheRead, more) => ({ input, output, cacheWrite: input * 1.25, cacheRead, ...more });
const VERSIONS = {
  'fable-5-2': P(8, 40, 0.2), 'fable-5-1': P(10, 50, 0.25), 'fable-5': P(10, 50, 1),
  'mythos-5-2': P(8, 40, 0.2), 'mythos-5-1': P(10, 50, 0.25), 'mythos-5': P(10, 50, 1),
  'opus-5-5': P(4, 20, 0.2), 'opus-5': P(5, 25, 0.5), 'opus-4-8': P(5, 25, 0.5), 'opus-4-7': P(5, 25, 0.5),
  'opus-4-6': P(5, 25, 0.5), 'opus-4-5': P(5, 25, 0.5), 'opus-4-1': P(15, 75, 1.5), 'opus-4': P(15, 75, 1.5),
  'sonnet-5-5': P(2, 10, 0.1), 'sonnet-5': P(2, 10, 0.2), 'sonnet-4-6': P(3, 15, 0.3), 'sonnet-4-5': P(3, 15, 0.3), 'sonnet-4': P(3, 15, 0.3),
  'haiku-5-5': P(0.1, 0.5, 0.01, { over100k: P(0.5, 2.5, 0.05) }), 'haiku-4-5': P(1, 5, 0.1),
};
// A model this table does not know is priced as the newest of its family (no family: Sonnet) and reported by isPriced().
export const PRICES = { ...VERSIONS, fable: VERSIONS['fable-5-2'], mythos: VERSIONS['mythos-5-2'], opus: VERSIONS['opus-5-5'], sonnet: VERSIONS['sonnet-5-5'], haiku: VERSIONS['haiku-5-5'] };

/** "us.anthropic.claude-opus-4-5-20251101-v1:0" -> { family: 'opus', version: 'opus-4-5' } */
export function modelKey(model) {
  const m = /(fable|mythos|opus|sonnet|haiku)(?:-(\d{1,2})(?!\d)(?:-(\d{1,2})(?!\d))?)?/i.exec(model || '');
  if (!m) return { family: null, version: null };
  const family = m[1].toLowerCase();
  return { family, version: m[2] ? [family, m[2], m[3]].filter(Boolean).join('-') : null };
}
export const isPriced = (model) => !!VERSIONS[modelKey(model).version];

function priceFor(model, table = PRICES) {
  const { family, version } = modelKey(model);
  if (family && table[family] !== PRICES[family]) return table[family]; // your own --price-table for a family wins
  return table[version] || table[family] || table.sonnet;
}

/** Cost of one request. u: { input, output, cacheWrite, cacheRead, cacheWrite1h?, fast?, us? } (see usageOf). */
export function costOf(u, model, table = PRICES) {
  let p = priceFor(model, table);
  if (p.over100k && u.input + u.cacheWrite + u.cacheRead > 1e5) p = p.over100k;
  const hour = Math.min(u.cacheWrite1h || 0, u.cacheWrite);
  const usd = (u.input * p.input + u.output * p.output + (u.cacheWrite - hour) * p.cacheWrite + hour * p.input * 2 + u.cacheRead * p.cacheRead) / 1e6;
  return usd * (u.fast ? 2 : 1) * (u.us ? 1.1 : 1);
}

/** The usage of one assistant record, as costOf wants it. */
export function usageOf(rec) {
  const u = rec?.message?.usage || {};
  return { input: u.input_tokens || 0, output: u.output_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0,
    cacheWrite1h: u.cache_creation?.ephemeral_1h_input_tokens || 0, fast: u.speed === 'fast', us: u.inference_geo === 'us' };
}
/** One id per request: streaming writes a message several times, and resumed sessions copy earlier ones. */
export const requestKey = (rec) => (rec?.message?.id && rec.requestId ? `${rec.message.id}:${rec.requestId}` : rec?.uuid);
const zero = () => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0, cost: 0, turns: 0 });
const addTo = (t, u, cost) => { t.input += u.input; t.output += u.output; t.cacheWrite += u.cacheWrite; t.cacheRead += u.cacheRead; t.cost += cost; t.turns++; };
export const total = (t) => t.input + t.output + t.cacheWrite + t.cacheRead;

const SUB = `${path.sep}subagents${path.sep}`;
/** The session file a subagent log belongs to, or null for a session's own log. */
export const parentSession = (file) => { const i = file.lastIndexOf(SUB); return i < 0 ? null : `${file.slice(0, i)}.jsonl`; };

/** Session logs under root. Subagent logs (<session>/subagents/*.jsonl) hold real spend and real secrets, but are not
 *  sessions: pass { subagents: true } to add up cost or look for keys, and leave them out to count or resume sessions. */
export function listJsonl(root, { subagents = false } = {}) {
  const out = [];
  const go = (d, depth) => {
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && depth < 5 && (subagents || e.name !== 'subagents')) go(p, depth + 1);
      else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
    }
  };
  go(root, 0);
  return out;
}

const SKILL_TOOLS = /^(Skill|skill)$/;
const cleanSkill = (s) => String(s || '').trim().replace(/^\//, '').replace(/[^\w:.@/-].*$/s, '') || null;

/** Text of a record's content (string, or text / tool_result parts). */
export function recordText(rec) {
  const c = rec?.message?.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  return c.map((x) => (typeof x === 'string' ? x : x?.type === 'text' ? x.text : x?.type === 'tool_result' ? (typeof x.content === 'string' ? x.content : Array.isArray(x.content) ? x.content.map((y) => y?.text || '').join(' ') : '') : '')).join('\n');
}

/** Skills invoked in one log record. Handles every shape Claude Code writes:
 *  assistant tool_use "Skill" {skill|command|name}; user `<command-name>/skill</command-name>`;
 *  "Launching skill: <name>"; "Base directory for this skill: .../skills/<name>". */
export function skillsInRecord(rec) {
  const out = [];
  const content = rec?.message?.content;
  if (rec?.type === 'assistant' && Array.isArray(content)) {
    for (const c of content) {
      if (c?.type === 'tool_use' && SKILL_TOOLS.test(c.name || '')) {
        const n = cleanSkill(c.input?.skill ?? c.input?.command ?? c.input?.name);
        if (n) out.push(n);
      }
    }
  } else if (rec?.type === 'user') {
    const t = recordText(rec);
    for (const m of t.matchAll(/<command-name>\s*\/?([^<\s]+)\s*<\/command-name>/g)) out.push(cleanSkill(m[1]));
    for (const m of t.matchAll(/Launching skill:\s*([^\s]+)/g)) out.push(cleanSkill(m[1]));
    for (const m of t.matchAll(/Base directory for this skill:\s*\S*?\/skills\/([^\s/]+)/g)) out.push(cleanSkill(m[1]));
  }
  return [...new Set(out.filter(Boolean))];
}

async function readSession(file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  const turns = [], seen = new Map();
  let cwd = null;
  let skill = null; // skill active since the last human prompt
  for await (const line of rl) {
    if (!line) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    if (!cwd && rec.cwd) cwd = rec.cwd;
    if (rec.type === 'user') {
      const found = skillsInRecord(rec);
      if (!rec.isMeta) {
      const c = rec.message?.content;
      const human = typeof c === 'string' ? c.trim() : Array.isArray(c) && !c.some((x) => x?.type === 'tool_result') && c.some((x) => x?.type === 'text');
      if (human && !(typeof c === 'string' && /^<(command-|local-command|system-reminder)/.test(c))) skill = null;
      }
      if (found.length) skill = found[0];
      continue;
    }
    if (rec.type !== 'assistant' || !rec.message?.usage) continue;
    const key = requestKey(rec);
    const before = key && seen.get(key);
    if (before) { before.usage.output = Math.max(before.usage.output, usageOf(rec).output); continue; } // a later copy of a streamed message has the final count
    const content = Array.isArray(rec.message.content) ? rec.message.content : [];
    const inv = skillsInRecord(rec);
    if (inv.length) skill = inv[0];
    const turn = { key, time: rec.timestamp || null, model: rec.message.model || '', skill, headless: /^sdk/.test(rec.entrypoint || ''), usage: usageOf(rec) };
    if (key) seen.set(key, turn);
    turns.push(turn);
  }
  return { cwd, turns };
}

/** Aggregate logs under `logs`; `only(cwd, repo)` keeps just the sessions it accepts. Returns { days, repos, skills, sessions, totals }. */
export async function collect({ logs, days = 7, exclude = [], only = null, now = Date.now() } = {}) {
  const excluded = excluder(exclude);
  const root = logs || path.join(os.homedir(), '.claude', 'projects');
  const since = days > 0 ? now - days * 86400e3 : 0;
  const agg = { byDay: {}, byRepo: {}, byModel: {}, bySkill: {}, bySession: {}, totals: zero(), headless: zero(), files: new Set(), skippedExcluded: 0 };
  const unpriced = new Set(), counted = new Set();
  for (const file of listJsonl(root, { subagents: true })) {
    const parent = parentSession(file), home = parent || file;
    const { cwd, turns } = await readSession(file);
    if (excluded(file) || (cwd && excluded(cwd))) { if (!parent) agg.skippedExcluded++; continue; }
    const repo = (cwd && repoOf(cwd)) || projectName(path.basename(path.dirname(home)));
    const sid = path.basename(home, '.jsonl').slice(0, 8);
    if (only && !only(cwd, repo)) continue;
    let used = false;
    for (const t of turns) {
      const ms = t.time ? Date.parse(t.time) : NaN;
      if (Number.isNaN(ms) || ms < since || ms > now + 86400e3) continue;
      used = true;
      if (t.key && counted.has(t.key)) continue; // a resumed or forked session starts with a copy of the first one
      if (t.key) counted.add(t.key);
      const cost = costOf(t.usage, t.model);
      const day = new Date(ms).toISOString().slice(0, 10);
      addTo(agg.byDay[day] ||= zero(), t.usage, cost);
      addTo(agg.byRepo[repo] ||= zero(), t.usage, cost);
      if (t.model && t.model !== '<synthetic>') { addTo(agg.byModel[t.model] ||= zero(), t.usage, cost); if (!isPriced(t.model)) unpriced.add(t.model); }
      if (t.headless) addTo(agg.headless, t.usage, cost);
      addTo(agg.bySkill[t.skill || (parent ? '(subagents)' : '(no skill)')] ||= zero(), t.usage, cost);
      addTo(agg.bySession[`${repo}/${sid}`] ||= { ...zero(), repo, session: sid, day }, t.usage, cost);
      addTo(agg.totals, t.usage, cost);
    }
    if (used) agg.files.add(home);
  }
  const rows = (o, key) => Object.entries(o).map(([k, v]) => ({ [key]: k, ...v, tokens: total(v) }));
  return {
    days,
    sessionsCounted: agg.files.size,
    skippedExcluded: agg.skippedExcluded,
    totals: { ...agg.totals, tokens: total(agg.totals) },
    headless: { ...agg.headless, tokens: total(agg.headless) },
    unpricedModels: [...unpriced].sort(),
    byModel: rows(agg.byModel, 'model').sort((a, b) => b.cost - a.cost),
    byDay: rows(agg.byDay, 'day').sort((a, b) => a.day.localeCompare(b.day)),
    byRepo: rows(agg.byRepo, 'repo').sort((a, b) => b.cost - a.cost),
    bySkill: rows(agg.bySkill, 'skill').sort((a, b) => b.cost - a.cost),
    topSessions: rows(agg.bySession, 'id').sort((a, b) => b.cost - a.cost).slice(0, 10),
  };
}

const fmtN = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const usd = (n) => `$${n.toFixed(2)}`;
function table(title, head, rows) {
  const all = [head, ...rows];
  const w = head.map((_, i) => Math.max(...all.map((r) => String(r[i]).length)));
  const fmt = (r) => r.map((c, i) => (i === 0 ? String(c).padEnd(w[i]) : String(c).padStart(w[i]))).join('  ');
  return [`${title}`, fmt(head), w.map((n) => '-'.repeat(n)).join('  '), ...rows.map(fmt), ''].join('\n');
}

export function render(r) {
  const cols = ['', 'input', 'output', 'cache wr', 'cache rd', 'total', 'est. cost'];
  const row = (name, x) => [name, fmtN(x.input), fmtN(x.output), fmtN(x.cacheWrite), fmtN(x.cacheRead), fmtN(x.tokens ?? total(x)), usd(x.cost)];
  const out = [`Token usage, last ${r.days || 'all'} days: ${fmtN(r.totals.tokens)} tokens, est. ${usd(r.totals.cost)} across ${r.sessionsCounted} sessions${r.skippedExcluded ? ` (${r.skippedExcluded} excluded)` : ''}`, ''];
  out.push(table('Per day', ['day', ...cols.slice(1)], r.byDay.map((x) => row(x.day, x))));
  if (r.byModel.length) out.push(table('Per model', ['model', ...cols.slice(1)], r.byModel.map((x) => row(x.model, x))));
  out.push(table('Per repo', ['repo', ...cols.slice(1)], r.byRepo.slice(0, 15).map((x) => row(x.repo, x))));
  out.push(table('Per skill (turns after a skill is invoked, until your next prompt)', ['skill', ...cols.slice(1)], r.bySkill.slice(0, 15).map((x) => row(x.skill, x))));
  out.push(table('Top sessions', ['session', ...cols.slice(1)], r.topSessions.map((x) => row(`${x.id} ${x.day}`, x))));
  if (r.unpricedModels.length) out.push(`No price on file for ${r.unpricedModels.join(', ')}: priced as the newest model of its family (Sonnet if there is none), so its cost may be wrong.`);
  out.push('Cost is an estimate from API list prices (src/tokens.js, PRICES). On a subscription it is not your bill.');
  return out.join('\n');
}

export async function run(args, flags) {
  if (typeof flags.json === 'string') flags.json = true;
  const days = flags.days === undefined ? 7 : Number(flags.days);
  if (Number.isNaN(days) || days < 0) throw new Error('--days must be a number of days (0 = all)');
  const logs = flags.logs && flags.logs !== true ? flags.logs : null;
  if (logs && !fs.existsSync(logs)) throw new Error(`no such logs folder: ${logs}`);
  const r = await collect({ logs, days, exclude: String(flags.exclude || '').split(',').filter(Boolean) });
  console.log(flags.json ? JSON.stringify(r, null, 2) : render(r));
}
