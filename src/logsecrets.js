// skillhawk logs-secrets: keys, tokens and passwords that ended up in your agent session logs (pasted into a prompt,
// printed by a command, read from a file). Lists the file, line and kind, never the value. With --redact it rewrites
// those lines with the secret replaced by [redacted:<kind>]; sessions active in the last 10 minutes are skipped.
// Redacting a log does not make a leaked key safe: rotate the key too.
import { isUtf8 } from 'node:buffer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listJsonl } from './tokens.js';

// How a key looks inside a log: newlines real or JSON-escaped (once or more), lines maybe numbered (cat -n, Read).
const B64 = '[A-Za-z0-9+/=]';
const NL = String.raw`(?:\\+[nr]|\s)+`;
const PFX = String.raw`(?: *\d+(?:\\+t|\t|→))?`;
const HDR = String.raw`(?:${NL}[A-Za-z][A-Za-z-]*: [^\\\n"]*)*`; // Proc-Type:, DEK-Info:, Version:
const PK = '(?:[A-Z0-9]+ ){0,3}PRIVATE KEY(?: BLOCK)?';
const END_RE = new RegExp(`-----END ${PK}-----`, 'g');

export const PATTERNS = [
  ['anthropic', /\bsk-ant-[A-Za-z0-9_-]{20,}/g],
  ['openai', /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/g],
  ['aws-access-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['github', /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b/g],
  ['gitlab', /\bglpat-[A-Za-z0-9_-]{20,}/g],
  ['npm', /\bnpm_[A-Za-z0-9]{36}\b/g],
  ['huggingface', /\bhf_[A-Za-z0-9]{30,}\b/g],
  ['sendgrid', /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g],
  ['slack', /\b(?:xox[abposr]|xapp)-[A-Za-z0-9-]{10,}\b/g],
  ['stripe', /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b|\bwhsec_[A-Za-z0-9]{24,}\b/g],
  ['google', /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
  // The whole block, header to footer. It never crosses an unescaped quote, so a redacted line is still valid JSON.
  ['private-key', new RegExp(String.raw`-----BEGIN (${PK})-----(?:(?!-----)(?:\\.|[^"\\])){1,20000}-----END \1-----`, 'gs')],
  // A block cut off before its footer (head -5 key.pem): the header, any Proc-Type/Version lines, the key lines, and a
  // short last line.
  ['private-key', new RegExp(String.raw`-----BEGIN ${PK}-----${HDR}(?:${NL}${PFX}${B64}{16,})+(?:${NL}${PFX}(${B64}{1,15})(?=\\+[nrt]|\s|"|$))?`, 'g')],
  // user:password@host. The password runs to the last @ before a host, so a password with @, / or : in it goes whole.
  ['url-password', /\b[a-z][a-z0-9+.-]{1,20}:\/\/([^\s:@/"'\\<>]{0,100}):((?:\\u[0-9a-fA-F]{4}|[^\s"'\\<>]){6,200})@(?=([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+|localhost|\[[0-9a-fA-F:]+\])(?:[:/?#\s"'\\]|$))/gi],
  // NAME=value. The value runs on past ! # @ $ % and the like, up to a space, quote or separator.
  ['assignment', /\b(?:[A-Z0-9_]*(?:API_KEY|ACCESS_KEY|SECRET_KEY|PRIVATE_KEY|SECRET|TOKEN|PASSWORD|PASSWD))\s*[=:]\s*(?:\\?["'])?([A-Za-z0-9_\-/+.=]{16,}[^\s"'\\<>,;&|`)]*)/g],
  // Lowercase names (~/.aws/credentials, ini files, password: x). Code is full of these, so a call or property access
  // is not a match.
  ['assignment', /\b(?:[a-z0-9]+_)*(?:api_?key|access_key|secret_key|private_key|secret|token|password|passwd)\s*[=:]\s*(?:\\?["'])?([A-Za-z0-9_\-/+=]{12,}(?![A-Za-z0-9_\-/+.=([])[^\s"'\\<>,;&|`()]*)/g],
  // JSON: "password": "…", "DB_PASSWORD": "…", also as escaped JSON inside a log line.
  ['assignment', /\\?"[A-Za-z0-9_-]*(?:password|passwd|secret|token|api_?key|access_?key|private_?key)\\?"\s*:\s*\\?"((?:\\u[0-9a-fA-F]{4}|[^"\\\s]){8,200})\\?"/gi],
  ['assignment', /\bBearer\s+([A-Za-z0-9._~+/-]{20,}=*)/g],
  ['npm', /\b_authToken\s*=\s*([^\s"'\\]{16,})/g],
  // mysql -pSECRET, curl -u user:SECRET
  ['cli-password', /(?:^|\s)(?:-p|--password=)([^\s"'\\-][^\s"'\\]{5,})|(?:^|\s)-u\s+[^\s:"'\\]+:([^\s"'\\]{6,})/g],
];
// Kinds whose secret is a capture group, not the whole match.
const GROUP = new Set(['assignment', 'npm', 'cli-password']);
// A provider prefix (ghp_, glpat-, eyJ…) is evidence enough; the rest must also look random.
// Prefixes this specific need no randomness check: a live Stripe key with no digit in it is still a live key.
const PREFIXED = new Set(['aws-access-key', 'gitlab', 'npm', 'huggingface', 'sendgrid', 'jwt', 'github', 'stripe']);
// a real key body is random: digits and both cases, and few long words (slugs like sk-my-long-branch-name are not keys)
export const random = (v) => /\d/.test(v) && /[a-z]/.test(v) && /[A-Z]/.test(v) && !/[a-z]{3,}-[a-z]{3,}-[a-z]{3,}/.test(v);
// hex and base36 secrets have one case only (openssl rand -hex 16)
const oneCase = (v) => /^(?:[a-z0-9]{16,}|[A-Z0-9]{16,})$/.test(v) && /[a-z]/i.test(v) && (v.match(/\d/g) || []).length >= 4;
const keyBody = (v) => random((v.replace(/\\+[nrt]/g, ' ').match(/[A-Za-z0-9+/=]{16,}/g) || []).join(''));
const LOCAL = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i;
const WEAK = /^(?:password|passwd|secret|postgres|username|changeme)$/i;
const PLACEHOLDER = /(x{6,}|your[_-]|example|placeholder|redacted|\*{4,}|<[^>]+>|\.\.\.|changeme|dummy|test[_-]?key)/i;
// $VAR, ${VAR}, {{var}}, %(var)s: a template, not a password. "$Hq7Zx2Lm9P" is random, so it is a password.
const template = (p) => /\$\{|\{\{|%\(|%[A-Z_]+%/.test(p) || (/^\$[A-Za-z_]\w*$/.test(p) && !random(p.slice(1)));
const realPassword = ([, user, pass, host]) => !LOCAL.test(host) && pass !== user && !WEAK.test(pass) && !template(pass) && !PLACEHOLDER.test(pass)
  && !/^\d{1,5}(?:\/|$)/.test(pass) && !/(?:^|\.)example\.(?:com|org|net)$/i.test(host);
// Names that hold opaque ids, not credentials: pagination cursors, CSRF and cache tokens.
const NOT_SECRET_NAME = /(?:page|next|continuation|cursor|sync|cache|csrf|xsrf|request|state|max|refresh_after)[_-]?token/i;
const PATH = /^(?:~|\.{1,2})?\/[\w.@-]+\/[\w./@-]*$/;

/** Key lines that end in a private key footer, for a key whose header is in an earlier log line. Walks back from each
 *  footer instead of searching forward, so a long base64 run (an image) costs one pass. */
function keyTails(text) {
  const out = [];
  for (const m of text.matchAll(END_RE)) {
    let s = m.index; const stop = Math.max(0, m.index - 20000);
    while (s > stop && /[A-Za-z0-9+/=\s\\→]/.test(text[s - 1])) s--;
    const parts = text.slice(s, m.index).split(/(\\+[nrt]|\s+)/);
    const first = parts.findIndex((p, i) => i % 2 === 0 && p.length >= 16);
    if (first >= 0) out.push(parts.slice(first).join('') + m[0]);
  }
  return out;
}

/** Secrets in one string: [{kind, value}] (value is used only to redact; never printed). */
export function secretsIn(text) {
  const out = [];
  const add = (kind, value) => { if (!out.some((o) => o.value === value || (kind === 'private-key' && o.value.includes(value)))) out.push({ kind, value }); };
  match(text, add, true);
  // In a raw JSON log a line break is the two characters \n, so `\nAWS_SECRET_ACCESS_KEY=…` has no word boundary
  // before the name and every \b pattern misses the lines after the first. Scan each escaped line on its own too;
  // a piece is a substring of the log, so a value found there still redacts in place.
  if (/\\[nrt]/.test(text)) for (const piece of text.split(/\\+[nrt]/)) if (piece.length >= 16) match(piece, add, false);
  for (const value of keyTails(text)) if (keyBody(value)) add('private-key', value);
  return out;
}

function match(text, add, keys) {
  for (const [kind, re] of PATTERNS) {
    if (kind === 'private-key' && !keys) continue;
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      if (kind === 'private-key') {
        let value = m[0];
        // a short last line is part of the key only if it looks like base64 (digits or + / =), not like a word
        if (m[2] && !/[\d+/=]/.test(m[2])) value = value.slice(0, value.length - m[2].length).replace(/(?:\\+[nrt]|\s)+$/, '');
        if (keyBody(value)) add(kind, value);
        continue;
      }
      // the value is everything up to the last @, so redacting it cannot replace a short password elsewhere in the log
      if (kind === 'url-password') { if (realPassword(m)) add(kind, m[0]); continue; }
      const value = GROUP.has(kind) ? (m[1] ?? m[2]) : m[0];
      if (!value || PLACEHOLDER.test(value)) continue;
      if (kind === 'assignment' && (NOT_SECRET_NAME.test(m[0].split(/[=:]/)[0]) || PATH.test(value))) continue;
      if (!PREFIXED.has(kind) && !(kind === 'assignment' && oneCase(value)) && !random(GROUP.has(kind) ? value : value.replace(/^[a-z]+[-_](?:ant-|proj-|live_)?(?:api\d+-)?/, ''))) continue;
      add(kind, value);
    }
  }
}
// Only the kind and length: the first characters of a password or key body are part of the secret.
const SHOW_PREFIX = new Set(['anthropic', 'openai', 'aws-access-key', 'github', 'gitlab', 'npm', 'huggingface', 'sendgrid', 'slack', 'stripe', 'google', 'jwt']);
const mask = (v, kind) => (SHOW_PREFIX.has(kind) ? `${v.slice(0, 4)}…(${v.length} chars)` : `…(${v.length} chars)`);

/** Every file an agent keeps on disk that can hold a pasted or printed key: session and subagent logs, large tool
 *  outputs saved beside them, and the prompt history. */
export function agentFiles(home = os.homedir()) {
  const out = [];
  const projects = path.join(home, '.claude', 'projects');
  out.push(...listJsonl(projects, { subagents: true }), ...listJsonl(path.join(home, '.codex', 'sessions'), { subagents: true }));
  const go = (d, depth, inside) => {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.isDirectory() && depth < 5) go(path.join(d, e.name), depth + 1, inside || e.name === 'tool-results');
      else if (inside && e.isFile() && !e.name.endsWith('.jsonl')) out.push(path.join(d, e.name));
    }
  };
  go(projects, 0, false);
  for (const f of [path.join(home, '.claude', 'history.jsonl'), path.join(home, '.codex', 'history.jsonl')]) if (fs.existsSync(f)) out.push(f);
  return out;
}

export function scanLogs({ roots, since = 0 } = {}) {
  const found = [];
  for (const f of roots ? roots.flatMap((r) => listJsonl(r, { subagents: true })) : agentFiles()) {
    let st; try { st = fs.statSync(f); } catch { continue; }
    if (st.mtimeMs < since) continue;
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (!f.endsWith('.jsonl')) { // plain text: a private key runs over many lines, so read the file as one piece
      for (const s of secretsIn(text)) found.push({ file: f, line: text.slice(0, text.indexOf(s.value)).split('\n').length, kind: s.kind, preview: mask(s.value, s.kind), mtime: st.mtimeMs, _value: s.value });
      continue;
    }
    const lines = text.split('\n');
    lines.forEach((ln, i) => { if (ln.length < 20) return; for (const s of secretsIn(ln)) found.push({ file: f, line: i + 1, kind: s.kind, preview: mask(s.value, s.kind), mtime: st.mtimeMs, _value: s.value }); });
  }
  return found;
}

/** Rewrite the affected files with values replaced. Skips files written in the last `activeMinutes`, and links: a
 *  linked log is reported, not followed and not replaced. Bytes outside a secret are kept exactly (files that are not
 *  UTF-8 are rewritten byte for byte), and so is the file's modified time. */
export function redactLogs(found, { now = Date.now(), activeMinutes = 10 } = {}) {
  const byFile = new Map();
  for (const x of found) (byFile.get(x.file) || byFile.set(x.file, []).get(x.file)).push(x);
  const done = [], skipped = [], linked = [], failed = [];
  for (const [file, xs] of byFile) {
    let st; try { st = fs.lstatSync(file); } catch { continue; }
    if (st.isSymbolicLink()) { linked.push(file); continue; }
    if (!st.isFile()) continue;
    if (now - st.mtimeMs < activeMinutes * 60e3) { skipped.push(file); continue; }
    const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${crypto.randomBytes(6).toString('hex')}.skillhawk-tmp`);
    try {
      const buf = fs.readFileSync(file);
      const enc = isUtf8(buf) ? 'utf8' : 'latin1';
      let text = buf.toString(enc);
      // longest first: a value inside a longer one must not break the longer match
      for (const x of [...xs].sort((a, b) => b._value.length - a._value.length)) {
        // the value as it appears in JSON (escaped) and raw
        for (const v of new Set([x._value, JSON.stringify(x._value).slice(1, -1)])) text = text.split(v).join(`[redacted:${x.kind}]`);
      }
      const left = xs.filter((x) => text.includes(x._value));
      if (left.length === xs.length) { failed.push({ file, reason: 'the value could not be found as written' }); continue; }
      fs.writeFileSync(tmp, Buffer.from(text, enc), { mode: st.mode & 0o777, flag: 'wx' });
      fs.utimesSync(tmp, st.atime, st.mtime);
      fs.renameSync(tmp, file);
      done.push({ file, count: xs.length - left.length });
      if (left.length) failed.push({ file, reason: `${left.length} value(s) could not be found as written` });
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch { /* never written */ }
      failed.push({ file, reason: e.code || e.message });
    }
  }
  return { done, skipped, linked, failed };
}

export async function run(_args, flags = {}) {
  const roots = typeof flags.logs === 'string' ? [path.resolve(flags.logs)] : undefined;
  const found = scanLogs({ roots });
  const pub = (xs) => xs.map(({ _value, ...x }) => x);
  if (flags.json) {
    if (!flags.redact) return void console.log(JSON.stringify(pub(found), null, 1));
    return void console.log(JSON.stringify({ found: pub(found), redacted: redactLogs(found) }, null, 1));
  }
  if (!found.length) return void console.log('No keys, tokens or passwords found in your agent session logs. Checks look for known patterns, so this is not proof there are none.');
  const kinds = found.reduce((a, x) => ({ ...a, [x.kind]: (a[x.kind] || 0) + 1 }), {});
  console.log(`${found.length} secret${found.length > 1 ? 's' : ''} in ${new Set(found.map((x) => x.file)).size} session log(s): ${Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(', ')}`);
  for (const x of found.slice(0, 25)) console.log(`  ${x.kind.padEnd(15)} ${x.preview.padEnd(18)} ${x.file.replace(os.homedir(), '~')}:${x.line}`);
  if (found.length > 25) console.log(`  … ${found.length - 25} more (--json)`);
  if (!flags.redact) return void console.log('\nRedact them in place: skillhawk logs-secrets --redact. Rotate any real key that appears here: a log is only one of the places it went.');
  const r = redactLogs(found);
  const home = (f) => f.replace(os.homedir(), '~');
  console.log(`\nRedacted ${r.done.reduce((a, d) => a + d.count, 0)} in ${r.done.length} file(s).${r.skipped.length ? ` Skipped ${r.skipped.length} active session(s); run again later.` : ''}`);
  if (r.linked.length) console.log(`Not changed, because they are links to files elsewhere (edit the real file by hand):\n${r.linked.map((f) => `  ${home(f)} -> ${(() => { try { return home(fs.realpathSync(f)); } catch { return '?'; } })()}`).join('\n')}`);
  if (r.failed.length) { console.log(`Could not redact:\n${r.failed.map((x) => `  ${home(x.file)}: ${x.reason}`).join('\n')}`); process.exitCode = 1; }
  console.log('Rotate the real keys.');
}
