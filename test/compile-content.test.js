// compile keeps code blocks and inline code byte-for-byte: example links inside them are text, not links to rewrite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compileTarget, TARGETS } from '../src/compile.js';

test('compile: links inside code blocks and inline code are not rewritten; real relative links are; mailto is left alone', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-comp-'));
  const skill = path.join(root, 'notes');
  fs.mkdirSync(path.join(skill, 'references'), { recursive: true });
  fs.writeFileSync(path.join(skill, 'references', 'guide.md'), '# Guide\n');
  fs.writeFileSync(path.join(skill, 'SKILL.md'), [
    '---', 'name: notes', 'description: Writes team notes in the house format. Use when asked to record a decision or a retro.', '---', '',
    '# Notes', '', 'Read [the guide](references/guide.md) first, or ask [the owner](mailto:owner@example.com).',
    'Index entries look like `[Title](topic.md) — one-line hook`.', '', '## Template', '',
    '```markdown', '# Retro: <title>', '', '- [Decision](decisions.md): what we chose', '```', '',
  ].join('\n'));
  for (const t of TARGETS) {
    const r = compileTarget(t, skill, path.join(root, 'out'));
    assert.ok(r.checks.find((c) => c.name === 'content kept').ok, `${t}: ${JSON.stringify(r.checks)}`);
    const text = fs.readFileSync(r.files[0], 'utf8');
    assert.match(text, /- \[Decision\]\(decisions\.md\): what we chose/, `${t}: code block unchanged`);
    assert.match(text, /`\[Title\]\(topic\.md\) — one-line hook`/, `${t}: inline code unchanged`);
    assert.match(text, /\(mailto:owner@example\.com\)/, `${t}: mailto left alone`);
    if (t !== 'claude') assert.match(text, /\]\([^)]*notes\/references\/guide\.md\)/, `${t}: relative link points into the bundle`);
  }
});
