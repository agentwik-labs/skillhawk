// skillhawk permissions: lint the agent permission rules on this machine and in a project, for rules that look narrow
// but are not. Reads Claude Code settings (~/.claude/settings.json, .claude/settings.json, .claude/settings.local.json)
// and Codex (~/.codex/config.toml). Read-only; prints a fix for each finding. Severity is about what an injected
// instruction could do with the rule, not about whether the rule is usually fine.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const mk = (severity, rule, file, message, fix) => ({ severity, rule, file, message, fix });
const RANK = { low: 1, medium: 2, high: 3 };

// Prefix grants (Bash(<cmd>:*) or Bash(<cmd> *)) whose command can do far more than the name suggests.
const RUNNERS = {
  cloud: { sev: 'high', cmds: ['aws', 'gcloud', 'az', 'kubectl', 'terraform', 'pulumi', 'railway', 'vercel', 'fly', 'flyctl', 'heroku', 'supabase', 'firebase', 'wrangler', 'doctl', 'psql', 'mysql', 'mongosh', 'redis-cli'],
    why: 'reaches cloud or database accounts with your credentials; one wrong call can delete production data' },
  code: { sev: 'medium', cmds: ['npm', 'npx', 'pnpm', 'yarn', 'bun', 'bunx', 'node', 'deno', 'python', 'python3', 'uv', 'uvx', 'pip', 'pip3', 'ruby', 'perl', 'php', 'make', 'env', 'xargs'],
    why: 'runs arbitrary code (scripts, packages or inline -e/-c), so it is close to allowing every command' },
  git: { sev: 'medium', cmds: ['git'], why: 'also allows git push --force, git reset --hard and git clean -fdx' },
  gh: { sev: 'medium', cmds: ['gh'], why: 'gh api can call any GitHub endpoint your token allows, including deleting repos' },
  docker: { sev: 'medium', cmds: ['docker', 'podman'], why: 'docker run -v /:/host gives the container your whole disk' },
  find: { sev: 'medium', cmds: ['find'], why: 'find -exec and -delete run or remove anything it matches' },
  perms: { sev: 'medium', cmds: ['chmod', 'chown', 'sudo'], why: 'changes file ownership or runs as root' },
};
const runnerOf = (cmd) => Object.values(RUNNERS).find((g) => g.cmds.includes(cmd));

/** The command a Bash(...) rule grants, when it is a whole-command prefix grant: Bash(git:*) or Bash(git *). */
export function prefixGrant(rule) {
  const m = /^Bash\(\s*([A-Za-z0-9_.\/-]+)\s*(?::\s*\*|\s\*)\s*\)$/.exec(String(rule).trim());
  return m ? path.basename(m[1]) : null;
}

const readJson = (f) => { try { return { text: fs.readFileSync(f, 'utf8'), json: JSON.parse(fs.readFileSync(f, 'utf8')) }; } catch { return null; } };
const tilde = (f) => f.replace(os.homedir(), '~');

