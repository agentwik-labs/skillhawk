// skillhawk policy: one company policy for every coding agent on every device, set by the platform team.
//   policy compile <policy.json> [--out dir]   one locked settings file per agent, for your MDM (Jamf, Intune, Kandji)
//                                              to install; each agent gives these files the last word
//   policy check <policy.json> [dirs]          on a device: is every installed agent running under the policy?
// Only settings each vendor documents are written (sources below). Read-only on the device; nothing is sent. Teams.
//   Claude Code     code.claude.com/docs (managed settings)
//   Codex           learn.chatgpt.com/docs/enterprise/managed-configuration (requirements.toml)
//   Gemini CLI      github.com/google-gemini/gemini-cli docs/cli/enterprise.md, docs/reference/policy-engine.md
//   GitHub Copilot  docs.github.com, copilot "deploy managed settings"
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const P = process.platform;
const on = (mac, linux, win) => (P === 'darwin' ? mac : P === 'win32' ? win : linux);
/** Where each agent reads its locked settings. SKILLHAWK_MANAGED_ROOT prefixes them (tests, demos). */
export const AGENTS = {
  'claude-code': { name: 'Claude Code', files: { 'managed-settings.json': on('/Library/Application Support/ClaudeCode', '/etc/claude-code', 'C:\\Program Files\\ClaudeCode') }, bin: 'claude', dir: '.claude' },
  codex: { name: 'Codex', files: { 'requirements.toml': on('/etc/codex', '/etc/codex', `${process.env.ProgramData || 'C:\\ProgramData'}\\OpenAI\\Codex`) }, bin: 'codex', dir: '.codex' },
  gemini: { name: 'Gemini CLI', files: { 'settings.json': on('/Library/Application Support/GeminiCli', '/etc/gemini-cli', 'C:\\ProgramData\\gemini-cli'), 'policies/skillhawk.toml': on('/Library/Application Support/GeminiCli', '/etc/gemini-cli', 'C:\\ProgramData\\gemini-cli') }, bin: 'gemini', dir: '.gemini' },
  copilot: { name: 'GitHub Copilot', files: { 'managed-settings.json': on('/Library/Application Support/GitHubCopilot', '/etc/github-copilot', `${process.env.ProgramFiles || 'C:\\Program Files'}\\GitHubCopilot`) }, bin: 'copilot', dir: '.copilot' },
};
const managedFile = (agent, f) => path.join(process.env.SKILLHAWK_MANAGED_ROOT ? path.join(process.env.SKILLHAWK_MANAGED_ROOT, agent) : AGENTS[agent].files[f], f);

/** Read a policy. Agent-neutral shape:
 *  { "name": "acme-engineering", "agents": ["claude-code","codex","gemini","copilot"] (default: all),
 *    "bypass": "forbid", "denyCommands": ["git push --force", "rm -rf"], "denyReads": [".env", "~/.ssh"] (any depth; ~/ and / also work),
 *    "apiKeys": "forbid" | "allow", "mcpAllowlist": ["github", "linear"] } */
