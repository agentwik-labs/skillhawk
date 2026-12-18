// "Ready for agents" health checks. Long agent sessions are only as good as the checks they must pass and who may
// change those checks, so this looks for the pieces that hold when nobody is watching.
import fs from 'node:fs';
import path from 'node:path';

const F = (severity, title, evidence, fix) => ({ section: 'agents', severity, title, evidence, fix });
const read = (root, f) => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch { return ''; } };
const json = (t) => { try { return JSON.parse(t); } catch { return null; } };
const RUNS_TESTS = /\b(npm (run )?test|pytest|go test|cargo test|check\.sh|vitest|jest)\b/;

/** Findings for a repo that agents work in (it has CLAUDE.md, AGENTS.md or .claude/); none for any other repo. */
export function agentReady(root, files) {
  const out = [];
  const has = (re) => files.some((f) => re.test(f));
  if (!has(/^(CLAUDE|AGENTS)\.md$|^\.claude\//)) return out;
  if (!has(/^(\.github\/|docs\/)?CODEOWNERS$/)) out.push(F('low', 'No CODEOWNERS', 'nobody must approve changes to CI, .claude/ or the tests', 'Add .github/CODEOWNERS for the files that decide what passes (CI, .claude/, check scripts, acceptance tests, package config) and require code-owner review on the default branch.'));
  if (!has(/^\.claude\/skills\/verify[^/]*\/SKILL\.md$/)) out.push(F('low', 'No verify skill', 'the agent has no written way to run and check the app like a user', 'Add .claude/skills/verify/SKILL.md: how to start the app, what to click or call, and what "works" looks like.'));
  if (!has(/^(\.claude\/)?REVIEW\.md$/)) out.push(F('info', 'No REVIEW.md', 'reviewers (people or a fresh agent) have no shared bar for a failing review', 'Add REVIEW.md: what counts as a failure here, file-and-line evidence required, skip what CI checks, at most five nits.'));
  if (!json(read(root, '.claude/settings.json'))?.hooks?.Stop) out.push(F('info', 'No Stop hook', 'an agent can say "done" without the checks running', 'Add a Stop hook that runs your checks and exits 2 on failure, e.g. npx -y skillhawk done --hook --max-tries 3.'));
  for (const f of files.filter((x) => /^\.github\/workflows\/.+\.ya?ml$/.test(x))) {
    // A skipped job counts as passed for branch protection, so a job that runs the tests must always run.
    for (const [, name, body] of read(root, f).matchAll(/^ {2}([\w-]+):[ \t]*\n((?:(?: {4,}.*)?\n)*)/gm)) {
      if (/^ {4}if:/m.test(body) && RUNS_TESTS.test(body)) out.push(F('medium', 'Test job can be skipped', `${f}: job "${name}" has an if: condition`, 'Run the required job always and skip steps inside it instead.'));
    }
  }
  return out;
}
