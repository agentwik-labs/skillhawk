// skillhawk rules: each kind of line newer models do not need is flagged; a lean rules file is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
