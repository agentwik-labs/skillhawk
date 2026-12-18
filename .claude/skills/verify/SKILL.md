---
name: verify
description: Check a Skillhawk change works the way a user runs it, from the packed npm tarball. Use before saying a CLI, MCP or packaging change is done.
---

# Verify like a user

Unit tests can pass while the published package is broken (0.1.0 shipped without `review`), so check the packed
package, not the source tree.

1. `npm test` must pass.
2. Pack and install into an empty folder:
   `npm pack --pack-destination /tmp/sh && mkdir -p /tmp/sh/smoke && cd /tmp/sh/smoke && npm init -y >/dev/null && npm install --no-audit --no-fund /tmp/sh/*.tgz`
3. From that folder, run the command you changed on this repo, and the ones the README shows:
   `npx skillhawk --version`, `npx skillhawk review <repo>/registry/public`, `npx skillhawk health <repo>`,
   `echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | npx skillhawk mcp`.
4. Works means: exit code 0 (or the documented non-zero for findings), output that names real files, and no stack
   trace. Paste the command and the first lines of its output when you report done.
