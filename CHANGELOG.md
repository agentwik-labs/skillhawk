# Changelog

## 0.8.0 (unreleased)

Accuracy release. A full run on an 11,000-file TypeScript monorepo was audited claim by claim and most findings were
low value or wrong; this release fixes the causes. Every fix was then rechecked on two public monorepos (Outline and
cal.com) against the TypeScript compiler as ground truth.

### What changes for you

- **Agent setup checks** (from the newer Claude Code guidance: design the setup, not the prompt). `skillhawk rules`
  audits CLAUDE.md and AGENTS.md for lines to cut or move. `permissions` now checks auto-mode `$defaults`, allow
  rules that skip the classifier, sandbox escape settings, a cloned repo loosening the sandbox, missing deny rules for
  destructive git, and hook scripts the agent can edit. `health` has a new "Ready for agents" section (CODEOWNERS,
  a verify skill, REVIEW.md, a Stop hook, test jobs behind `if:`), shown only in repos with CLAUDE.md, AGENTS.md or
  `.claude/`; it can lower those repos' scores by a few points. `done --hook` now retries up to `--max-tries`
  (default 3, was 1) and takes `--cloud-only`.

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
