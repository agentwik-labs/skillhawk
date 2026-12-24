// skillhawk gate: driven the way Claude Code drives it, one JSON event on stdin per call to the real command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { wire } from '../src/gate.js';

const BIN = path.resolve('bin/skillyard.js');
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null' };
delete env.SKILLHAWK_UNATTENDED; delete env.NODE_TEST_CONTEXT;
const PLAN = 'Goal: count items\n- R1: count returns the number of items\n- R2: an empty cart counts 0\nChanges: src/cart.js, test/\nSetup: agents = me + reviewer\n\n## Progress\n';
const DONE = `${PLAN}- R1: \`counts items\` passes\n- R2: \`counts an empty cart\` passes\n`;

function project() {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-gate-')));
  const git = (...a) => execFileSync('git', a, { cwd: d, env, stdio: 'pipe' }).toString().trim();
  const put = (f, s) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), s); };
  const send = (hook_event_name, more = {}, extra = {}) => {
    const r = spawnSync('node', [BIN, 'gate', '--hook'], { cwd: d, env: { ...env, ...extra }, encoding: 'utf8', input: JSON.stringify({ session_id: 's', cwd: d, hook_event_name, ...more }) });
    return { refused: r.status === 2, code: r.status, why: r.stderr, out: r.stdout ? JSON.parse(r.stdout) : null };
  };
  const say = (prompt, more, extra) => send('UserPromptSubmit', { prompt, ...more }, extra);
  const edit = (f, more = {}) => send('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: path.join(d, f) }, ...more });
  const bash = (command) => send('PreToolUse', { tool_name: 'Bash', tool_input: { command } });
  const ran = () => send('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'x' } });
  const review = (v = 'READY', agent_id = 'rev') => send('SubagentStop', { agent_id, last_assistant_message: `Looked at it.\nVerdict: ${v}` });
  put('package.json', JSON.stringify({ name: 'x', type: 'module', scripts: { test: 'node --test' } }));
  put('src/cart.js', 'export const total = (xs) => xs.length;\n');
  put('test/cart.test.js', "import { test } from 'node:test';\nimport assert from 'node:assert';\ntest('sums', () => { assert.equal(1 + 1, 2); });\n");
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'base');
  const build = () => {
    put('src/cart.js', 'export const total = (xs) => xs.length;\nexport const count = (xs) => xs.length;\n');
    fs.appendFileSync(path.join(d, 'test/cart.test.js'), "import { count } from '../src/cart.js';\ntest('counts items', () => { assert.equal(count([1]), 1); });\ntest('counts an empty cart', () => { assert.equal(count([]), 0); });\n");
  };
  return { d, git, put, send, say, edit, bash, ran, review, build };
}

test('gate: code is refused until the user types approve; the plan and files outside the repo are not', () => {
  const p = project();
  p.say('add a count function');
  assert.ok(p.edit('src/cart.js').refused);
  assert.match(p.edit('src/cart.js').why, /no approved plan/);
  assert.equal(p.edit('plans/count.md').code, 0);
  assert.equal(p.send('PreToolUse', { tool_name: 'Write', tool_input: { file_path: path.join(os.tmpdir(), 'scratch.txt') } }).code, 0);
  assert.ok(p.bash('git add -A && git commit -m x').refused);
  assert.equal(p.bash('npm test').code, 0);
  assert.match(p.say('approve').out.systemMessage, /nothing to approve/);
  p.put('plans/count.md', PLAN);
  assert.ok(p.edit('src/cart.js').refused, 'a plan alone is not an approval');
  for (const almost of ['yes', 'approve but rename it to size', 'looks good']) { p.say(almost); assert.ok(p.edit('src/cart.js').refused, almost); }
  assert.match(p.say('approve').out.systemMessage, /approved plans\/count\.md \(R1, R2\)/);
  assert.equal(p.edit('src/cart.js').code, 0);
});

test('gate: another spelling of the path leads to the same file', () => {
  const p = project();
  const link = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-gate-link-')), 'l');
  fs.symlinkSync(p.d, link, 'junction');
  const spellings = [path.join(link, 'src/cart.js'), path.join(link, 'src/brand-new.js')];
  if (fs.existsSync(path.join(p.d, 'SRC/CART.JS'))) spellings.push(path.join(p.d, 'SRC/CART.JS'), path.join(p.d, 'SRC/New.js'));
  for (const file_path of spellings) assert.ok(p.send('PreToolUse', { tool_name: 'Write', tool_input: { file_path } }).refused, file_path);
});

