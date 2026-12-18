# What is in a checkup file

`skillhawk checkup` runs on a developer's own machine and writes one JSON file. It sends nothing. The developer reads the
file and decides whether to share it.

## In the file

| Part | What it holds |
|---|---|
| About the run | Skillhawk version, dates, number of days, a machine label (`--name`, or a code made from the machine's name) |
| `repos` | Folder names of the repos that were checked |
| `cost` | Estimated dollars and number of requests, by model and by repo |
| `secrets` | How many keys and passwords were found in agent logs, their type, and the log file and line. Never the value |
| `billing` | For each scheduled agent: where it is scheduled, which agent, and the **names** of the key variables it sets. Never the command or the value |
| `rules` | For each risky setting: the rule's id, the file and, for some, the line. Never the text of the setting |
| `rulesInSampleFolders` | How many risky settings were left out because they sit in a test or example folder |
| `tests` | For each commit that weakened a test: the rule's id, the file and the commit id. Never the message, the author or the code |
| `unsaved` | How many files are not committed in each repo |
| `failed` | Checks that could not run, with an error code |

## Not in the file

- Keys, passwords or any part of them
- Prompts, agent replies or tool output
- Source code, commit messages, names or email addresses of authors
- Commands from scheduled jobs, hooks or permission rules

Log file locations can contain a project's folder name, and that folder name can contain a user name. Use `--hide-names` to
replace repo, file and log names with codes. Two machines get different codes for the same repo, so a combined report then
counts a shared problem once per machine.

## Keep personal projects out

With no repos named, the file covers every repo an agent worked in during the period. Name the work repos to leave the
rest out:

```sh
npx skillhawk checkup ~/work/shop ~/work/api
```

Cost then covers those repos only. Keys found in other projects' logs are still counted, because they are still exposed,
but the file does not say where.

## How this is tested

`test/checkup.test.js` plants a key, a prompt, a reply, code, a commit message, an email address, a permission rule and a
hook command on a made-up machine, then checks that none of them reaches the file. A last pass over the file removes
anything that still looks like a key.

## If you share a file with us

We use it only to make your report. You can ask us to delete it at any time: hello@skillhawk.ai. How long we keep files is
set in the agreement you sign before a team checkup.