/** Findings for one Claude Code settings object. ctx: { file, projectDir } */
export function lintClaude(json, { file = 'settings.json', projectDir = null } = {}) {
  const out = [];
  const p = json?.permissions || {};
  const allow = (p.allow || []).map(String), deny = (p.deny || []).map(String), ask = (p.ask || []).map(String);
  for (const r of allow) {
    const cmd = prefixGrant(r);
    const g = cmd && runnerOf(cmd);
    if (g) out.push(mk(g.sev, 'wide-prefix', file, `"${r}" ${g.why}`, `allow exact subcommands instead, e.g. "Bash(${cmd} ${cmd === 'git' ? 'status' : cmd === 'npm' ? 'test' : '<subcommand>'}:*)"`));
    if (deny.includes(r)) out.push(mk('low', 'allow-deny-conflict', file, `"${r}" is in both allow and deny; deny wins, so the allow does nothing`, 'remove one of them'));
  }
  for (const r of deny) {
    if (/^Bash\(\s*rm\b/.test(r)) out.push(mk('low', 'bypassable-deny', file, `"${r}" is easy to get around (rm -fr, rm -r -f, /bin/rm, find -delete, a script that deletes)`, 'keep it, but do not rely on it: put rm on "ask" and run risky work in a sandbox'));
  }
  const webAll = allow.some((r) => r === 'WebFetch' || /^WebFetch\(\s*\*?\s*\)$/.test(r));
  const wideBash = allow.some((r) => r === '*' || /^Bash(\(\s*\*?\s*(:\s*\*)?\))?$/.test(r) || (prefixGrant(r) && runnerOf(prefixGrant(r))?.sev));
  if (webAll && wideBash) out.push(mk('medium', 'exfil-path', file, 'WebFetch is allowed for every site and the agent can run broad shell commands, so injected text in a page or issue can read a file and send it out without a prompt', 'allow WebFetch(domain:...) for the sites you need'));
  for (const d of p.additionalDirectories || []) {
    const abs = String(d).replace(/^~(?=$|\/)/, os.homedir());
    if (abs === '/' || abs === os.homedir() || abs === `${os.homedir()}/`) out.push(mk('high', 'home-access', file, `additionalDirectories includes "${d}": the agent can read and edit your whole ${abs === '/' ? 'disk' : 'home folder'} (keys, other repos, shell config)`, 'list only the folders the work needs'));
  }
  if (p.defaultMode === 'bypassPermissions') out.push(mk('high', 'bypass', file, 'defaultMode is bypassPermissions: every tool call runs without asking', 'use "default" or "acceptEdits" and allow specific commands'));
  if (projectDir) {
    const envs = (() => { try { return fs.readdirSync(projectDir).filter((n) => /^\.env(\..+)?$/.test(n) && !/\.(example|sample|template)$/.test(n)); } catch { return []; } })();
    const covered = deny.concat(ask).some((r) => /^Read\(.*\.env/.test(r));
    if (envs.length && !covered) out.push(mk('medium', 'env-readable', file, `${envs.join(', ')} ${envs.length > 1 ? 'are' : 'is'} in the project and no rule stops the agent reading ${envs.length > 1 ? 'them' : 'it'}; reads inside the project need no prompt`, 'add "Read(./.env)" and "Read(./.env.*)" to permissions.deny'));
  }
  return out;
}

/** Findings for Codex config.toml text (only the few keys that matter; no TOML library). */
export function lintCodex(text, { file = '~/.codex/config.toml' } = {}) {
  const out = [];
  const val = (k) => { const m = new RegExp(`^\\s*${k}\\s*=\\s*["']?([\\w-]+)`, 'm').exec(text); return m ? m[1] : null; };
  const approval = val('approval_policy'), sandbox = val('sandbox_mode');
  if (sandbox === 'danger-full-access' && approval === 'never') out.push(mk('high', 'codex-full-access', file, 'sandbox_mode = "danger-full-access" with approval_policy = "never": Codex runs any command on your machine without asking', 'use sandbox_mode = "workspace-write" and approval_policy = "on-request"'));
  else if (sandbox === 'danger-full-access') out.push(mk('medium', 'codex-full-access', file, 'sandbox_mode = "danger-full-access": no sandbox; commands can touch anything your user can', 'use "workspace-write"'));
  else if (approval === 'never') out.push(mk('low', 'codex-never-ask', file, 'approval_policy = "never": Codex never asks, so the sandbox is the only guard', 'keep the sandbox on, or use "on-request"'));
  if (/^\s*network_access\s*=\s*true/m.test(text)) out.push(mk('low', 'codex-network', file, 'network_access = true inside the workspace sandbox: sandboxed commands can reach the internet', 'turn it on per task instead'));
  return out;
}

const tracked = (dir, rel) => { try { execFileSync('git', ['ls-files', '--error-unmatch', rel], { cwd: dir, stdio: 'ignore' }); return true; } catch { return false; } };

export function scanPermissions({ dir = process.cwd(), home = os.homedir() } = {}) {
  const findings = [], read = [];
  const files = [[path.join(home, '.claude', 'settings.json'), null], [path.join(dir, '.claude', 'settings.json'), dir], [path.join(dir, '.claude', 'settings.local.json'), dir]];
  const seen = new Set();
  for (const [f, proj] of files) {
    if (seen.has(f)) continue; seen.add(f);
    const r = readJson(f); if (!r) continue;
    read.push(tilde(f));
    findings.push(...lintClaude(r.json, { file: tilde(f), projectDir: proj }));
  }
  if (fs.existsSync(path.join(dir, '.claude', 'settings.local.json')) && tracked(dir, '.claude/settings.local.json')) findings.push(mk('medium', 'local-committed', '.claude/settings.local.json', 'your personal settings file is committed, so everyone who clones the repo gets your permissions', 'git rm --cached .claude/settings.local.json and add it to .gitignore'));
  const codex = path.join(home, '.codex', 'config.toml');
  try { findings.push(...lintCodex(fs.readFileSync(codex, 'utf8'), { file: tilde(codex) })); read.push(tilde(codex)); } catch { /* no codex */ }
  findings.sort((a, b) => RANK[b.severity] - RANK[a.severity]);
  return { read, findings };
}

export async function run(args, flags = {}) {
  const r = scanPermissions({ dir: path.resolve(args[0] || '.') });
  if (flags.json) return void console.log(JSON.stringify(r, null, 1));
  if (!r.read.length) return void console.log('No Claude Code or Codex settings found here or in your home folder.');
  console.log(`skillhawk permissions: ${r.findings.length ? `${r.findings.length} finding(s)` : 'no findings'} in ${r.read.join(', ')}`);
  for (const f of r.findings) console.log(`\n${f.severity.toUpperCase().padEnd(6)} ${f.file}\n       ${f.message}\n       fix: ${f.fix}`);
  console.log('\nRead-only: nothing was changed. Rules lower risk; they are not a sandbox.');
  if (flags['fail-on'] && r.findings.some((f) => RANK[f.severity] >= RANK[flags['fail-on']])) process.exitCode = 1;
}
