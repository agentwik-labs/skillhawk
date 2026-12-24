---
name: verify
description: Check a Skillhawk change works the way a user meets it, from the packed npm tarball or the built website. Use before saying a CLI, MCP, packaging, page, pricing or copy change is done.
---

# Verify like a user

Unit tests can pass while the published package is broken (0.1.0 shipped without `review`), so check the packed
package, not the source tree. For anything under `web/`, `src/prerender*.js` or `src/plans.js`, do the website part too.

## CLI, MCP or packaging

1. `npm test` must pass.
2. Pack and install into an empty folder:
   `npm pack --pack-destination /tmp/sh && mkdir -p /tmp/sh/smoke && cd /tmp/sh/smoke && npm init -y >/dev/null && npm install --no-audit --no-fund /tmp/sh/*.tgz`
3. From that folder, run the command you changed on this repo, and the ones the README shows:
   `npx skillhawk --version`, `npx skillhawk review <repo>/registry/public`, `npx skillhawk health <repo>`,
   `echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | npx skillhawk mcp`.
4. Works means: exit code 0 (or the documented non-zero for findings), output that names real files, and no stack
   trace. Paste the command and the first lines of its output when you report done.

## Website

1. `npm test` must pass (it checks prices, waitlist wording, page titles and the sitemap).
2. Build it the way the `pages` workflow does, outside the repo:
   ```sh
   D=$(mktemp -d)
   node bin/skillyard.js seed --data "$D/data" --community
   node tools/build-library.mjs --data "$D/data"
   SITE_URL=http://127.0.0.1:8931 node bin/skillyard.js export site --data "$D/data" --out "$D/site"
   python3 -m http.server 8931 --bind 127.0.0.1 --directory "$D/site"
   ```
   The second command rewrites `web/media/library.json`. Leave that file out of your commit.
3. Open every page you changed in a real browser at 390 px and 1440 px wide. If you have no browser, say so; don't call
   the page checked.
4. Works means: no sideways scrolling, no broken image, no console error, and the text matches `docs/PRODUCT.md`.
5. Use each control you touched. On `/teams/`, going from 10 to 25 developers must change the yearly total. On `/`,
   ticking or clearing a line must change the bill.
6. Report the pages and widths you opened, and what you clicked. Stop the server when you are done.