export function loadPolicy(file) {
  let p; try { p = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`could not read policy ${file}: ${e.message.split('\n')[0]}`); }
  if (!p || typeof p !== 'object' || typeof p.name !== 'string' || !p.name) throw new Error('a policy needs a "name"');
  for (const k of ['denyCommands', 'denyReads', 'mcpAllowlist', 'agents']) if (p[k] !== undefined && !(Array.isArray(p[k]) && p[k].every((x) => typeof x === 'string'))) throw new Error(`${k} must be a list of strings`);
  const bad = (p.agents || []).filter((a) => !AGENTS[a]); if (bad.length) throw new Error(`unknown agent(s): ${bad.join(', ')}; one of ${Object.keys(AGENTS).join(', ')}`);
  if (p.apiKeys !== undefined && !['forbid', 'allow'].includes(p.apiKeys)) throw new Error('apiKeys must be "forbid" or "allow"');
  if (p.bypass !== undefined && !['forbid', 'allow'].includes(p.bypass)) throw new Error('bypass must be "forbid" or "allow"');
  return p;
}
const agentsOf = (p) => p.agents?.length ? p.agents : Object.keys(AGENTS);
const cmds = (p) => (p.denyCommands || []).map((c) => c.trim()).filter(Boolean);
// The same flag, written another way. A rule for one spelling covers the others.
const SAME = [[/^git push$/, [['--force'], ['-f']]], [/^rm$/, [['-rf'], ['-fr'], ['-r', '-f'], ['-f', '-r'], ['-Rf'], ['-fR'], ['-R', '-f'], ['--recursive', '--force'], ['--force', '--recursive']]]];
/** "git push --force" -> { base: "git push", flags: [["--force"], ["-f"]] }: the program with its subcommand, then the flags that make
 *  it dangerous, wherever they stand. Anything else (a word after a flag, or a *) is taken as written: flags is null. */
function forms(c) {
  const w = c.replace(/\s*\*+$/, '').split(/\s+/), i = w.findIndex((x) => x.startsWith('-'));
  if (c.replace(/\s*\*+$/, '').includes('*') || (i >= 0 && (i === 0 || w.slice(i).some((x) => !x.startsWith('-'))))) return { base: w.join(' '), flags: null };
  if (i < 0) return { base: w.join(' '), flags: [[]] };
  const base = w.slice(0, i).join(' '), own = w.slice(i);
  const same = SAME.find(([re, sets]) => re.test(base) && sets.some((s) => s.join(' ') === own.join(' ')));
  return { base, flags: same ? same[1] : [own] };
}
/** The prefix rules for one command: the flags right after it, and after other arguments. */
const spellings = (c) => { const { base, flags } = forms(c); return (/^git \S/.test(base) && flags ? [base, base.replace('git ', 'git -* ')] : [base]).flatMap((b) => prefixes(b, flags)); };
const prefixes = (base, flags) => (flags ? flags.flatMap((f) => (f.length ? [`${base} ${f.join(' ')}`, `${base} * ${f.join(' * ')}`] : [base])) : [base]);
const reEsc = (t) => t.replace(/[.+^${}()|[\]\\*?]/g, '\\$&');
/** Gemini CLI: one pattern per spelling, matched anywhere in the shell command, so a path before the program or another command in
 *  front does not hide it. It refuses patterns with a repeat inside a repeat, and skips the rule, so these stay plain. */
function geminiCommand(c) {
  const { base, flags } = forms(c), rest = '[^;&|\\x00]*', word = (t) => t.split('*').map(reEsc).join(rest);
  const [prog, ...sub] = base.split(' ').map(word);
  const start = `\\x00"command":[^\\x00]*(?:[^A-Za-z0-9_.-]|\\\\n)${prog}${sub.length ? `(?:\\s|\\s${rest}\\s)${sub.join('\\s+')}` : ''}`;
  return (flags || [[]]).map((f) => `${start}${f.map((x) => `${rest}\\s${reEsc(x)}`).join('')}[^A-Za-z0-9_-]`);
}
/** denyReads, each as one of three kinds: { root: '~' } in the home folder, { root: '/' } a full path, { root: '' } any folder at
 *  any depth (".env" also means "packages/api/.env"). A folder covers everything in it. */
