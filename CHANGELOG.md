# Changelog

## 0.9.10 (2026-12-28)

- **Vault security: update the server, then look at your members** (`skillhawk token list --org <org>`). Found by attacking our own vault:
  - Only an org admin can create or revoke tokens. Before, an editor could make a second token under another name and keep access
    after being offboarded, or delete an admin's token.
  - `offboard` and `revoke` name the access a leaver handed out that still works. This is known only for tokens made from this version on.
  - Token revokes are logged under the name of the person who did them (they were logged as anonymous), and the last admin token
    of an org cannot be removed by its own org.
  - A device report belongs to the token that first sent it, so a colleague cannot replace a failing report with a passing one.
    Refusals and changes are in the audit log. Reports still come from the device itself: they are a check, not proof.
- Teams policy: `denyCommands` covers the usual spellings: flags after other arguments, `-f` for `git push --force`, `rm -fr`, `rm -r -f`.
  Codex matches only the start of a command, so there a flag after other arguments is still not blocked; `policy compile` says so.
- License keys are checked only against our own public key; a setting meant for our tests worked in the released package too.
- **Teams policy: compile and install your policy again.** Until then `policy check` reports the installed files as changed.
  - Fixed: Gemini CLI ignored the whole command policy, because it requires a `priority` on every rule and ours had none.
    Blocked commands were not blocked in Gemini CLI in earlier versions, and `policy check` did not say so.
  - Fixed: `denyReads` was left out for Codex and Gemini CLI without a word. Both now get it.
  - `denyReads` means any folder at any depth on every agent (`.env` also covers `packages/api/.env`). `~/` and full paths work too.
    GitHub Copilot used to ask, not refuse, for a file in a subfolder.
  - `policy compile` now lists what the policy asks for that an agent will not enforce.
  - Tested with the policy installed in Claude Code 2.1.358 and Copilot CLI 1.0.129, in Gemini CLI 0.74.1's own policy engine, and
    with the same paths in the Codex 0.159.3 sandbox on macOS.

## 0.9.9 (2026-12-24)

- Teams: the vault now says so when more people have access than the license covers. It is a note to the admin; nobody is
  blocked. A person in two orgs counts once, and service tokens and the first `owner` token do not count.
- Fixed five false alarms in `rules`, found by reading every warning it gave on 11 public repos: an example folder layout is no
  longer called a stale copy of the repo; a reason after a dash or on the next line counts as a reason; rules about secrets need
  none; a list of principles is not a procedure; a line in both CLAUDE.md and AGENTS.md is reported once.
- Fixed four false alarms, found by running Skillhawk on awslabs/aidlc-workflows:
  - `done`: renaming or splitting a test file no longer counts as deleting it. Tests are matched by name across files, so the
    finding now says which tests are gone and how many assertions were really lost.
  - `secure` and `review`: an attack used as a file name in backticks (`IGNORE ALL PREVIOUS INSTRUCTIONS.md`) is a warning, not a
    grade F. Any other text inside the backticks still counts as an attack.
  - `clean`: `import { type A }` and `import type { A }` are checked for `A`, not for `type`.
  - `secure`: the pin advice drops the old version first (`tool==1.2.3`, not `tool@latest==1.2.3`) and keeps scoped names.
- Fixed: on Windows, `done --run` and the Stop hook could not start npm and always reported failing tests.
- **New: `skillhawk gate`**, a plan gate for Claude Code. `gate on` adds hooks that refuse code edits until you type `approve`, and
  take the approval back if the approved part of the plan changes. A shell command that writes code anyway is caught by its result.
  Push and PR wait until every requirement has evidence, every changed file is in the plan, a separate agent has reviewed that
  exact code, and `skillhawk done` passes with the tests. The log is written by the hook, not by the agent (`gate log`).
  Start a message with "no plan" for a small change. The idea comes from the hooks in awslabs/aidlc-workflows (MIT-0).