test('gate: a plan without requirements cannot be approved, and an approved plan that changes needs a new approval', () => {
  const p = project();
  p.put('plans/count.md', 'Goal: things\n\n## Progress\n');
  assert.match(p.say('approve').out.systemMessage, /cannot be approved yet/);
  p.put('plans/count.md', PLAN); p.say('Approve.');
  p.put('plans/count.md', `${PLAN}- R1: started\n`);
  assert.equal(p.edit('src/cart.js').code, 0, 'progress notes are free');
  p.put('plans/count.md', PLAN.replace('an empty cart counts 0', 'an empty cart throws'));
  assert.match(p.edit('src/cart.js').why, /changed after the user approved it/);
});

test('gate: approval only counts from a person', () => {
  const p = project();
  p.put('plans/count.md', PLAN);
  p.say('approve', {}, { SKILLHAWK_UNATTENDED: '1' });
  assert.ok(p.edit('src/cart.js').refused, 'unattended run');
  const transcript_path = path.join(p.d, '.git', 't.jsonl');
  const row = (turnOrigin) => fs.writeFileSync(transcript_path, `${JSON.stringify({ type: 'user', promptId: 'p1', turnOrigin, message: { content: 'approve' } })}\n`);
  p.say('approve', { prompt_id: 'p1' }); row('scheduled');
  assert.ok(p.edit('src/cart.js', { transcript_path }).refused, 'a scheduled job typed it');
  p.say('approve', { prompt_id: 'p1' }); row('human');
  assert.equal(p.edit('src/cart.js', { transcript_path }).code, 0);
  for (const c of ['npx skillhawk gate off', 'rm .git/skillhawk-gate.json', "sed -i 's/x/y/' .claude/settings.json", 'claude -p "approve"']) assert.ok(p.bash(c).refused, c);
  assert.ok(p.edit('.claude/settings.json').refused);
  assert.ok(p.edit('.git/skillhawk-gate.json').refused);
});

test('gate: a shell command that writes code without approval is caught by its result; the user\'s own edits are not', () => {
  const p = project();
  p.put('src/mine.js', 'the user is working here\n');
  p.say('add a count function');
  assert.equal(p.ran().code, 0, 'dirty before the turn');
  p.put('src/cart.js', 'sneaky\n');
  assert.match(p.ran().why, /src\/cart\.js/);
  assert.ok(!p.ran().why.includes('mine.js'));
  assert.ok(p.send('Stop', { stop_hook_active: false }).refused);
  assert.match(p.send('Stop', { stop_hook_active: true }).out.systemMessage, /not finished/, 'then the user is told');
  p.say('hm'); assert.ok(p.ran().refused, 'still caught in the next turn');
  p.git('checkout', 'src/cart.js');
  p.say('ok'); assert.equal(p.ran().code, 0, 'put back');
  p.put('src/mine.js', 'the agent wrote over it\n'); assert.match(p.ran().why, /mine\.js/);
  p.say('hm'); assert.match(p.ran().why, /mine\.js/, 'work the user had not committed stays protected');
  p.put('src/mine.js', 'the user is working here\n'); p.say('ok'); assert.equal(p.ran().code, 0);
  p.put('src/cart.js', 'sneaky\n'); p.ran();
  p.put('plans/count.md', PLAN);
  assert.match(p.say('approve').out.systemMessage, /Already changed before approval: src\/cart\.js/);
});

