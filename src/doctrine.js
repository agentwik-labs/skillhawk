// The security doctrine every `secure` finding passes through before anyone sees it (docs/security-doctrine.md).
//   1. Evidence or drop: a finding carries the line it is about (secret values masked). No line, no finding.
//   2. Challenge: each finding is checked against what would make it wrong (an example, a "never do this" sentence,
//      a localhost URL, a test fixture, a placeholder value). Disproven findings are dismissed and counted, not shown.
//   3. Confidence: what survives is "confirmed" (the evidence itself proves it), "likely" (the pattern matched and no
//      challenge applied) or "possible" (it matched, but in an example, a doc or a test). Gates count only confirmed
//      and likely findings.
//   4. Your triage is remembered: a .skillhawkignore in the scanned folder dismisses what you have judged, with the
//      reason, so the next run does not ask again. It lives in git, so the team can see who dismissed what.
//   5. Nothing is executed and nothing leaves the machine. Coverage is stated, so a quiet result is never read as clean.
import fs from 'node:fs';
import path from 'node:path';
import { secretsIn } from './logsecrets.js';

const NEGATED = /\b(never|don'?t|do not|avoid|instead of|not)\b[^.]{0,60}$/i;
const EXAMPLE = /(^|[\s(:"'*_])(for example|example|e\.g\.|for instance|such as|sample|placeholder|demo)([\s:,.)"'*_]|$)/i;
const TEST_PATH = /(^|\/)(tests?|__tests__|spec|fixtures?|examples?|samples?|demo|docs?|evals?|benchmarks?|bench)\//i;
const PLACEHOLDER_VALUE = /^(your[-_].*|<[^>]+>|x{6,}|\*{4,}|changeme|placeholder|dummy|\$\{[^}]+\}|\{\{[^}]+\}\}|\$[A-Z_]+)$/i;
const SECRET_VALUES = /"[^"]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|Authorization)[^"]*"\s*:\s*"(?:Bearer\s+)?([^"]*)"/gi;
const LOCAL_URL = /https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[\w.-]*example\.(com|org|net))/i;
const DOWN = { high: 'medium', medium: 'low', low: 'low' };

/** Read the cited line of a finding, from the roots that were scanned. */
function lineFor(f, roots) {
  const tries = [path.resolve(f.file), ...roots.map((r) => path.join(r, f.file))];
  for (const p of tries) {
    try {
      const st = fs.lstatSync(p);
      if (!st.isFile() || st.size > 5e6) continue;
      const lines = fs.readFileSync(p, 'utf8').split('\n');
      const i = Math.max(0, (f.line || 1) - 1);
      const root = roots.find((r) => p.startsWith(`${r}${path.sep}`)) || path.dirname(p);
      return { text: lines[i] ?? '', before: lines.slice(Math.max(0, i - 3), i).join(' '), fenced: inFence(lines, i), rel: path.relative(root, p).split(path.sep).join('/') };
    } catch { /* try the next */ }
  }
  return null;
}
function inFence(lines, i) { let open = false; for (let k = 0; k < i; k++) if (/^\s*(```|~~~)/.test(lines[k])) open = !open; return open; }
const mask = (s) => secretsIn(s).reduce((t, x) => t.split(x.value).join(`[${x.kind}]`), s).trim().slice(0, 200);

/** Rules for a .skillhawkignore line: "rule path-glob  # reason", "path-glob  # reason" or "rule  # reason". */
export function loadIgnore(roots) {
  const rules = [];
  for (const r of roots) {
    let text = ''; try { text = fs.readFileSync(path.join(r, '.skillhawkignore'), 'utf8'); } catch { continue; }
    for (const raw of text.split('\n')) {
      const [spec, ...why] = raw.split('#'); const parts = spec.trim().split(/\s+/).filter(Boolean);
      if (!parts.length) continue;
      const reason = why.join('#').trim() || 'dismissed in .skillhawkignore';
      const isRule = (s) => /^[a-z][a-z0-9-]+$/.test(s) && !s.includes('/') && !s.includes('.');
      const rule = isRule(parts[0]) ? parts[0] : null; const glob = rule ? parts[1] : parts[0];
      const re = glob ? new RegExp(`(^|/)${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*')}$`) : null;
      rules.push({ rule, re, reason });
    }
  }
  return rules;
}

/** Apply the doctrine. Returns { findings (shown), dismissed: [{...finding, why}] }. */
export function applyDoctrine(findings, roots) {
  const ignore = loadIgnore(roots);
  const shown = [], dismissed = [];
  for (const f0 of findings) {
    const f = { ...f0 };
    const ig = ignore.find((x) => (!x.rule || x.rule === f.rule) && (!x.re || x.re.test(f.file.split(path.sep).join('/'))));
    if (ig) { dismissed.push({ ...f, why: `ignored: ${ig.reason}` }); continue; }
    const at = lineFor(f, roots);
    const text = at?.text || '';
    if (at) f.evidence = mask(text);
    let confidence = 'likely', why = null;
    // challenges that disprove
    const vals = [...text.matchAll(SECRET_VALUES)].map((m) => m[1]);
    // an example or local URL in prose is an illustration; in a config or dependency file it is what will really run
    if (LOCAL_URL.test(text) && /\.(md|mdx|markdown|rst)$/i.test(f.file) && /network|remote|fetch|pipe|download|plain-http|install-script|dep-remote/.test(f.rule)) why = 'the URL is localhost or an example domain in prose';
    else if (/inline-secret/.test(f.rule) && vals.length && vals.every((v) => PLACEHOLDER_VALUE.test(v.trim()))) why = 'the value is a placeholder, not a secret';
    else if (/pipe-to-shell|fetch-and-exec|remote|download/.test(f.rule) && at && NEGATED.test(`${at.before} ${text.split(/curl|wget|iwr|irm/i)[0]}`)) why = 'the text warns against it ("never", "do not")';
    if (!why && f.rule === 'network-call' && /fetch\(\s*['"`](?!https?:|\/\/)[^'"`]*['"`]/.test(text) && !/https?:\/\//.test(text)) why = 'a relative fetch (a file next to the page), not a call out';
    if (why) { dismissed.push({ ...f, why }); continue; }
    // challenges that lower confidence
    const notes = [];
    if (at?.fenced || EXAMPLE.test(`${at?.before || ''} ${text}`)) { confidence = 'possible'; notes.push('shown as an example'); }
    if (at && TEST_PATH.test(at.rel)) { confidence = 'possible'; notes.push('in a test, example or docs path'); }
    if (confidence === 'possible' && f.severity !== 'low') f.severity = DOWN[f.severity];
    // challenges that confirm
    if (confidence === 'likely' && /secret/i.test(f.rule) && text && secretsIn(text).length) { confidence = 'confirmed'; notes.push('a real-looking secret is on the line'); }
    if (confidence === 'likely' && at && f.evidence) confidence = /bypass|full-access|never-ask|home-access|exfil/.test(f.rule) ? 'confirmed' : 'likely';
    if (!at) { confidence = 'possible'; notes.push('the cited line could not be read'); }
    f.confidence = confidence;
    if (notes.length) f.challenge = notes.join('; ');
    shown.push(f);
  }
  return { findings: shown, dismissed };
}

export const gateable = (f) => f.confidence !== 'possible';
