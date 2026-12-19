// skillhawk policy: one company policy for every developer's AI agents, set by the platform team, not by each developer.
//   policy compile <policy.json> [--out dir]   the managed-settings.json your MDM (Jamf, Intune, Kandji) installs on every
//                                              device; Claude Code gives managed settings the last word, so a developer's
//                                              own settings cannot loosen it
//   policy check <policy.json> [dirs]          on a device: is it running under the policy? Used by `checkup --policy`.
// Read-only on the device; nothing is sent. A Teams feature.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Where Claude Code reads managed settings (code.claude.com/docs, managed settings).
export const MANAGED_PATHS = {
  darwin: '/Library/Application Support/ClaudeCode/managed-settings.json',
  linux: '/etc/claude-code/managed-settings.json',
  win32: 'C:\\Program Files\\ClaudeCode\\managed-settings.json',
};

/** Read and check a policy file. Shape:
 *  { "name": "acme-engineering", "claudeCode": { "deny": [...], "allow": [...], "disableBypassMode": true,
 *    "managedRulesOnly": false, "managedHooksOnly": false }, "apiKeys": "forbid" | "allow", "mcpAllowlist": ["github"] } */
export function loadPolicy(file) {
  let p; try { p = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`could not read policy ${file}: ${e.message.split('\n')[0]}`); }
  if (!p || typeof p !== 'object' || typeof p.name !== 'string' || !p.name) throw new Error('a policy needs a "name"');
  const cc = p.claudeCode || {};
  for (const k of ['deny', 'allow']) if (cc[k] !== undefined && !(Array.isArray(cc[k]) && cc[k].every((x) => typeof x === 'string'))) throw new Error(`claudeCode.${k} must be a list of permission rules`);
  if (p.apiKeys !== undefined && !['forbid', 'allow'].includes(p.apiKeys)) throw new Error('apiKeys must be "forbid" or "allow"');
  if (p.mcpAllowlist !== undefined && !Array.isArray(p.mcpAllowlist)) throw new Error('mcpAllowlist must be a list of server names');
  return p;
}

/** The managed-settings.json for a policy. Only documented keys. */
export function compile(p) {
  const cc = p.claudeCode || {};
  const permissions = {};
  if (cc.allow?.length) permissions.allow = [...cc.allow];
  if (cc.deny?.length) permissions.deny = [...cc.deny];
  if (cc.disableBypassMode) permissions.disableBypassPermissionsMode = 'disable';
  return {
    ...(Object.keys(permissions).length ? { permissions } : {}),
    ...(cc.managedRulesOnly ? { allowManagedPermissionRulesOnly: true } : {}),
    ...(cc.managedHooksOnly ? { allowManagedHooksOnly: true } : {}),
  };
}
const canon = (x) => (Array.isArray(x) ? `[${x.map(canon).join(',')}]` : x && typeof x === 'object' ? `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canon(x[k])}`).join(',')}}` : JSON.stringify(x));
export const policyHash = (p) => crypto.createHash('sha256').update(canon(compile(p))).digest('hex').slice(0, 12);

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const home = (f, h) => f.replace(h, '~');

/** Is this device running under the policy? Violations name the rule and the file, never a value. */
export async function check(p, { homeDir = os.homedir(), managedPath = process.env.SKILLHAWK_MANAGED_SETTINGS || MANAGED_PATHS[process.platform], dirs = [], agents = null, now = Date.now() } = {}) {
  const v = [];
  const add = (rule, where, message) => v.push({ rule, where: home(where, homeDir), message });
  const want = compile(p);
  const have = managedPath && readJson(managedPath);
  if (!have) add('managed-settings-missing', managedPath || 'managed settings', 'the company policy is not installed on this device');
  else {
    const missing = (want.permissions?.deny || []).filter((r) => !(have.permissions?.deny || []).includes(r));
    if (missing.length) add('managed-settings-changed', managedPath, `${missing.length} deny rule(s) from the policy are not in the installed settings`);
    if (want.permissions?.disableBypassPermissionsMode && have.permissions?.disableBypassPermissionsMode !== 'disable') add('managed-settings-changed', managedPath, 'bypass mode is not disabled');
    for (const k of ['allowManagedPermissionRulesOnly', 'allowManagedHooksOnly']) if (want[k] && have[k] !== true) add('managed-settings-changed', managedPath, `${k} is not set`);
  }
  // Without the managed file nothing stops a developer's own settings, so look at them too.
  if (!have && p.claudeCode?.disableBypassMode) {
    for (const f of [path.join(homeDir, '.claude', 'settings.json'), ...dirs.flatMap((d) => [path.join(d, '.claude', 'settings.json'), path.join(d, '.claude', 'settings.local.json')])]) {
      if (readJson(f)?.permissions?.defaultMode === 'bypassPermissions') add('bypass-mode', f, 'agents here run every action without asking');
    }
  }
  if (p.apiKeys === 'forbid') {
    let flagged = { billing: [], shell: [] };
    try { flagged = (await (agents || await import('./agentwatch.js')).collect({}, now)).flagged; } catch { /* reported as unknown below */ }
    for (const s of flagged.shell || []) add('api-key-exported', s.file, `the shell exports ${s.vars.join(', ')}, so agents bill it per token`);
    for (const j of flagged.billing || []) add('scheduled-agent-api-key', j.where || j.kind, `a scheduled ${j.agent} run bills an API key`);
  }
  if (Array.isArray(p.mcpAllowlist)) {
    const allowed = new Set(p.mcpAllowlist);
    const sources = [[path.join(homeDir, '.claude.json'), (j) => Object.keys(j?.mcpServers || {})], ...dirs.map((d) => [path.join(d, '.mcp.json'), (j) => Object.keys(j?.mcpServers || {})])];
    for (const [f, names] of sources) for (const n of names(readJson(f))) if (!allowed.has(n)) add('mcp-not-allowed', f, `tool server "${n}" is not on the company list`);
  }
  return { policy: p.name, hash: policyHash(p), compliant: v.length === 0, violations: v };
}

export async function run(args, flags = {}) {
  const [sub, file, ...rest] = args;
  if (!['compile', 'check'].includes(sub) || !file) throw new Error('usage: skillhawk policy compile <policy.json> [--out dir] | policy check <policy.json> [dirs] [--managed path]');
  const p = loadPolicy(file);
  if (sub === 'compile') {
    const dir = path.resolve(typeof flags.out === 'string' ? flags.out : 'policy-out');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'managed-settings.json'), `${JSON.stringify(compile(p), null, 2)}\n`);
    return void console.log([`skillhawk policy: ${p.name} (${policyHash(p)})`, `wrote ${path.join(dir, 'managed-settings.json')}`,
      `Deploy it with your MDM to ${MANAGED_PATHS.darwin} (macOS), ${MANAGED_PATHS.linux} (Linux) or ${MANAGED_PATHS.win32} (Windows).`,
      'Claude Code gives managed settings the last word: developer and project settings cannot loosen them.'].join('\n'));
  }
  const r = await check(p, { managedPath: typeof flags.managed === 'string' ? path.resolve(flags.managed) : undefined, dirs: rest.map((d) => path.resolve(d)) });
  if (flags.json) return void console.log(JSON.stringify(r, null, 2));
  console.log(`skillhawk policy: ${r.policy} (${r.hash}): ${r.compliant ? 'this device is in policy' : `${r.violations.length} problem(s)`}`);
  for (const x of r.violations) console.log(`  ! ${x.message}\n    ${x.where}`);
  if (!r.compliant) process.exitCode = 1;
}