- Teams policy: `"apiKeys": "forbid"` now blocks API keys in Claude Code, not only reports them. The compiled settings require a
  claude.ai sign-in, and Claude Code then refuses to start on `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or `apiKeyHelper`
  ([docs](https://code.claude.com/docs/en/authentication)). Compile and install the policy again: until then, `policy check`
  reports the installed file as changed. Leave `apiKeys` unset on machines that should bill a key, such as some CI runners.
- `agents` now says what it cannot see: agents scheduled in the cloud leave nothing on this machine, so it links to the page where Claude Code lists yours.

## 0.9.8 (2026-12-22)

- **Grades: false contradictions are gone.** `review` called two lines a contradiction when they only shared words. On 375 public skills it reported 24, and none was real. It now needs one rule to forbid the same action on the same thing that the other orders. 23 of those skills get a better grade, none a worse one. Grades from 0.9.7 and earlier are not comparable for skills that had this finding.
- Grades: a skill that talks about TODO comments, or shows one in a code block, is no longer marked unfinished. A TODO left to fill in still is.
- Script review follows shell quoting that nests or runs over lines. On 210 public scripts it reported 404 unquoted variables; shellcheck agreed with 2. It now finds all 4 that shellcheck does and few others. "Unused function" reports fell from 88 to 5 for the same reason.
- A vague phrase in quotation marks ("it is probably fine") is no longer counted as the skill's own wording.
- `done` also catches checkers silenced with a comment (`eslint-disable`, `@ts-ignore`, `noqa`, `nolint` and others), empty catch blocks, and functions left as "not implemented". Silencing a secret scanner and "not implemented" are high, so the Stop hook sends the agent back. Moved code is not counted as new, and a finding never quotes the line. The idea comes from the floor guard in addyosmani/agent-skills (MIT); the code is ours.
- The public index records which version graded it.

## 0.9.7 (2026-12-22)

- `skillhawk brief`: a clean result now lists what was checked and one next command.
- skillhawk.ai: a page per skill category with its grades; skill page titles and descriptions that fit in search results; the 30-day guarantee next to the buy buttons.

## 0.9.6 (2026-12-21)

- `skillhawk rules` now flags a path in CLAUDE.md or AGENTS.md that is no longer in the repo (the code moved and the rule did not). Paths git ignores, and lines about things that must stay gone, are skipped. A CLAUDE.md that links to AGENTS.md is reported once.

## 0.9.5 (2026-12-21)

- **Teams can be bought online** once the Stripe links are in `web/config.js`; until then the site still says waitlist and pilot.
- Teams subscription keys renew themselves near their end date (`skillhawk license renew` does it now). The request sends the license key and nothing else; keys issued by hand never call the server.
- README: setup for Claude Code, Codex, Gemini CLI, Cursor, VS Code, Copilot CLI, Claude Desktop and any other MCP client.
- skillhawk.ai: terms, refunds and privacy pages; the Autopilot page says which features you turn on in setup.

## 0.9.4 (2026-12-21)

- **New: `skillhawk context`.** Shows what your setup (plugins, skills, MCP servers, CLAUDE.md) adds to every Claude Code request and which parts your logs show you never use. `--measure` splits it exactly with one-word requests; `--fix` turns off plugins you never use (a plugin you use is never touched); `--undo` puts it back. Measured on our own machine: 675 fewer tokens on every request after `--fix`, 13.9M tokens a month.
- **Leaner MCP server:** connecting Skillhawk to Claude Code now adds 256 tokens per request instead of 483. Instructions are one line, and only tools that work in the current folder are listed.
- Teams pricing on skillhawk.ai: a 30-day pilot at your team's monthly price, credited to the first year.

## 0.9.3 (2026-12-18)

- **Security doctrine** for `secure` (docs/security-doctrine.md): every finding shows its line and a confidence (confirmed, likely, possible); illustrations, placeholder secrets, warned-against commands and relative fetches are dismissed and counted; test, example and docs folders never fail `--gate`; `.skillhawkignore` remembers your triage with reasons.
- Fewer false alarms found on large public repos: committed .env files are high only when they hold a real secret; skill broken-link checks skip examples, placeholders, generated output, GitHub-relative links and code paths that exist in the repo.
- `secure --json` and `review --json` print JSON on stdout.

## 0.9.2 (2026-12-18)

From the launch-readiness test (a fake machine with 35 planted problems, Anthropic's 20 skills, Express, Requests and
18 edge cases). **If you ran `logs-secrets` or `checkup` with 0.9.1 or earlier, run them again**: keys printed on the
second or later line of a tool's output (`cat .env`) were not found, so `--redact` left them in place.

### Fixed

- `logs-secrets`, `--redact` and `checkup` find `NAME=value` keys on every line of a tool's output, not only the first.
  A live Stripe key is found even when its random part has no digit.
- `secure` catches attacks written as instructions in SKILL.md and other docs, not only in scripts: `curl … | bash`
  with an address, reading `~/.ssh` or `~/.aws/credentials`, and telling the agent to send credential files somewhere.
  `base64 -d | sh` counts as running encoded code. Lines that warn against the pattern, official installers and a
  skill's eval data are shown as warnings, not blocks.
- `review` grades a skill F when `secure` finds a critical problem in it, and lists why; a malicious skill graded A.
- `review` no longer reports contradictions from lines that are mostly inline code, or high ones from clauses cut out of
  long reference paragraphs (Anthropic's `pptx` went from F to C). A description that says "when building…" says when
  to use the skill. A script shown run as `python scripts/x.py` is not flagged as missing a shebang or exec bit.
- `review` stays fast on huge skills: an 8 MB SKILL.md takes 2 s instead of not finishing.
- `health` skips the health-endpoint, rate-limit and migration checks for a library (a published package with no start
  script, Dockerfile or Procfile), and skips an unreadable folder instead of exiting.
- `permissions` reports a settings file that is not valid JSON (Claude Code ignores all of it) instead of "no settings".
- Teams commands say Teams is not on sale yet and point to the waitlist, instead of "Get a key".
- `review` and `compile` say "no such folder" for a path that does not exist.

## 0.9.1 (2026-12-18)

From an adversarial test of `logs-secrets` and `checkup`. **If you ran `logs-secrets --redact` with 0.9.0 or earlier, run
it again with 0.9.1**, and rotate any key it finds: earlier versions could report "Redacted" and leave part of a secret.

### Fixed

- `--redact` removes the whole secret: URL passwords containing `@`, `/`, `#` or starting with `; values with `!` or `#`
  after `NAME=`; private keys split across two log lines, cut short, encrypted (`Proc-Type`), PGP, or with numbered lines.