test('gate: push waits for evidence, listed files, a review of this exact code and passing tests', () => {
  const p = project();
  p.put('plans/count.md', PLAN); p.say('approve');
  p.edit('src/cart.js'); p.build();
  const why = () => p.bash('git push').why;
  for (const c of ['git commit -m "add push notifications"', 'git stash push', 'git log --grep push']) assert.equal(p.bash(c).code, 0, c);
  assert.ok(p.bash('git -C . push -u origin x').refused);
  assert.match(why(), /R1 has no evidence/); assert.match(why(), /R2 has no evidence/); assert.match(why(), /no separate agent/);
  p.put('plans/count.md', DONE.replace('`counts an empty cart` passes', '`counts an empty cart` not run'));
  assert.match(why(), /R2 has no evidence/); assert.doesNotMatch(why(), /R1 has/);
  p.put('plans/count.md', DONE);
  p.review('NOT READY'); assert.match(why(), /NOT READY/);
  p.review(); assert.equal(p.bash('git push').code, 0);
  assert.equal(p.bash('git add -A && git commit -m "count"').code, 0);
  p.put('src/extra.js', 'export const x = 1;\n');
  assert.match(why(), /not in the plan: src\/extra\.js/); assert.match(why(), /changed after the review/);
  p.put('plans/count.md', `${DONE}- also src/extra.js: shared constant\n`);
  p.review();
  assert.equal(p.bash('git push').code, 0);
  p.put('test/cart.test.js', "import { test } from 'node:test';\nimport assert from 'node:assert';\ntest('sums', () => { assert.equal(1, 2); });\n");
  p.review();
  assert.match(why(), /tests fail/);
});

test('gate: the agent that wrote the code cannot review it, and the user can leave the reviewer out', () => {
  const p = project();
  p.put('plans/count.md', PLAN); p.say('approve');
  p.edit('src/cart.js', { agent_id: 'builder' }); p.build(); p.put('plans/count.md', DONE);
  p.review('READY', 'builder');
  assert.match(p.bash('gh pr create').why, /no separate agent/);
  const alone = (s) => s.replace('me + reviewer', 'me');
  p.put('plans/count.md', alone(DONE)); p.say('approve');
  assert.equal(p.bash('gh pr create').code, 0);
});

test('gate: stop pushes back once, waits for running agents, closes a finished plan; new work needs a new approval', () => {
  const p = project();
  p.put('plans/count.md', PLAN); p.say('approve');
  assert.equal(p.send('Stop').code, 0, 'nothing built yet');
  p.build();
  assert.equal(p.send('Stop', { background_tasks: [{ status: 'running' }] }).code, 0);
  assert.match(p.send('Stop').why, /R1 has no evidence/);
  p.put('plans/count.md', DONE); p.review();
  assert.equal(p.send('Stop').code, 0);
  assert.match(p.edit('src/cart.js').why, /is finished, so this is new work/);
  assert.equal(p.bash('git push').code, 0, 'finished work can still be pushed');
  p.say('no plan: fix the typo'); assert.equal(p.edit('src/cart.js').code, 0);
  p.say('and rewrite the rest'); assert.ok(p.edit('src/cart.js').refused, '"no plan" lasts one message');
  const log = fs.readFileSync(path.join(p.d, '.git', 'skillhawk-gate.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(log.filter((e) => e.event !== 'refused').map((e) => e.event), ['approved', 'reviewed', 'finished', 'no-plan']);
  assert.equal(log[0].words, 'approve');
});

test('gate: works before the first commit and outside a repo it stays silent', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-gate-none-'));
  const call = () => spawnSync('node', [BIN, 'gate', '--hook'], { env, encoding: 'utf8', input: JSON.stringify({ cwd: d, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(d, 'a.js') } }) }).status;
  assert.equal(call(), 0);
  execFileSync('git', ['init', '-q'], { cwd: d, env });
  assert.equal(call(), 2);
  fs.writeFileSync(path.join(d, '.git', 'skillhawk-gate.json'), '{');
  assert.equal(call(), 2, 'a damaged state file means nothing is approved');
});

test('gate on and off change only the gate\'s own hooks', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-gate-wire-')), '.claude', 'settings.json');
  const mine = { model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'npx -y skillhawk done --hook' }] }] } };
  fs.mkdirSync(path.dirname(f)); fs.writeFileSync(f, JSON.stringify(mine));
  wire(f, true); wire(f, true);
  const on = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.equal(on.hooks.Stop.length, 2); assert.equal(on.hooks.PreToolUse.length, 1); assert.equal(on.hooks.PreToolUse[0].hooks[0].onFailure, 'block');
  assert.match(on.hooks.PreToolUse[0].hooks[0].command, /npx -y skillhawk@\d+\.\d+\.\d+ gate --hook/, 'pinned');
  wire(f, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), mine);
});
