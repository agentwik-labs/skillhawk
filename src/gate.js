// skillhawk gate: no code before a person approves the plan, and no push before the plan is proven. Claude Code hooks,
// so the agent is stopped by code instead of asked by a prompt. One command (`gate --hook`) answers every hook event.
//   - Code edits are refused until the user types `approve`. The approval holds for the exact text above "## Progress".
//   - Push and PR are refused until each R in the plan has evidence, every changed file is in the plan, a separate agent
//     reviewed this exact code, and `skillhawk done` (tests included) passes.
// It stops an agent that skips steps. It is not a sandbox: an agent set on breaking out has the same rights as the user.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { check } from './done.js';

// This runs on every edit. npx takes about 0.7s to start, an installed skillhawk about 0.1s.
const NPX = `npx -y skillhawk@${JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version} gate --hook`;
const CMD = process.platform === 'win32' ? NPX : `if command -v skillhawk >/dev/null 2>&1; then skillhawk gate --hook; else ${NPX}; fi`;
const OURS = /skillhawk(@[\w.-]+)? gate --hook/;
const SHELL = 'Bash|PowerShell';
const EVENTS = { UserPromptSubmit: null, PreToolUse: `Edit|MultiEdit|Write|NotebookEdit|${SHELL}`, PostToolUse: SHELL, PostToolUseFailure: SHELL, SubagentStop: null, Stop: null };
const APPROVE = /^(approve|approved|approve (the |this )?plan)[.!]?$/i;
const NO_PLAN = /^no plan\b/i;
const OWN_FILES = /(^|\/)\.claude\/settings[\w.-]*\.json$|(^|\/)skillhawk-gate\b/;
const OWN_COMMANDS = /skill(?:hawk|yard)[^\n|;&]*\sgate\s+(on|off)\b|skillhawk-gate\b|\.claude\/settings|\bclaude\b[^\n]*\bapprove/i;
const COMMIT = /\bgit(?:\s+-[cC]\s+\S+|\s+-\S+)*\s+commit\b/;
const PUSH = /\bgit(?:\s+-[cC]\s+\S+|\s+-\S+)*\s+push\b|\bgh\s+pr\s+(create|merge)\b/;
const UNPROVEN = /\bnot (yet |been )?(done|run|tested|verified)\b|\b(pending|todo)\b|(?<!\b(?:0|no) )\bfail(s|ed|ing)?\b/i;
const HOW = 'Write plans/<date>-<name>.md with numbered requirements (- R1: ..., each one checkable), the files to change, a "Setup:" line (agents, stages) and a last section "## Progress". Show it to the user and ask them to type: approve';

const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64e6 });
const list = (cwd, ...args) => git(cwd, ...args).split('\0').filter(Boolean);
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
// The one true spelling of a path: links, Windows short names (RUNNER~1) and letter case all lead to the same file.
const real = (f) => { try { return fs.realpathSync.native(f); } catch { return path.join(real(path.dirname(f)), path.basename(f)); } };

/** The repo around `cwd`: its top folder and the gate's own two files, kept in .git so they are never committed. */
function open(cwd) {
  let top, dir;
  try { [top, dir] = git(cwd, 'rev-parse', '--show-toplevel', '--absolute-git-dir').trim().split('\n'); } catch { return null; }
  const file = path.join(dir, 'skillhawk-gate.json');
  const g = { top: real(top), state: {}, logFile: path.join(dir, 'skillhawk-gate.log') };
  try { g.state = JSON.parse(read(file) || '{}'); } catch { /* damaged: start again, which means nothing is approved */ }
  g.save = () => { const t = `${file}.${process.pid}`; fs.writeFileSync(t, JSON.stringify(g.state)); fs.renameSync(t, file); };
  g.log = (event, more = {}) => fs.appendFileSync(g.logFile, `${JSON.stringify({ at: new Date().toISOString(), event, ...more })}\n`);
  return g;
}

const isPlan = (f) => /^plans\/.+\.md$/.test(f);
const sig = (top, f) => { try { return sha(fs.readFileSync(path.join(top, f))); } catch { return 'gone'; } };
const head = (top) => { try { return git(top, 'rev-parse', '--verify', '-q', 'HEAD').trim(); } catch { return '4b825dc642cb6eb9a060e54bf8d69288fbee4904'; } }; // the empty tree
const dirty = (top, from) => [...new Set([...list(top, 'diff', '--name-only', '--no-renames', '-z', from), ...list(top, 'ls-files', '--others', '--exclude-standard', '-z')])].filter((f) => !isPlan(f));
const snapshot = (top) => { const h = head(top); return { head: h, files: Object.fromEntries(dirty(top, h).map((f) => [f, sig(top, f)])) }; };
/** Files whose content differs from the snapshot, however they were written: committed, by a script, or put back. */
const changedSince = (top, snap) => [...new Set([...dirty(top, snap.head), ...Object.keys(snap.files)])].filter((f) => sig(top, f) !== snap.files[f]).sort();