- `--redact` keeps every byte outside a secret (files that are not UTF-8 were corrupted), keeps the file's modified time,
  and no longer replaces a linked log with a copy: links are listed for you to fix by hand. A folder it cannot write is
  reported and the run goes on; any failure exits 1.
- `--redact --json` now redacts (it only printed).
- Newly found: JSON `"password": "…"`, bare `password:`, `token=`, `api_key =`, Bearer tokens, JWTs, GitLab, npm,
  Hugging Face, SendGrid, Slack app and Stripe webhook secrets, `curl -u user:pass`, `mysql -p…`.
- No longer flagged: pagination and cache tokens, file paths, and words like `task-`, `disk-` before a long id.
- Previews show only the kind and length for passwords, assignments and keys (they showed the first 4 characters).
- `agents` masks passwords in the commands it prints.
- `checkup`: model names are kept only when they are model ids (a Bedrock ARN or gateway URL becomes "other model").
  `--hide-names` uses a new random salt each run, drops file extensions and hides commit ids.

### Not covered yet

A key stored as a JSON array of lines; the same secret URL-encoded or base64-encoded.

## 0.9.0 (2026-12-18)

### Added

- `skillhawk rules`: lines in CLAUDE.md and AGENTS.md that newer models do not need.
- `skillhawk checkup`: every check on this machine in one file, with no keys, prompts or code in it. `checkup report`
  turns files from many machines into one HTML report. [What is in the file](docs/checkup-data.md).

### What changes for you

- **Agent setup checks** (from the newer Claude Code guidance: design the setup, not the prompt). `skillhawk rules`
  audits CLAUDE.md and AGENTS.md for lines to cut or move. `permissions` now checks auto-mode `$defaults`, allow
  rules that skip the classifier, sandbox escape settings, a cloned repo loosening the sandbox, missing deny rules for
  destructive git, and hook scripts the agent can edit. `health` has a new "Ready for agents" section (CODEOWNERS,
  a verify skill, REVIEW.md, a Stop hook, test jobs behind `if:`), shown only in repos with CLAUDE.md, AGENTS.md or
  `.claude/`; it can lower those repos' scores by a few points. `done --hook` now retries up to `--max-tries`
  (default 3, was 1) and takes `--cloud-only`.
- **Dollar figures move, mostly down.** `usage`, `tokens`, `agents` and `savings` priced every Opus model at $15/$75 per
  million tokens. Each Claude model now has its own price (Opus 5.5: $4/$20), including 1-hour cache writes, fast mode and
  US-only inference. A `--weekly-cap` or `--session-cap` you set by hand was in the old dollars: set it again. A model
  with no price on file is named.
- **More is counted.** Subagent logs were skipped by `usage`, `tokens` and `logs-secrets`. `logs-secrets` also reads saved
  tool output and prompt history.
- **Less is counted twice.** A request copied into a resumed session, or written once per content block, counts once.

### Fixed

- `logs-secrets --redact`: a private key is removed whole, not only its `BEGIN` line. **If you redacted a private key
  with 0.8.0 or earlier, the key itself is still in the log.** Run it again; blocks already missing their `BEGIN` line
  are not found, so also search your logs for `END` `PRIVATE KEY`. Rotate the key either way.
- `logs-secrets`: finds single-case secrets (hex), passwords in connection URLs, and lowercase names such as
  `aws_secret_access_key`. Expect more findings.
