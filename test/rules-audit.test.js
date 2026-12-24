// skillhawk rules: each kind of line newer models do not need is flagged; a lean rules file is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { auditRules, missingPaths, scanRules } from '../src/rules-audit.js';

const rules = (t) => auditRules(t).map((f) => f.rule).sort();

test('rules: folder tree, think prompt, shouting, lintable style, long procedure and reasonless rules are flagged', () => {
  const text = [
    '# Project',
    '```',
    'src/',
    '├── api/',
    '├── db/',
    '└── web/',
    '```',
    'Think hard before changing the schema.',
    '- IMPORTANT: run the linter.',
    '- Use 2 spaces indentation and single quotes.',
    '- Never touch the vendor folder.',
    '1. Pull main',
    '2. Run migrations',
    '3. Seed',
    '4. Build',
    '5. Deploy',
  ].join('\n');
  assert.deepEqual(rules(text), ['folder-tree', 'lintable', 'no-reason', 'procedure', 'shouting', 'think-prompt']);
});

test('rules: a lean file with commands and reasons is clean', () => {
  const text = '# Project\n\n- Tests: `npm test` (needs Postgres running: `docker compose up db`).\n- Never edit migrations that have shipped, because prod has already run them.\n';
  assert.deepEqual(rules(text), []);
});

test('rules: a path whose folder exists but which itself is gone is flagged; real paths, other folders and code blocks are not', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-rules-'));
  fs.mkdirSync(path.join(dir, 'src', 'runtime', 'shell'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'main.js'), '');
  const text = [
    '- `src/shell/` holds the shell.',
    '- `src/runtime/shell/` is where it lives now, next to `./src/main.js`.',
    '- Branch names look like `feature/new-command`, and the action is `actions/checkout`.',
    '```',
    'ls `src/gone/`',
    '```',
    '- `src/shell/` again.',
    '- Never recreate `src/api/`.',
    '- Notes go in `src/....md` or `src/../other/x.md`.',
  ].join('\n');
  const found = missingPaths(text, 'CLAUDE.md', dir);
  assert.deepEqual(found.map((f) => [f.rule, f.line]), [['missing-path', 1]]);
  assert.match(found[0].message, /src\/shell\//);
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), text);
  fs.symlinkSync('CLAUDE.md', path.join(dir, 'AGENTS.md'));
  assert.equal(scanRules(dir).findings.filter((f) => f.rule === 'missing-path').length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('rules: a folder tree of this repo is flagged; an example layout is not', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-tree-'));
  const git = (...a) => spawnSync('git', a, { cwd: dir });
  for (const p of ['src/api/users.js', 'src/db/index.js', 'src/web/page.js', 'packages/cli/lib/run.js', 'packages/cli/lib/io.js', 'packages/cli/bin/x.js']) {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), '');
  }
  git('init', '-q'); git('add', '-A');
  const found = (tree) => { fs.writeFileSync(path.join(dir, 'AGENTS.md'), ['# Layout', '```', ...tree, '```'].join('\n')); return scanRules(dir).findings.filter((f) => f.rule === 'folder-tree').length; };
  assert.equal(found(['src/', '├── api/', '│   └── users.js   # handlers', '├── db/', '└── web/']), 1, 'the repo itself');
  assert.equal(found(['cli/', '├── lib/', '│   ├── run.js', '│   └── io.js', '└── bin/']), 1, 'one package of a monorepo');
  assert.equal(found(['src/', '├── api/', '├── db/', '└── gone/']), 1, 'a real tree with one stale line');
  assert.equal(found(['app/', '├── page.tsx', '├── dashboard/', '│   └── MetricsChart/', '│       ├── MetricsChart.tsx', '│       └── index.ts', '└── components/']), 0, 'an example');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('rules: a reason after a dash or on the next line counts, secrets need none, and principles are not a procedure', () => {
  assert.deepEqual(rules('- Do not modify `dist/` — it is build output'), []);
  assert.deepEqual(rules('- Do not raise the timeout.\n  Slow tests hide real waiting because nobody looks at them.'), []);
  assert.deepEqual(rules('- Do not commit `.env` files or API keys'), []);
  assert.deepEqual(rules('- Never touch the vendor folder.\n- Another point, because of reasons.'), ['no-reason']);
  assert.deepEqual(rules([1, 2, 3, 4, 5].map((n) => `${n}. **Principle ${n}.** Text.`).join('\n')), []);
});

test('rules: CLAUDE.md that is a plain copy of AGENTS.md is reported once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-copy-'));
  for (const f of ['CLAUDE.md', 'AGENTS.md']) fs.writeFileSync(path.join(dir, f), '- Never touch the vendor folder.\n');
  assert.equal(scanRules(dir).findings.length, 1);
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Other title\n\n- Never touch the vendor folder.\n- Never rename the queue.\n');
  assert.deepEqual(scanRules(dir).findings.map((f) => [f.file, f.line]), [['AGENTS.md', 4], ['CLAUDE.md', 1]]);
  fs.rmSync(dir, { recursive: true, force: true });
});