export function readPlan(top, file) {
  const text = read(path.join(top, file));
  if (text === null) return null;
  const [contract, ...rest] = text.replace(/\r\n/g, '\n').split(/^## Progress\b.*$/m);
  const reqs = [...new Set([...contract.matchAll(/^\s*(?:[-*]\s+)?\**(R\d+)\b/gm)].map((m) => m[1]))];
  const setup = /^\W*setup\b.*$/im.exec(contract)?.[0];
  return { file, text, reqs, hash: sha(contract.trim()), progress: rest.length ? rest.join('\n') : null, review: !setup || /review/i.test(setup) };
}
function newestPlan(top) {
  const dir = path.join(top, 'plans'), all = [];
  for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    const f = e.isDirectory() ? `plans/${e.name}/plan.md` : `plans/${e.name}`;
    if (f.endsWith('.md') && fs.existsSync(path.join(top, f))) all.push([fs.statSync(path.join(top, f)).mtimeMs, f]);
  }
  return all.length ? readPlan(top, all.sort((a, b) => b[0] - a[0])[0][1]) : null;
}

/** Why code may not be changed right now, or null when it may. */
function locked({ top, state }) {
  if (state.free) return null;
  if (!state.plan) return `no approved plan. ${HOW}`;
  if (readPlan(top, state.plan)?.hash !== state.hash) return `${state.plan} changed after the user approved it. Show the change and ask them to type: approve`;
  if (state.done) return `${state.plan} is finished, so this is new work. ${HOW}`;
  return null;
}

const codeHash = (g) => sha(JSON.stringify(changedSince(g.top, g.state.start).map((f) => [f, sig(g.top, f)])));