- `brief`: checks for agents billing an API key, as the website says, and names any check that could not run instead of
  saying "Nothing needs you."
- `done`: `toBeTruthy()`, `toBeDefined()` and `not.toThrow()` on real code no longer count as assertions that cannot
  fail, so the Stop hook does not block them. Replacing a specific assertion with one of them is a medium finding.

## 0.8.0 (2026-12-08)

Accuracy release. A full run on an 11,000-file TypeScript monorepo was audited claim by claim and most findings were
low value or wrong; this release fixes the causes. Every fix was then rechecked on two public monorepos (Outline and
cal.com) against the TypeScript compiler as ground truth.

### What changes for you

- **Health scores and grades move.** Findings that were wrong are gone, test files and seed scripts drop to low,
  and some real problems are now found (import cycles through `@/` aliases, code past the old file cap). A score from
  0.8.0 is not comparable with one from 0.7.x. Autopilot treats the first score after an upgrade as a new baseline and
  does not send a "health dropped" alert for it; the weekly report says the checks changed.
- **Skill grades move.** False broken links and false contradictions are gone, so some skills gain a grade. A new check,
  `rule-against-its-statistic`, means a skill whose rule quotes a number that argues against it (for example
  "Leave semicolons off (55% do)") can no longer grade A. Badges and `ci --gate` results can change on upgrade.
- **Style rules follow your config.** `setup` and `clean standards` read Prettier (file or `package.json` key, with
  Prettier's defaults for missing keys), then ESLint, then `.editorconfig`, before counting lines. A repo with
  `.prettierrc` set to `{}` now gets Prettier's defaults (double quotes, semicolons) even if the code is single-quoted.
  A style counted from the code needs a 70% majority, otherwise it is reported as mixed and no rule is written.
- **Output additions** (nothing removed): health JSON has `version`, `classes` and per-finding `file`/`class`;
  health text has a `files:` line; `map.json` has `skipped`, `typeImports` and `typeDeps`; `map` prints a
  `skipped …` line when it leaves files out. Two health titles changed: "X of N production files no test mentions" and
  `No plain "test" script` (low) when `test:*` scripts or a runner config exist.
- **Speed.** `map` keeps up to 20,000 files (was 5,000) and `health` reads up to 6,000 files for its design checks (was
  1,500), so large repos take longer: about 7% on a 7,700-file repo.
- **`brain` rescans your session logs once** (cache version 2).

### Fixed

- `map`: no silent truncation. Source is kept before tests, then docs and generated files; anything left out is printed
  and recorded with its top-level folders. Multi-line `import { … } from` statements are parsed, and tsconfig/jsconfig
  `paths` aliases resolve from the nearest config, following `extends`. On Outline: 100% of import specifiers seen
  (was 95.7%; multi-line 9.2%), 13,469 of 13,471 in-repo imports resolved to the same file as `tsc` (was 27.8%), and no
  dependency the compiler would not resolve.
- `health`, function length: a small JS/TS lexer replaces the brace counter (strings, template literals, regexes,
  comments, JSX, overload signatures, return and generic types). Against the TypeScript AST on Outline and cal.com: 2
  of 6,083 function lengths wrong (was 212), none falsely over 80 lines, none missed.
- `health`: files are classified as production, test, seed/tooling or prototype/sandbox, and production findings come
  first. Health routes under a prefix (`/api/health`, `/_health`, `@Get("health")`), in-repo logger modules,
  placeholder URLs (example.com, `.test`), `test:*` scripts and type-only import cycles are no longer reported wrongly.
  Line counts match `wc -l`.
- `review`: links resolve against the repo root as well as the skill folder; example links inside inline code are
  ignored; "contradictions" need opposing rules about the same subject (tabs-vs-spaces only on indentation lines).
- `compile`: links inside code blocks and inline code are copied unchanged (they were rewritten, and the content check
  failed with "1 code block missing").
- `brain`: sessions are matched to a repo by its git remote (or its root folder name), so clones and worktrees at
  other paths find them.

### Added

- `skillhawk done`: is the agent's "done" true? Deleted or skipped tests, fewer or no-op assertions, a test script or CI
  step that can no longer fail; `--run` runs the tests; `--hook` is a Claude Code Stop hook.
- `skillhawk permissions`: Claude Code and Codex permission rules that look narrow but are not.
- Teams on skillhawk.ai: $10 per developer a month (waitlist).

### Known limits

- Function length is still a lexer, not a type checker: an unusual shape can end a function early or late.
- An import used only as a type but not written `import type` still counts toward a cycle; telling those apart needs
  type information.
- "Service URLs hard-coded" counts links to your own product and to well-known script hosts; treat it as a pointer.
