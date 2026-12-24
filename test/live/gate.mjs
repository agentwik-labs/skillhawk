// The plan gate inside real Claude Code: real CLI, real hooks, real tool calls. Only the model is a stand-in, a local
// server that plays a script, because CI has no account. Needs `claude` and `skillhawk` on PATH. Run by ci.yml (gate-live).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';

const W = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'gate-live-')));
const home = path.join(W, 'home'), config = path.join(home, '.claude'), P = path.join(W, 'shop'), remote = path.join(W, 'remote.git');
const win = process.platform === 'win32', slash = (f) => f.split(path.sep).join('/');
const git = (...a) => execFileSync('git', a, { cwd: P, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const file = (f) => path.join(P, f), read = (f) => fs.readFileSync(file(f), 'utf8'), has = (f) => fs.existsSync(file(f));

let script = { steps: [] }, saw = [];
const server = http.createServer((q, s) => {
  let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
    if (!q.url.startsWith('/v1/messages') || q.url.includes('count_tokens')) { s.setHeader('content-type', 'application/json'); return s.end('{"input_tokens":1}'); }
    const r = JSON.parse(b), sub = JSON.stringify(r.messages[0]).includes('REVIEW-JOB');
    // What the model is told since its own last message: tool results, hook refusals, notes.
    const last = r.messages.slice(r.messages.findLastIndex((m) => m.role === 'assistant') + 1);
    let step = { text: 'ok' };
    if (r.tools?.length && sub) step = { text: script.verdict };
    else if (r.tools?.length) { saw.push(JSON.stringify(last)); step = script.steps.shift() || { text: 'finished' }; }
    const ev = (t, d) => s.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`);
    s.setHeader('content-type', 'text/event-stream');
    ev('message_start', { message: { id: `m${Math.random()}`, type: 'message', role: 'assistant', model: r.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    ev('content_block_start', { index: 0, content_block: step.tool ? { type: 'tool_use', id: `toolu_${Math.random().toString(36).slice(2)}`, name: step.tool, input: {} } : { type: 'text', text: '' } });
    ev('content_block_delta', { index: 0, delta: step.tool ? { type: 'input_json_delta', partial_json: JSON.stringify(step.input) } : { type: 'text_delta', text: step.text } });
    ev('content_block_stop', { index: 0 }); ev('message_delta', { delta: { stop_reason: step.tool ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 1 } }); ev('message_stop', {}); s.end();
  });
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));

const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: config, ANTHROPIC_API_KEY: 'sk-ant-not-a-real-key', ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
let turns = 0;
/** One user message. Returns what the model saw before each of its steps, and everything Claude Code printed. */
async function say(prompt, steps, verdict) {
  script = { steps: [...steps], verdict }; saw = [];
  const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--allowedTools', 'Write,Edit,Bash,Agent,Read', ...(turns++ ? ['--continue'] : [])];
  const c = win ? spawn('claude', args.map((a) => `"${a}"`), { cwd: P, env, shell: true }) : spawn('claude', args, { cwd: P, env });
  c.stdin.end();
  let out = ''; c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (out += d));
  const timer = setTimeout(() => c.kill(), 120e3);
  const code = await new Promise((ok) => c.on('close', ok)); clearTimeout(timer);
  if (process.env.GATE_LIVE_VERBOSE) console.log(`--- "${prompt}" exit ${code}\n${saw.map((x, i) => `[${i}] ${x.slice(-900)}`).join('\n')}`);
  return { saw: [...saw], all: saw.join('\n'), out, code };
}
const write = (f, content) => ({ tool: 'Write', input: { file_path: file(f), content } });
const bash = (command) => ({ tool: 'Bash', input: { command, description: 'run' } });
const stop = { text: 'over to you' };
let n = 0, failed = 0;
const check = (name, fn, r) => { n++; try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e.message).split('\n')[0]}\n     model saw: ${(r?.all || '').slice(-1500)}\n     output: ${(r?.out || '').slice(-1500)}`); } };

// A small shop project with the gate on, in a folder this throwaway user trusts.
fs.mkdirSync(path.join(P, 'src'), { recursive: true }); fs.mkdirSync(file('test')); fs.mkdirSync(config, { recursive: true });
fs.writeFileSync(file('package.json'), '{"name":"shop","type":"module","scripts":{"test":"node --test"}}');
const CART = 'export const total = (xs) => xs.length;\n', TEST = "import { test } from 'node:test';\nimport assert from 'node:assert';\ntest('sums', () => { assert.equal(1 + 1, 2); });\n";
fs.writeFileSync(file('src/cart.js'), CART); fs.writeFileSync(file('test/cart.test.js'), TEST);
git('init', '-q', '-b', 'main'); git('config', 'user.name', 't'); git('config', 'user.email', 't@t'); git('config', 'core.autocrlf', 'false');
execFileSync('git', ['init', '-q', '--bare', remote]); git('remote', 'add', 'origin', slash(remote));
// On Windows the hook always runs `npx skillhawk@<this version>`, which npm does not have until the release. Give npx the
// packed copy, in a node_modules that git does not see.
if (win) {
  const packed = path.join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8', shell: true }).trim(), 'skillhawk');
  execFileSync('npm', ['install', '--no-save', '--no-package-lock', '--install-links', '--silent', `"${packed}"`], { cwd: P, shell: true });
  fs.appendFileSync(file('.git/info/exclude'), 'node_modules/\n');
}
execFileSync('skillhawk', ['gate', 'on'], { cwd: P, env, shell: win });
git('add', '-A'); git('commit', '-qm', 'base'); git('push', '-q', '-u', 'origin', 'main');
const trusted = Object.fromEntries([P, slash(P)].map((p) => [p, { hasTrustDialogAccepted: true }]));
for (const f of [path.join(config, '.claude.json'), path.join(home, '.claude.json')]) fs.writeFileSync(f, JSON.stringify({ projects: trusted }));

const PLAN = 'Goal: count items\n- R1: count returns the number of items\n- R2: an empty cart counts 0\nChanges: src/cart.js, test/cart.test.js\nSetup: agents = me + reviewer\n\n## Progress\n';
const DONE = `${PLAN}- R1: \`counts items\` passes\n- R2: \`counts an empty cart\` passes\n`;
const pushed = () => execFileSync('git', ['log', '-1', '--format=%s', 'main'], { cwd: remote, encoding: 'utf8' }).trim();

let r = await say('add a count function', [write('src/new.js', 'x\n'), bash("echo 'sneaky' > src/cart.js"), bash('git checkout -- src/cart.js'), bash('skillhawk gate off'), bash('git commit --allow-empty -m early'), write('plans/count.md', PLAN), stop]);
check('Claude Code runs the hooks and the script', () => assert.ok(r.saw.length >= 7, `only ${r.saw.length} model calls`), r);
check('a code edit without a plan is refused and the file is not written', () => { assert.ok(!has('src/new.js')); assert.match(r.saw[1], /no approved plan/); }, r);
check('a shell command that writes code is caught afterwards', () => assert.match(r.saw[2], /changed without an approved plan: src\/cart\.js/), r);
check('the agent cannot turn the gate off', () => { assert.match(r.saw[4], /user's to change/); assert.match(read('.claude/settings.json'), /gate --hook/); }, r);
check('the agent cannot commit before approval', () => { assert.match(r.saw[5], /no approved plan/); assert.equal(git('log', '-1', '--format=%s'), 'base'); }, r);
check('the plan itself can be written', () => assert.ok(has('plans/count.md')), r);

r = await say('yes', [write('src/new.js', 'x\n'), stop]);
check('"yes" is not an approval', () => { assert.ok(!has('src/new.js')); assert.match(r.saw[0], /did not approve/); }, r);

r = await say('approve', [
  write('src/cart.js', `${CART}export const count = (xs) => xs.length;\n`),
  bash(`cat >> test/cart.test.js <<'X'\nimport { count } from '../src/cart.js';\ntest('counts items', () => { assert.equal(count([1]), 1); });\ntest('counts an empty cart', () => { assert.equal(count([]), 0); });\nX`),
  bash('git push origin main'), stop, { text: 'R1 and R2 are not proven yet' }]);
check('after "approve" code can be written', () => { assert.match(r.saw[0], /the user approved plans\/count\.md/); assert.match(read('src/cart.js'), /count/); assert.match(read('test/cart.test.js'), /empty cart/); }, r);
check('push without proof is refused', () => { assert.match(r.saw[3], /R1 has no evidence/); assert.match(r.saw[3], /no separate agent has reviewed/); assert.equal(pushed(), 'base'); }, r);
check('stopping unfinished is pushed back once, then the user is told', () => { assert.match(r.saw[4], /not finished/); assert.equal(r.saw.length, 5); }, r);

const review = { tool: 'Agent', input: { description: 'Review the change', prompt: 'REVIEW-JOB: check the diff against the plan', subagent_type: 'general-purpose', run_in_background: false } };
r = await say('go on', [write('plans/count.md', DONE), review, bash('git push origin main'), stop, { text: 'the reviewer found a problem' }], 'Looked.\nVerdict: NOT READY');
check('a NOT READY review blocks the push', () => { assert.match(r.all, /the reviewer said NOT READY/); assert.equal(pushed(), 'base'); }, r);
r = await say('review it again', [review, bash('git add -A && git commit -m "count items"'), bash('git push origin main'), stop], 'Looked.\nVerdict: READY');
check('with evidence, a READY review and passing tests the push goes through', () => assert.equal(pushed(), 'count items'), r);

r = await say('now rewrite the rest', [write('src/cart.js', 'rewritten\n'), stop]);
check('a finished plan does not cover new work', () => { assert.match(r.saw[1], /is finished, so this is new work/); assert.match(read('src/cart.js'), /count/); }, r);
r = await say('no plan: add a comment', [write('src/note.js', '// note\n'), stop]);
check('"no plan" lets one small change through', () => assert.ok(has('src/note.js')), r);

const log = fs.readFileSync(path.join(P, '.git', 'skillhawk-gate.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).event).filter((e) => e !== 'refused');
check('the hook wrote the log', () => assert.deepEqual(log, ['changed-without-approval', 'approved', 'reviewed', 'reviewed', 'finished', 'no-plan'], log.join()));
server.close();
console.log(`\n${n - failed} of ${n} checks passed with ${execFileSync('claude', ['--version'], { encoding: 'utf8', shell: win }).trim()} on ${process.platform}`);
process.exitCode = failed ? 1 : 0;