const reads = (p) => (p.denyReads || []).map((r) => r.trim()).filter(Boolean).map((r) => {
  const root = r.startsWith('~/') ? '~' : r.startsWith('/') ? '/' : '';
  return { root, rest: r.replace(/^(~\/+|\/+|(\.\/+)+)/, '').replace(/^(\*\*\/)+/, root ? '$&' : '').replace(/(\/\*\*)?\/*$/, '') };
}).filter((r) => r.rest);
// Claude Code and GitHub Copilot: "//" is the root of the disk, "~/" the home folder.
const readRules = (p) => reads(p).map(({ root, rest }) => (root === '~' ? '~/' : root ? '//' : '//**/') + rest).flatMap((r) => [`Read(${r})`, `Read(${r}/**)`]);
/** Gemini CLI has no file rule, so a pattern on the tool call: any argument that names a file, shell commands included. */
function geminiRead({ root, rest }) {
  const name = rest.split(/(\*\*\/|\*\*|\*|\?|\/)/).map((t) => ({ '**/': '(?:[^\\x00]*[/\\\\])?', '**': '[^\\x00]*', '*': '[^/\\\\\\s"\'\\x00]*', '?': '[^/\\\\\\s"\'\\x00]', '/': '[/\\\\]+' }[t] ?? t.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('');
  const home = '(?:~|\\$HOME|\\$\\{HOME\\}|/(?:Users|home)/[^/"\\x00]+|/root|[A-Za-z]:[/\\\\]+Users[/\\\\]+[^/\\\\"\\x00]+)[/\\\\]+';
  const before = root === '~' ? home : root ? '(?:^|[^A-Za-z0-9_.~/-])/+' : '[^A-Za-z0-9_.-]';
  return `(?i)\\x00"(?:file_path|include|dir_path|include_pattern|command)":[^\\x00]*${before}${name}[^A-Za-z0-9_.-]`;
}
const q = (s) => JSON.stringify(s);

/** Every file to install, by agent: { agent: { file: text } }. */
export function compile(p) {
  const out = {};
  const forbidBypass = p.bypass !== 'allow';
  for (const a of agentsOf(p)) {
    if (a === 'claude-code' || a === 'copilot') {
      const shell = a === 'claude-code' ? 'Bash' : 'Shell';
      // Copilot reads "rm -rf *" as "starts with rm -rf" and anything else as that exact command, so it gets both.
      const cmd = (c) => spellings(c).flatMap((b) => (a === 'claude-code' ? [`${shell}(${b}*)`] : [`${shell}(${b})`, `${shell}(${b} *)`]));
      const deny = [...cmds(p).flatMap(cmd), ...readRules(p)];
      const permissions = { ...(deny.length ? { deny } : {}), ...(forbidBypass ? { disableBypassPermissionsMode: 'disable' } : {}) };
      // Claude Code: requiring a claude.ai sign-in makes it refuse to start on ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or
      // apiKeyHelper, `claude -p` included (code.claude.com/docs/en/authentication, "Restrict login to your organization").
      const login = a === 'claude-code' && p.apiKeys === 'forbid' ? { forceLoginMethod: 'claudeai' } : {};
      out[a] = { 'managed-settings.json': `${JSON.stringify({ ...(Object.keys(permissions).length ? { permissions } : {}), ...login }, null, 2)}\n` };
    }
    if (a === 'codex') {
      const lines = ['# Codex requirements: users cannot loosen these. Written by skillhawk policy.'];
      if (forbidBypass) lines.push('allowed_approval_policies = ["untrusted", "on-request"]', 'allowed_sandbox_modes = ["read-only", "workspace-write"]');
      if (p.apiKeys === 'forbid') lines.push('allowed_login_methods = ["chatgpt"]');
      const rules = cmds(p).filter((c) => !c.replace(/\s*\*+$/, '').includes('*')).flatMap((c) => { const f = forms(c); return f.flags ? f.flags.map((x) => [f.base, ...x].join(' ')) : [f.base]; }).map((c) => `  { pattern = [${c.split(/\s+/).map((t) => `{ token = ${q(t)} }`).join(', ')}], decision = "forbidden" },`);
      if (rules.length) lines.push('', '[rules]', 'prefix_rules = [', ...rules, ']');
      const files = reads(p).map(({ root, rest }) => (root === '~' ? '~/' : root ? '/' : '/**/') + rest);
      if (files.length) lines.push('', '[permissions.filesystem]', `deny_read = [${files.map(q).join(', ')}]`);
      out[a] = { 'requirements.toml': `${lines.join('\n')}\n` };
    }
    if (a === 'gemini') {
      const s = { security: { ...(forbidBypass ? { disableYoloMode: true } : {}) }, ...(Array.isArray(p.mcpAllowlist) ? { mcp: { allowed: [...p.mcpAllowlist] } } : {}) };
      const rules = cmds(p).flatMap(geminiCommand).map((x) => `[[rule]]\ntoolName = "run_shell_command"\nargsPattern = ${q(x)}\ndecision = "deny"\npriority = 999\n`);
      for (const r of reads(p)) rules.push(`[[rule]]\ntoolName = ["read_file", "read_many_files", "grep_search", "run_shell_command"]\nargsPattern = ${q(geminiRead(r))}\ndecision = "deny"\npriority = 999\n`);
      out[a] = { 'settings.json': `${JSON.stringify(s, null, 2)}\n`, ...(rules.length ? { 'policies/skillhawk.toml': `# Gemini CLI admin policy. Written by skillhawk policy.\n${rules.join('\n')}` } : {}) };
    }
  }
  return out;
}
/** What this policy asks for that an agent will not enforce, in plain words. Never leave one out: an admin who is not told
 *  believes it is blocked. */
export function gaps(p) {
  const on = agentsOf(p), out = [];
  const names = (l) => l.filter((a) => on.includes(a)).map((a) => AGENTS[a].name).join(' and ');
  const add = (list, text) => { const n = names(list); if (n) out.push(`${n}: ${text}`); };
  if (reads(p).length) {
    out.push('denyReads stops the agent\'s own file tools. A script the agent writes and runs can still open the file (Codex stops that too, except on Windows).');
    add(['gemini'], 'denyReads matches the file name in a tool call, so a search of the folder above can still show lines from the file.');
  }
  if (p.apiKeys === 'forbid') add(['gemini', 'copilot'], 'API keys are not blocked, only reported by policy check.');
  if (Array.isArray(p.mcpAllowlist)) { add(['claude-code'], 'the MCP allowlist is not blocked, only reported by policy check.'); add(['codex', 'copilot'], 'the MCP allowlist is not blocked or reported.'); }
  if (cmds(p).length) {
    out.push('denyCommands is a guardrail, not a wall. It stops the usual spellings; a script, an alias or another program can still do the same thing. Protect what matters where it lives too, for example with branch protection on GitHub.');
    const late = cmds(p).filter((c) => forms(c).flags?.some((f) => f.length)); if (late.length) add(['codex'], `a flag that comes after other arguments is not blocked (Codex matches only the start of a command): ${late.join(', ')}.`);
  }
  const star = cmds(p).filter((c) => c.replace(/\s*\*+$/, '').includes('*')); if (star.length) add(['codex'], `commands with * are not blocked: ${star.join(', ')}. Write them without it.`);
  return out;
}
export const policyHash = (p) => crypto.createHash('sha256').update(JSON.stringify(compile(p))).digest('hex').slice(0, 12);

const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const home = (f, h) => String(f).replace(h, '~');
const onPath = (bin) => (process.env.PATH || '').split(path.delimiter).some((d) => d && fs.existsSync(path.join(d, bin)));
/** Agents this device uses: on PATH, or with their config folder in the home folder. */
export const installedAgents = (homeDir, list) => list.filter((a) => onPath(AGENTS[a].bin) || fs.existsSync(path.join(homeDir, AGENTS[a].dir)));

/** Is every agent on this device running under the policy? Violations name the agent, rule and file, never a value. */
export async function check(p, { homeDir = os.homedir(), dirs = [], agents = null, now = Date.now(), present = null } = {}) {
  const v = [];
  const add = (agent, rule, where, message) => v.push({ agent, rule, where: home(where, homeDir), message });
  const want = compile(p);
  const used = present || installedAgents(homeDir, agentsOf(p));
  for (const a of used) {
    for (const [f, text] of Object.entries(want[a] || {})) {
      const at = managedFile(a, f); const have = readText(at);
      if (have === null) { add(a, 'policy-missing', at, `${AGENTS[a].name}: the company policy is not installed`); break; } // one line per agent
      if (have.trim() !== text.trim()) { add(a, 'policy-changed', at, `${AGENTS[a].name}: the installed policy differs from the company one`); break; }
    }
  }
  // Where Claude Code has no managed file, a developer's own settings decide; look at them too.
  if (used.includes('claude-code') && p.bypass !== 'allow' && readText(managedFile('claude-code', 'managed-settings.json')) === null) {
    for (const f of [path.join(homeDir, '.claude', 'settings.json'), ...dirs.flatMap((d) => [path.join(d, '.claude', 'settings.json'), path.join(d, '.claude', 'settings.local.json')])]) {
      if (readJson(f)?.permissions?.defaultMode === 'bypassPermissions') add('claude-code', 'bypass-mode', f, 'Claude Code: agents here run every action without asking');
    }
  }
  if (p.apiKeys === 'forbid') {
    let flagged = { billing: [], shell: [] };
    try { flagged = (await (agents || await import('./agentwatch.js')).collect({}, now)).flagged; } catch { /* unknown */ }
    for (const s of flagged.shell || []) add('any', 'api-key-exported', s.file, `the shell exports ${s.vars.join(', ')}, so agents bill it per token`);
    for (const j of flagged.billing || []) add(j.agent || 'any', 'scheduled-agent-api-key', j.where || j.kind, `a scheduled ${j.agent} run bills an API key`);
  }
  if (Array.isArray(p.mcpAllowlist)) {
    const allowed = new Set(p.mcpAllowlist);
    for (const f of [path.join(homeDir, '.claude.json'), ...dirs.map((d) => path.join(d, '.mcp.json'))]) for (const n of Object.keys(readJson(f)?.mcpServers || {})) if (!allowed.has(n)) add('claude-code', 'mcp-not-allowed', f, `tool server "${n}" is not on the company list`);
  }
  return { policy: p.name, hash: policyHash(p), agents: used, compliant: v.length === 0, violations: v };
}

export async function run(args, flags = {}) {
  const [sub, file, ...rest] = args;
  if (!['compile', 'check'].includes(sub) || !file) throw new Error('usage: skillhawk policy compile <policy.json> [--out dir] | policy check <policy.json> [dirs]');
  const p = loadPolicy(file);
  if (sub === 'compile') {
    const dir = path.resolve(typeof flags.out === 'string' ? flags.out : 'policy-out');
    const files = compile(p); const lines = [`skillhawk policy: ${p.name} (${policyHash(p)}), ${Object.keys(files).length} agents`];
    for (const [a, fs2] of Object.entries(files)) for (const [f, text] of Object.entries(fs2)) {
      const to = path.join(dir, a, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, text);
      lines.push(`  ${AGENTS[a].name.padEnd(15)} ${path.relative(process.cwd(), to)}  ->  ${path.join(AGENTS[a].files[f], f)}`);
    }
    lines.push('Install each file at the path on the right with your MDM. Each agent gives it the last word: developers cannot loosen it.');
    const g = gaps(p); if (g.length) lines.push('', 'What this policy does not stop:', ...g.map((x) => `  - ${x}`));
    return void console.log(lines.join('\n'));
  }
  const r = await check(p, { dirs: rest.map((d) => path.resolve(d)) });
  if (flags.json) return void console.log(JSON.stringify(r, null, 2));
  console.log(`skillhawk policy: ${r.policy} (${r.hash}) on ${r.agents.map((a) => AGENTS[a].name).join(', ') || 'no agents found'}: ${r.compliant ? 'in policy' : `${r.violations.length} problem(s)`}`);
  for (const x of r.violations) console.log(`  ! ${x.message}\n    ${x.where}`);
  if (!r.compliant) process.exitCode = 1;
}
