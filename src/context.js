// skillhawk context: what your Claude Code setup loads into EVERY request, what each piece costs, and which pieces your
// own logs show you never use. --fix turns off only plugins the logs never show in use, so nothing you use stops
// working; --undo puts it all back. Nothing leaves the machine.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseFrontmatter } from './skill.js';
import { listJsonl } from './tokens.js';

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const tok = (s) => Math.ceil(String(s || '').length / 4);
// How Claude Code lists them (measured shapes): skills and commands as "- name: description" with long descriptions cut,
// agents as "- name: description (Tools: ...)", MCP servers as their instructions plus deferred tool names.
const SKILL_DESC_CAP = 250;
const MCP_SERVER_EST = 150;

function frontOf(file) {
  try { return parseFrontmatter(fs.readFileSync(file, 'utf8')).data || {}; } catch { return {}; }
}
const dirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
const mds = (d) => { try { return fs.readdirSync(d).filter((f) => f.endsWith('.md')); } catch { return []; } };

function skillItems(root, owner, prefix = '') {
  const out = [];
  for (const d of dirs(path.join(root, 'skills'))) {
    const f = path.join(root, 'skills', d, 'SKILL.md'); if (!fs.existsSync(f)) continue;
    const fm = frontOf(f); const name = fm.name || d;
    out.push({ kind: 'skill', owner, name: prefix + name, tokens: tok(`- ${prefix}${name}: ${String(fm.description || '').slice(0, SKILL_DESC_CAP)}`) + 2, path: f });
  }
  return out;
}

/** Everything that is loaded into each request for `cwd`, with an estimated token weight per item. */
export function inventory({ home = os.homedir(), cwd = process.cwd() } = {}) {
  const items = [];
  const settings = readJson(path.join(home, '.claude', 'settings.json')) || {};
  const installed = readJson(path.join(home, '.claude', 'plugins', 'installed_plugins.json'))?.plugins || {};
  for (const [id, on] of Object.entries(settings.enabledPlugins || {})) {
    if (!on) continue;
    const root = installed[id]?.[0]?.installPath; if (!root || !fs.existsSync(root)) continue;
    const short = id.split('@')[0];
    items.push(...skillItems(root, id, `${short}:`));
    for (const f of mds(path.join(root, 'agents'))) { const fm = frontOf(path.join(root, 'agents', f)); const name = `${short}:${fm.name || f.replace(/\.md$/, '')}`; items.push({ kind: 'agent', owner: id, name, tokens: tok(`- ${name}: ${fm.description || ''} (Tools: ${fm.tools || '*'})`) + 2 }); }
    for (const f of mds(path.join(root, 'commands'))) { const fm = frontOf(path.join(root, 'commands', f)); const name = `${short}:${f.replace(/\.md$/, '')}`; items.push({ kind: 'command', owner: id, name, tokens: tok(`- ${name}: ${String(fm.description || '').slice(0, SKILL_DESC_CAP)}`) + 2 }); }
    for (const s of Object.keys(readJson(path.join(root, '.mcp.json'))?.mcpServers || {})) items.push({ kind: 'mcp', owner: id, name: `plugin_${short}_${s}`, tokens: MCP_SERVER_EST, estimate: true });
  }
  const userSkills = path.join(home, '.claude', 'skills');
  items.push(...skillItems(path.join(home, '.claude'), 'user skills'));
  for (const d of dirs(userSkills)) if (fs.existsSync(path.join(userSkills, d, 'skills'))) items.push(...skillItems(path.join(userSkills, d), 'user skills', `${d}:`));
  // skills synced from claude.ai: ~/.claude/skills/synced/<account>/<skill>/SKILL.md
  for (const acct of dirs(path.join(userSkills, 'synced'))) {
    for (const d of dirs(path.join(userSkills, 'synced', acct))) {
      const f = path.join(userSkills, 'synced', acct, d, 'SKILL.md'); if (!fs.existsSync(f)) continue;
      const fm = frontOf(f); const name = `anthropic-skills:${fm.name || d}`;
      items.push({ kind: 'skill', owner: 'synced skills', name, tokens: tok(`- ${name}: ${String(fm.description || '').slice(0, SKILL_DESC_CAP)}`) + 2, path: f });
    }
  }
  items.push(...skillItems(path.join(cwd, '.claude'), 'project skills'));
  const cj = readJson(path.join(home, '.claude.json')) || {};
  const proj = cj.projects?.[cwd]?.mcpServers || {};
  const local = readJson(path.join(cwd, '.mcp.json'))?.mcpServers || {};
  for (const s of new Set([...Object.keys(cj.mcpServers || {}), ...Object.keys(proj), ...Object.keys(local)])) items.push({ kind: 'mcp', owner: 'MCP servers', name: s, tokens: MCP_SERVER_EST, estimate: true });
  for (const f of [path.join(home, '.claude', 'CLAUDE.md'), path.join(cwd, 'CLAUDE.md'), path.join(cwd, '.claude', 'CLAUDE.md')]) {
    try { items.push({ kind: 'instructions', owner: 'CLAUDE.md', name: f.replace(home, '~'), tokens: tok(fs.readFileSync(f, 'utf8')) }); } catch { /* not there */ }
  }
  return items;
}

