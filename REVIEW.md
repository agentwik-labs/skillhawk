# Review rules for Skillhawk

A change fails review when it:
- uploads or prints a secret value (Skillhawk prints variable names, never values), or sends data off the machine
  without the user turning it on;
- changes files the user did not ask it to change (every fix is listed first, or behind `--yes`);
- weakens a check: a finding removed, a severity lowered, or a test deleted without saying why in the PR;
- adds a command or flag the README, `--help` and the `skillhawk` skill do not mention.

How to review:
- Every finding gives file and line, and what goes wrong. No evidence, no finding.
- Skip what CI checks (tests on Node 20 and 22, `validate`, the packed-package smoke test).
- At most five nits.
