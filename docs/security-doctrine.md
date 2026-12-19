# Security doctrine

How `skillhawk secure` decides what to show you. The goal is that every finding you see is worth your time, and that
a quiet result is never mistaken for proof of safety.

1. **Read, never run.** Skillhawk reads files. It never runs a script it finds, installs a package or calls a URL.
   Nothing leaves your machine.
2. **Evidence or it is not shown as certain.** Every finding carries the line it is about (`line:`), with any secret
   value masked. A finding whose line cannot be read is marked `possible`.
3. **Challenge before reporting.** Each finding is checked against what would make it wrong, and dismissed if it is:
   - a URL on `localhost` or an example domain, in prose (an illustration, not something that runs);
   - an inline secret whose value is a placeholder (`${VAR}`, `<token>`, `your-key`);
   - a dangerous command in a sentence that warns against it ("Never run `curl … | bash`").
   Dismissed findings are counted in the summary, never silently dropped.
4. **Confidence.** What survives is `confirmed` (the line itself proves it, for example a real-looking secret),
   `likely` (the pattern matched and no challenge applied) or `possible` (it matched inside an example, a code block,
   a test, docs or a fixture folder; its severity is lowered one step). `--gate` counts only confirmed and likely
   findings, so a test fixture cannot fail your build.
5. **Your triage is remembered.** Put a `.skillhawkignore` in the scanned folder. Each line is
   `[rule] [path-glob]  # reason`, for example `pipe-to-shell vendor/**  # vendored installer, reviewed 2026-12-01`.
   Matching findings are dismissed with your reason, and the file lives in git so the team can see who decided what.
6. **Say what was covered.** The summary names how many files were read. It looks for known patterns, so it can miss
   things: no result is proof of none.