/** What the logs show you used in the last `days`: per item name, how often and in which repos; plus the request count. */
export function usage({ logs = path.join(os.homedir(), '.claude', 'projects'), days = 30, now = Date.now() } = {}) {
  const since = now - days * 86400000;
  const used = new Map(); const ids = new Set();
  const hit = (key, repo) => { const u = used.get(key) || { n: 0, repos: new Set() }; u.n++; if (repo) u.repos.add(repo); used.set(key, u); };
  for (const f of listJsonl(logs, { subagents: true })) {
    let st; try { st = fs.statSync(f); } catch { continue; }
    if (st.mtimeMs < since) continue;
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line) continue;
      let e; try { e = JSON.parse(line); } catch { continue; }
      if (!e.timestamp || Date.parse(e.timestamp) < since) continue; // untimed lines replay older content
      const repo = e.cwd || null; const m = e.message || {};
      if (e.type === 'assistant' && m.usage && m.id) ids.add(m.id);
      const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content || []);
      for (const c of parts) {
        if (c?.type === 'tool_use') {
          const i = c.input || {};
          if (c.name === 'Skill' || c.name === 'skill') hit(`skill ${i.skill || i.command || ''}`.replace(/^skill \//, 'skill '), repo);
          else if (c.name === 'Task' || c.name === 'Agent') hit(`agent ${i.subagent_type || 'general-purpose'}`, repo);
          else if (c.name?.startsWith('mcp__')) hit(`mcp ${c.name.split('__')[1]}`, repo);
        } else if (c?.type === 'text' && c.text?.includes('<command-name>')) {
          const name = /<command-name>\/?([^<\s]+)<\/command-name>/.exec(c.text)?.[1]; if (name) hit(`skill ${name}`, repo);
        }
      }
    }
  }
  return { used, requests: ids.size, days };
}

const keyOf = (it) => `${it.kind === 'agent' ? 'agent' : it.kind === 'mcp' ? 'mcp' : 'skill'} ${it.name}`;

/** Group the inventory by owner (plugin, user skills, MCP servers, CLAUDE.md) and attach usage. */
export function analyze(items, u) {
  const groups = new Map();
  for (const it of items) {
    const use = u.used.get(keyOf(it)) || (it.kind === 'mcp' ? [...u.used].find(([k]) => k === `mcp ${it.name}` || k.endsWith(`_${it.name}`))?.[1] : null);
    const g = groups.get(it.owner) || { owner: it.owner, plugin: it.owner.includes('@'), tokens: 0, items: [], uses: 0, repos: new Set() };
    g.tokens += it.tokens; g.items.push({ ...it, uses: use?.n || 0, repos: [...(use?.repos || [])] });
    if (use) { g.uses += use.n; for (const r of use.repos) g.repos.add(r); }
    groups.set(it.owner, g);
  }
  const out = [...groups.values()].map((g) => ({ ...g, repos: [...g.repos], monthly: g.tokens * u.requests * (30 / u.days) }));
  return out.sort((a, b) => b.tokens - a.tokens);
}

const M = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n)));
const short = (r) => r.replace(os.homedir(), '~');

/** The fix plan: plugins only (what people install and forget), and only plugins the logs never show in use.
 *  A used plugin is never touched, so nothing you use stops working. */