/** What still stands between the approved plan and "done". Tests run once per version of the code. */
export function unfinished(g, { run = true } = {}) {
  const { top, state } = g, plan = readPlan(top, state.plan), out = [];
  if (plan?.hash !== state.hash) return [`${state.plan} is gone or changed since the user approved it`];
  const lines = (plan.progress || '').split('\n');
  for (const r of plan.reqs) {
    const line = lines.find((l) => new RegExp(`^\\s*(?:[-*]\\s+)?(?:\\[x\\]\\s+)?\\**${r}\\b`).test(l));
    if (!line || !/`[^`]+`/.test(line) || UNPROVEN.test(line.replace(/`[^`]*`/g, ''))) out.push(`${r} has no evidence. Under "## Progress" write "- ${r}: \`test name or command\` and its result", or tell the user it is not done`);
  }
  const words = new Set((plan.text.match(/[^\s`'",;:*]+/g) || []).flatMap((w) => [w, w.replace(/^\(|[.)]+$/g, '')]));
  const loose = changedSince(top, state.start).filter((f) => !words.has(f) && ![...words].some((w) => w.endsWith('/') && f.startsWith(w)));
  if (loose.length) out.push(`changed but not in the plan: ${loose.slice(0, 8).join(', ')}${loose.length > 8 ? ` and ${loose.length - 8} more` : ''}. Put them back, or list each under "## Progress" with the reason`);
  const now = codeHash(g);
  if (plan.review && state.review?.code !== now) out.push(`${state.review ? 'the code changed after the review' : 'no separate agent has reviewed the code'}. Give a new agent the plan and the diff, and ask it to end with "Verdict: READY" or "Verdict: NOT READY"`);
  else if (plan.review && !state.review.ready) out.push('the reviewer said NOT READY. Fix what is real and ask for one more review, or let the user decide');
  if (run && state.passed !== now) {
    const r = check(top, { base: state.start.head, run: true });
    const high = r.findings.filter((f) => f.severity === 'high').map((f) => `${f.file}: ${f.message} (${f.fix})`);
    if (r.tests.command && r.tests.code !== 0) high.push(`tests fail: ${r.tests.command} exited ${r.tests.code}\n${r.tests.tail}`);
    if (high.length) out.push(...high); else { state.passed = now; g.save(); }
  }
  return out;
}

/** Claude Code also submits prompts on its own (a scheduled job). It records who started the turn only after the prompt
 *  hook has run, so an approval is checked at the next hook and taken back if no person started it. */
function takeBackHostTurn(g, input) {
  const { state } = g;
  if (!state.turn) return;
  const row = (read(input.transcript_path || '') || '').split('\n').find((l) => l.includes('"type":"user"') && l.includes(`"promptId":"${state.turn}"`) && l.includes('"turnOrigin"'));
  if (!row && input.hook_event_name !== 'Stop') return; // not written yet
  let turnOrigin, promptSource;
  try { ({ turnOrigin, promptSource } = JSON.parse(row)); } catch { /* an older Claude Code: nothing says otherwise */ }
  if (['scheduled', 'task_notification'].includes(turnOrigin) || promptSource === 'system') { g.log('approval-taken-back', { why: `turn started by ${turnOrigin || promptSource}` }); delete state.plan; delete state.free; }
  delete state.turn;
  g.save();
}

function onPrompt(g, input) {
  const { top, state } = g;
  const text = String(input.prompt || '').replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  if (/^<[\w-]+/.test(text)) return null; // a notification, not a person
  // The user may edit files between turns, so each turn starts from what is there now, except for changes already caught.
  const fresh = snapshot(top);
  for (const [f, was] of Object.entries(state.caught || {})) {
    if (was === null ? !(f in fresh.files) : sig(top, f) === was) delete state.caught[f]; // put back
    else if (was === null) delete fresh.files[f]; else fresh.files[f] = was;
  }
  state.turnStart = fresh;
  delete state.free;
  let say = null;
  const person = process.env.SKILLHAWK_UNATTENDED !== '1';
  if (NO_PLAN.test(text) && person) { state.free = true; state.turn = input.prompt_id; delete state.caught; g.log('no-plan', { words: text.slice(0, 200) }); say = 'Plan gate: off for this message, at the user\'s request.'; }
  else if (APPROVE.test(text) && person) {
    const p = newestPlan(top);
    if (!p) say = `Plan gate: nothing to approve, plans/ has no plan. ${HOW}`;
    else if (!p.reqs.length || p.progress === null) say = `Plan gate: ${p.file} cannot be approved yet. It needs numbered requirements (- R1: ...) and a last section "## Progress".`;
    else {
      const early = Object.keys(state.caught || {});
      if (state.plan !== p.file || state.done) { state.start = { ...fresh, files: { ...fresh.files } }; delete state.review; delete state.passed; }
      Object.assign(state, { plan: p.file, hash: p.hash, turn: input.prompt_id });
      delete state.done; delete state.caught;
      g.log('approved', { plan: p.file, hash: p.hash, words: text, reqs: p.reqs });
      say = `Plan gate: the user approved ${p.file} (${p.reqs.join(', ')}).${early.length ? ` Already changed before approval: ${early.join(', ')}.` : ''}`;
    }
  } else if (/^(approve|yes|ok|lgtm|go ahead)\b/i.test(text) && locked(g) && newestPlan(top)) say = 'Plan gate: this did not approve the plan. Only the word "approve" on its own does. If the message asks for a change, update the plan first.';
  g.save();
  return say && { systemMessage: say, hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: say } };
}

function beforeTool(g, input) {
  const { top, state } = g, t = input.tool_input || {}, why = locked(g);
  if (t.command !== undefined) {
    if (!state.free && OWN_COMMANDS.test(t.command)) return 'the plan gate and its settings are the user\'s to change. They can run `npx skillhawk gate off`';
    if (why && (COMMIT.test(t.command) || PUSH.test(t.command)) && !(state.done && !COMMIT.test(t.command))) return why;
    if (!state.free && PUSH.test(t.command)) { const left = unfinished(g); if (left.length) return `not ready to push:\n- ${left.join('\n- ')}`; }
    return null;
  }
  const f = path.relative(top, real(path.resolve(input.cwd || top, t.file_path || t.notebook_path || ''))).split(path.sep).join('/');
  if (!state.free && OWN_FILES.test(f)) return 'the plan gate and its settings are the user\'s to change';
  if (f.startsWith('..') || path.isAbsolute(f) || isPlan(f)) return null;
  if (!why && input.agent_id && !(state.builders ||= []).includes(input.agent_id)) { state.builders.push(input.agent_id); g.save(); }
  return why;
}

/** A shell command can write files in endless ways, so look at the result instead of guessing from the command. */
function afterShell(g) {
  const { top, state } = g, why = locked(g);
  if (!why || !state.turnStart) return null;
  const files = changedSince(top, state.turnStart);
  if (!files.length) return null;
  const fresh = files.filter((f) => !(f in (state.caught || {})));
  if (fresh.length) { state.caught = { ...state.caught, ...Object.fromEntries(fresh.map((f) => [f, state.turnStart.files[f] || null])) }; g.save(); g.log('changed-without-approval', { files: fresh.slice(0, 50) }); }
  return `changed without an approved plan: ${files.slice(0, 8).join(', ')}. If your command did this, undo exactly that. If it did not, these are the user's own edits: leave them and say so. Then: ${why}`;
}

function onStop(g, input) {
  const { state } = g;
  if ((input.background_tasks || []).some((b) => b.status === 'running')) return null; // waiting for a reviewer or a build
  let left = [];
  const early = afterShell(g);
  if (early) left = [early];
  else if (!state.free && !locked(g) && changedSince(g.top, state.start).length) {
    left = unfinished(g);
    if (!left.length) { state.done = true; g.save(); g.log('finished', { plan: state.plan, code: codeHash(g) }); return null; }
  }
  if (!left.length) return null;
  // One push back per turn, then the user is told directly, whatever the agent says.
  if (input.stop_hook_active) return { systemMessage: `Plan gate: not finished.\n- ${left.join('\n- ')}` };
  return `not finished:\n- ${left.join('\n- ')}\nFinish it, or tell the user plainly what is not done. If you stopped to ask the user something, ask it again.`;
}

/** One hook event in, one answer out: a string refuses (exit 2), an object is printed as JSON, null says nothing. */
export function answer(input) {
  const g = open(input.cwd || process.cwd());
  if (!g) return null;
  const event = input.hook_event_name;
  if (event === 'UserPromptSubmit') return onPrompt(g, input);
  takeBackHostTurn(g, input);
  if (event === 'PreToolUse') { const no = beforeTool(g, input); if (no) g.log('refused', { tool: input.tool_name, why: no.split(/\. |\n/)[0].slice(0, 200) }); return no; }
  if (event === 'PostToolUse' || event === 'PostToolUseFailure') return afterShell(g);
  if (event === 'SubagentStop') {
    const v = [...String(input.last_assistant_message || '').matchAll(/verdict\W+(not[ -]ready|ready)\b/gi)].pop();
    if (!v || !g.state.start || (g.state.builders || []).includes(input.agent_id)) return null; // whoever wrote code does not review it
    g.state.review = { code: codeHash(g), ready: !/^not/i.test(v[1]) };
    g.save(); g.log('reviewed', { agent: input.agent_id, verdict: v[1].toUpperCase(), code: g.state.review.code });
    return null;
  }
  return event === 'Stop' ? onStop(g, input) : null;
}

/** Add or remove the gate's hooks in a Claude Code settings file; everything else in the file stays. */
export function wire(file, on) {
  const cur = JSON.parse(read(file) || '{}'), hooks = cur.hooks || {};
  for (const [event, matcher] of Object.entries(EVENTS)) {
    const rest = (hooks[event] || []).map((h) => ({ ...h, hooks: (h.hooks || []).filter((x) => !OURS.test(String(x.command))) })).filter((h) => h.hooks.length);
    if (on) rest.push({ ...(matcher && { matcher }), hooks: [{ type: 'command', command: CMD, timeout: 900, ...(event === 'PreToolUse' && { onFailure: 'block' }) }] });
    if (rest.length) hooks[event] = rest; else delete hooks[event];
  }
  if (Object.keys(hooks).length) cur.hooks = hooks; else delete cur.hooks;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(cur, null, 2)}\n`);
}

export async function run(args, flags = {}) {
  if (flags.hook) {
    const a = answer(JSON.parse(fs.readFileSync(0, 'utf8')));
    if (typeof a === 'string') { process.stderr.write(`skillhawk gate: ${a}\n`); process.exitCode = 2; } else if (a) console.log(JSON.stringify(a));
    return;
  }
  const g = open(process.cwd());
  if (!g) throw new Error('skillhawk gate needs a git repository');
  const files = ['settings.json', 'settings.local.json'].map((f) => path.join(g.top, '.claude', f));
  if (args[0] === 'on') {
    const file = files[flags.local ? 1 : 0];
    wire(file, true);
    console.log(`Plan gate on: ${path.relative(g.top, file)}${flags.local ? ' (only you)' : ' (commit it to turn it on for the team)'}\nRestart Claude Code in this folder. Then the agent plans first, and you type "approve" to let it write code.\nFor a small change, start your message with "no plan". Turn it off: npx skillhawk gate off\nFaster hooks: npm install -g skillhawk`);
  } else if (args[0] === 'off') {
    for (const f of files) if (fs.existsSync(f) && OURS.test(read(f))) { wire(f, false); console.log(`Plan gate off: ${path.relative(g.top, f)}`); }
  } else if (args[0] === 'log') {
    console.log((read(g.logFile) || 'nothing logged yet').trim());
  } else if (args[0]) throw new Error('usage: skillhawk gate [on [--local] | off | log]');
  else {
    const on = files.some((f) => OURS.test(read(f) || '')), why = locked(g);
    const left = g.state.plan && (!why || g.state.done) ? unfinished(g) : [];
    console.log(`Plan gate: ${on ? 'on' : 'off (turn it on: npx skillhawk gate on)'}\nPlan: ${g.state.plan ? `${g.state.plan}, ${why && !g.state.done ? 'needs approval again' : 'approved'}` : 'none approved'}`);
    if (g.state.plan) console.log(left.length ? `Left to do:\n- ${left.join('\n- ')}` : why && !g.state.done ? '' : 'Everything in the plan has evidence, a review and passing tests.');
    if (left.length) process.exitCode = 1;
  }
}
