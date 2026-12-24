# Product principles

Read this before changing a command, a price or a sentence a buyer reads. It decides ties; [SECURITY.md](../SECURITY.md)
and the [security doctrine](security-doctrine.md) cover what the checks read, send and report.

## What Skillhawk is for

Developers who run coding agents, and the teams they work in. It shows what the agents did while nobody watched: what
they cost and which account paid, which keys they left in logs, what they are allowed to do, and whether "done" is true.

## Rules for features

1. **Worth it to a buyer.** Say in one line what the change improves and what it costs the user (model tokens, API calls,
   run time). If the value is unclear, don't build it.
2. **Free to run by default.** Local, deterministic, no model call. A feature that uses a model is off until the user turns
   it on, says its cost first, and never switches to an API key silently.
3. **Nothing changes unasked.** List the fix first, apply it on `--yes` or `--write`.
4. **Say what was not checked.** A quiet result names what it covered. It is never presented as proof of safety.
5. **No silent monitoring.** A manager's view comes from git history. Anything from a developer's own sessions is shared
   only after that developer has read and approved it.

## Rules for copy

1. **Provable.** Every claim points to code, a test, repo data or a linked source. If it can't, cut it.
2. **True to a skimming reader.** Check twice: does the code back it up, and what would a buyer assume from it? Fix the
   wording when the answers differ. Naming a standard (SOC 2, ISO 42001) must not read as being certified.
3. **Built, building or planned.** Only what works today is listed as a plan feature. The rest says what state it is in.
4. **Savings need a measurement.** No "saves tokens" or "saves time" without a run we did, and its method, linked.
5. **Real costs only.** A dollar figure links to the case it came from.
6. **Prices come from `src/plans.js`.** Never type one into a page by hand.
7. **The site speaks as Skillhawk ("we").** No personal names, usernames, emails or home-folder paths in pages, examples,
   screenshots or commits. Contact goes through the contact page or a skillhawk.ai address.
