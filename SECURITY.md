# Security

## Report a problem

Please do not open a public issue for a security problem. Use
[private vulnerability reporting](https://github.com/agentwik-labs/skillhawk/security/advisories/new) if it is available, or
email help@skillhawk.ai with "Security" in the subject. Say what you found, how to reproduce it and which version you use.
Use made-up keys in examples, never real ones.

Fixes go into the newest release. Older versions are not patched.

## What Skillhawk reads and sends

- Skillhawk reads agent logs, agent settings, shell start-up files, scheduled jobs and the repos you point it at.
- The checks run on your machine and send nothing. Commands that install skills, call a model, talk to a registry or post
  an alert use the network, because that is their job.
- `logs-secrets` prints the first four characters and the length of what it finds, never the full value.
- `checkup` writes a file meant to be shared. [What is in it](docs/checkup-data.md).

## Known issues: `--redact` left part of some secrets (0.9.0 and earlier)

0.9.0 and earlier could report "Redacted" and leave part of a URL password with `@` in it, the tail of a value after `!`
or `#`, or part of a private key split across log lines. Update to 0.9.1 or later, run `skillhawk logs-secrets --redact`
again, and rotate any key it reports.

## Known issue in 0.8.0 and earlier: private keys survived `--redact`

`skillhawk logs-secrets --redact` replaced only the first line of a private key (`-----BEGIN … PRIVATE KEY-----`) and left
the key itself in the log, while reporting it as redacted.

If you redacted a private key with 0.8.0 or earlier:

1. Replace that key wherever it is used. Do this first.
2. Find what is left. Updating and running the command again does not find a key that already lost its first line:

   ```sh
   grep -rlE 'END [A-Z0-9 ]*PRIVATE KEY' ~/.claude ~/.codex
   ```

3. Delete those log files, or remove the key from them by hand.

Checks look for known patterns. They can miss a secret, so a clean result does not prove there is none.