export function plan(groups, days) {
  return groups.filter((g) => g.plugin && g.uses === 0).map((g) => ({ plugin: g.owner, action: 'off', saves: g.tokens, why: `not used in ${days} days` }));
}

export function render(groups, u, steps, { verbose = false } = {}) {
  const total = groups.reduce((t, g) => t + g.tokens, 0);
  const lines = [`Your setup adds about ${M(total)} tokens to every Claude Code request (estimate).`,
    `${u.requests.toLocaleString('en-US')} requests in the last ${u.days} days, so about ${M(total * u.requests)} tokens a month go to setup before any work.`, ''];
  lines.push('what                                   per request  used (30 d)  where used');
  for (const g of groups) {
    const always = g.owner === 'CLAUDE.md';
    lines.push(`${g.owner.padEnd(38).slice(0, 38)} ${M(g.tokens).padStart(11)}  ${(always ? '-' : String(g.uses)).padStart(11)}  ${always ? 'always loaded' : g.uses ? (g.repos.length > 2 ? `${g.repos.length} repos` : g.repos.map(short).join(', ')) : 'never'}`);
    if (verbose || g.owner === 'user skills') for (const it of g.items.filter((x) => !x.uses).slice(0, verbose ? 99 : 0)) lines.push(`   unused: ${it.kind} ${it.name} (${it.tokens})`);
  }
  const unusedSkills = groups.find((g) => g.owner === 'user skills')?.items.filter((x) => !x.uses) || [];
  if (unusedSkills.length) lines.push('', `${unusedSkills.length} of your own skills were never used in ${u.days} days (${M(unusedSkills.reduce((t, x) => t + x.tokens, 0))} tokens per request): ${unusedSkills.map((x) => x.name).join(', ')}.`, 'Move the ones you no longer need out of ~/.claude/skills; skillhawk does not touch your own skills.');
  if (steps.length) {
    lines.push('', 'Fix (keeps everything you use):');
    for (const s of steps) lines.push(`  turn off ${s.plugin}: ${s.why}, saves about ${M(s.saves)} tokens per request`);
    lines.push('', 'Apply with: npx skillhawk context --fix    (undo any time: npx skillhawk context --undo)');
  }
  const mcpUsed = [...u.used].filter(([k]) => k.startsWith('mcp ')).sort((x, y) => y[1].n - x[1].n);
  lines.push('', `MCP servers and connectors your agents called in ${u.days} days: ${mcpUsed.length ? mcpUsed.map(([k, v]) => `${k.slice(4)} (${v.n})`).join(', ') : 'none'}.`,
    'Any connector not on that list is loaded into every request for nothing: turn it off in Claude Code (/mcp) or on claude.ai.');
  lines.push('', 'Estimates from file sizes. Exact numbers: npx skillhawk context --measure (runs two one-word Claude Code requests).',
    'Not visible from this machine: connectors added on claude.ai (Slack, Drive, ...); they cost tokens too.');
  return lines.join('\n');
}

const BACKUP_DIR = (home) => path.join(home, '.skillyard', 'context');

