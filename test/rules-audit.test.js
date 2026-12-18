// skillhawk rules: each kind of line newer models do not need is flagged; a lean rules file is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditRules } from '../src/rules-audit.js';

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
