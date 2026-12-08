// setup and clean standards: formatter and linter config wins over counting lines; a rule never ships with a statistic
// that argues against it; React components are named apart from plain functions. Synthetic fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectConventions, renderStandards } from '../src/clean.js';
import { questions } from '../src/setup.js';
import { reviewFiles } from '../src/review.js';

const W = (root, f, s = '') => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), s); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sh-style-'));

// 11 of 20 statements without a semicolon: a near coin flip that the old counter turned into "never"
function mixedSemis(root) {
  W(root, 'package.json', JSON.stringify({ name: 'app', type: 'module' }));
  for (let f = 0; f < 4; f++) W(root, `src/mod${f}.ts`, Array.from({ length: 20 }, (_, i) => (i < 11 ? `const v${i} = load(${i})` : `const v${i} = load(${i});`)).join('\n') + '\n');
}
const rulesOf = (c) => renderStandards(c, []).split('\n').filter((l) => /^\d+\. /.test(l)).join('\n');

test('style: .prettierrc decides semicolons, quotes and indent, and setup says where it came from', () => {
  const r = tmp(); mixedSemis(r);
  W(r, '.prettierrc', '{ "semi": true, "tabWidth": 2, "printWidth": 100 }');
  const c = detectConventions(r);
  assert.deepEqual([c.semicolons.use, c.semicolons.source], [true, '.prettierrc']);
  assert.deepEqual([c.quotes.style, c.quotes.source], ['double', '.prettierrc']);
  assert.match(rulesOf(c), /End JavaScript\/TypeScript statements with semicolons \(set by \.prettierrc\)/);
  assert.doesNotMatch(rulesOf(c), /Leave semicolons off/);
  const q = questions(c, null).find((x) => x.id === 'semicolons');
  assert.equal(q.options[0], 'always (from .prettierrc)');
});

test('style: prettier config in package.json and ESLint rules count as config too', () => {
  const r = tmp(); mixedSemis(r);
  const pkg = JSON.parse(fs.readFileSync(path.join(r, 'package.json'), 'utf8'));
  W(r, 'package.json', JSON.stringify({ ...pkg, prettier: { semi: false, singleQuote: true } }));
  let c = detectConventions(r);
  assert.deepEqual([c.semicolons.use, c.quotes.style, c.semicolons.source], [false, 'single', 'package.json "prettier"']);
  const e = tmp(); mixedSemis(e);
  W(e, 'eslint.config.js', 'export default [{ rules: { semi: ["error", "always"], quotes: ["error", "single", { avoidEscape: true }], indent: ["error", 4] } }];\n');
  c = detectConventions(e);
  assert.deepEqual([c.semicolons.use, c.quotes.style, c.indent.width, c.semicolons.source], [true, 'single', 4, 'eslint.config.js']);
});

test('style: with no config, a near coin-flip count does not become a rule', () => {
  const r = tmp(); mixedSemis(r);
  const rules = rulesOf(detectConventions(r));
  assert.doesNotMatch(rules, /semicolons/i, rules);
});

test('style: tsconfig module setting decides ES modules vs CommonJS when files do not say', () => {
  const r = tmp();
  W(r, 'tsconfig.json', '{ "extends": "./tsconfig.base.json" }');
  W(r, 'tsconfig.base.json', '{ "compilerOptions": { "module": "NodeNext" } }');
  W(r, 'src/a.ts', 'const a = 1;\n');
  const c = detectConventions(r);
  assert.equal(c.modules.source, 'tsconfig.json');
  assert.match(c.modules.kind, /ES modules/);
});

test('naming: React components are counted apart from plain functions', () => {
  const r = tmp();
  for (let i = 0; i < 6; i++) W(r, `client/src/components/card-${i}.tsx`, `export function ProfileCard${i}() {\n  return <div />;\n}\nexport const BadgeRow${i} = () => <span />;\n`);
  for (let i = 0; i < 4; i++) W(r, `client/src/lib/format-${i}.ts`, `export function formatDate${i}(d: Date) { return d; }\nexport const parseInput${i} = (s: string) => s;\n`);
  const c = detectConventions(r);
  assert.equal(c.functionNaming.style, 'camelCase');
  assert.equal(c.componentNaming.style, 'PascalCase');
  assert.match(rulesOf(c), /Name functions in camelCase \(100% of functions\).*React components in PascalCase/s);
  const q = questions(c, null).find((x) => x.id === 'naming');
  assert.match(q.options[0], /functions camelCase, components PascalCase/);
});

test('review: a rule whose own statistic argues against it is not graded A', () => {
  const skill = (rule) => ({ 'SKILL.md': Buffer.from(`---\nname: standards\ndescription: Coding standards for this repo. Use when writing or reviewing code here.\n---\n\n# Standards\n\n## Rules\n\n1. ${rule}\n2. Use ES modules (import/export) in JavaScript (100% of files).\n\n## Example\n\n\`\`\`js\nimport x from "y";\n\`\`\`\n`) });
  const bad = reviewFiles(skill('Leave semicolons off JavaScript/TypeScript statements (55% do).'), 'standards');
  assert.notEqual(bad.grade, 'A');
  assert.ok(bad.findings.some((f) => f.rule === 'rule-against-its-statistic'), JSON.stringify(bad.findings));
  const weak = reviewFiles(skill('Name functions in PascalCase (56% of functions).'), 'standards');
  assert.ok(weak.findings.some((f) => f.rule === 'rule-against-its-statistic'));
  const ok = reviewFiles(skill('End JavaScript/TypeScript statements with semicolons (98% do).'), 'standards');
  assert.equal(ok.grade, 'A');
});