/** Apply the plan: user settings turn the plugin off; each repo that uses it turns it back on in .claude/settings.local.json. */
export function applyFix(steps, { home = os.homedir() } = {}) {
  const userFile = path.join(home, '.claude', 'settings.json');
  const backup = { at: new Date().toISOString(), files: {} };
  const keep = (f) => { if (!(f in backup.files)) backup.files[f] = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null; };
  const edit = (f, fn) => { keep(f); const j = readJson(f) || {}; fn(j); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${JSON.stringify(j, null, 2)}\n`); };
  const done = [];
  for (const s of steps) {
    edit(userFile, (j) => { j.enabledPlugins = { ...(j.enabledPlugins || {}), [s.plugin]: false }; });
    done.push(s);
  }
  fs.mkdirSync(BACKUP_DIR(home), { recursive: true });
  const bf = path.join(BACKUP_DIR(home), `backup-${Date.now()}.json`);
  fs.writeFileSync(bf, JSON.stringify(backup, null, 2));
  return { done, backup: bf };
}

export function undo({ home = os.homedir() } = {}) {
  const dir = BACKUP_DIR(home);
  const list = (() => { try { return fs.readdirSync(dir).filter((f) => f.startsWith('backup-')).sort(); } catch { return []; } })();
  if (!list.length) return null;
  const bf = path.join(dir, list.at(-1)); const b = readJson(bf);
  for (const [f, text] of Object.entries(b.files)) { if (text === null) fs.rmSync(f, { force: true }); else fs.writeFileSync(f, text); }
  fs.renameSync(bf, bf.replace('backup-', 'undone-'));
  return { restored: Object.keys(b.files), from: bf };
}

/** Exact per-request context in this folder, split by source: one one-word Claude Code request per probe.
 *  plain = Claude Code itself; then what MCP servers and connectors add, the unused plugins, the skill and command
 *  list, and the rest (CLAUDE.md, memory, other settings). */
export function measure({ cwd = process.cwd(), plugins = [] } = {}) {
  const once = (extra = []) => {
    const env = { ...process.env }; delete env.ANTHROPIC_API_KEY;
    const r = spawnSync('claude', ['-p', 'Reply with the single word OK.', '--output-format', 'json', '--model', 'sonnet', ...extra], { cwd, env, encoding: 'utf8', timeout: 180000 });
    let j = {}; try { j = JSON.parse(r.stdout); } catch { /* claude not available */ }
    const u = Object.values(j.modelUsage || {});
    return u.reduce((t, m) => t + (m.inputTokens || 0) + (m.cacheCreationInputTokens || 0) + (m.cacheReadInputTokens || 0), 0) || null;
  };
  const empty = JSON.stringify({ mcpServers: {} });
  const now = once();
  if (!now) return null;
  const noMcp = once(['--strict-mcp-config', '--mcp-config', empty]);
  const noUnused = plugins.length ? once(['--settings', JSON.stringify({ enabledPlugins: Object.fromEntries(plugins.map((p) => [p, false])) })]) : now;
  const noSkills = once(['--disable-slash-commands']);
  const plain = once(['--setting-sources', 'project', '--strict-mcp-config', '--mcp-config', empty]);
  const mcp = Math.max(0, now - noMcp); const unused = Math.max(0, now - noUnused); const skills = noSkills ? Math.max(0, now - noSkills) : 0;
  return { now, plain, mcp, unused, skills, rest: Math.max(0, now - plain - mcp - unused - skills) };
}

export async function run(args, flags) {
  const home = os.homedir(); const cwd = path.resolve(args[0] || process.cwd());
  if (flags.undo) { const r = undo({ home }); console.log(r ? `Restored ${r.restored.length} settings file(s) from ${short(r.from)}.` : 'Nothing to undo.'); return; }
  const days = flags.days === undefined ? 30 : Number(flags.days);
  const u = usage({ logs: flags.logs, days });
  const groups = analyze(inventory({ home, cwd }), u);
  const steps = plan(groups, days);
  if (flags.json) { console.log(JSON.stringify({ groups, requests: u.requests, days, plan: steps }, null, 2)); return; }
  if (flags.measure) {
    console.log('Measuring with five one-word Claude Code requests (uses your Claude plan or key, a few cents)...');
    const m = measure({ cwd, plugins: steps.map((s) => s.plugin) });
    if (!m) { console.log('Could not run claude -p here.'); return; }
    const row = (label, n) => `${label.padEnd(44)} ${n.toLocaleString('en-US').padStart(8)}   ${M(n * u.requests).padStart(6)} a month`;
    console.log([`Every request in ${short(cwd)} starts with ${m.now.toLocaleString('en-US')} tokens before any work (measured):`,
      `${''.padEnd(44)} ${'tokens'.padStart(8)}   x ${u.requests.toLocaleString('en-US')} requests`,
      row('Claude Code itself (nobody can cut this)', m.plain), row('MCP servers and claude.ai connectors', m.mcp),
      row(`plugins unused in ${days} days (--fix turns them off)`, m.unused), row('skills and slash commands (all sources)', m.skills),
      row('CLAUDE.md, memory, other settings', m.rest)].join('\n'));
    return;
  }
  if (flags.fix) {
    if (!steps.length) { console.log('Nothing to fix: no plugin is loaded where it is not used.'); return; }
    const r = applyFix(steps, { home });
    for (const s of r.done) console.log(`off: ${s.plugin}`);
    console.log(`Backup: ${short(r.backup)}. Undo: npx skillhawk context --undo. New Claude Code sessions pick this up.`);
    return;
  }
  console.log(render(groups, u, steps, { verbose: flags.verbose }));
}
