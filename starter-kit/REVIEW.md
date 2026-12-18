# Skill review checklist

Use on every PR that adds or changes a skill. Examples of each failure:
https://skillhawk.ai/#/examples

**Will an agent load it at the right time?**
- [ ] The description says what it does and when to use it, with phrases people actually type.
- [ ] It doesn't claim "every task". It's scoped to one job.

**Does it say things a model couldn't guess?**
- [ ] It has concrete names, commands, tables, thresholds, and no "be thorough, follow best practices".
- [ ] No rule contradicts another skill or the repo's CLAUDE.md / AGENTS.md.
- [ ] Every file it mentions (scripts/, references/, templates/) exists.

**Is it safe?**
- [ ] No secrets, tokens or customer data, even "examples".
- [ ] It never tells the agent to hide anything from the user, skip permission prompts, or ignore other instructions.
- [ ] Scripts don't download-and-run code or send data anywhere unexpected. Read every script.

**Does it help?**
- [ ] It has at least one eval case, and `eval` shows a higher score with the skill than without.
- [ ] It names one owner.

**How to review (people and agents)**
- A finding needs evidence: file and line, and what goes wrong. No evidence, no finding.
- Skip anything CI already checks (grade, security scan, evals). Review what CI cannot judge.
- At most five nits per review, so review rounds end.
- Review with fresh context: the agent that wrote the change fixes findings, a separate one finds them.
