// health on a large TypeScript monorepo: findings must be right before they are many. Synthetic fixtures for each case
// an audit of a real 11,000-file repo found wrong (no code from that repo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { health } from '../src/health.js';

function project(files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-hacc-'));
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), t); }
  return d;
}
const find = (r, title) => r.findings.filter((f) => f.title === title || f.title.includes(title));
const body = (n, fill = '  step();') => Array.from({ length: n }, () => fill).join('\n');

// ---- fix 3: function length ----------------------------------------------------------------------------------

test('function length: braces inside strings, templates, regexes and comments do not count', () => {
  const r = health(project({
    'src/cursor.ts': [
      'export function parseToken(token?: string) {',
      '  if (!token?.startsWith("{")) return null;',
      "  const open = '{', close = /\\{+/;",
      '  // a stray { in a comment',
      '  /* and } another { here */',
      '  return JSON.parse(token);',
      '}',
      '',
      'export function renderStub(src: string) {',
      '  const t = `function ${name}() { ${src.replace(/}/g, "")}`;',
      '  const u = `{{${"{"}}`;',
      '  return t + u;',
      '}',
      '',
      ...Array.from({ length: 120 }, (_, i) => `export const helper${i} = () => ${i};`),
    ].join('\n'),
  }));
  assert.deepEqual(find(r, 'Long function'), [], JSON.stringify(find(r, 'function')));
});

test('function length: JSX text with apostrophes and closing tags before )} keeps the count right', () => {
  const r = health(project({
    'src/Card.tsx': [
      'export function Card({ open }: { open: boolean }) {',
      '  return (',
      '    <div>',
      "      <p>Don't close this</p>",
      '      {open && (<span>open</span>)}',
      '      {open ? <b>{"}"}</b> : null}',
      '    </div>',
      '  );',
      '}',
      ...Array.from({ length: 100 }, (_, i) => `export const c${i} = ${i};`),
    ].join('\n'),
  }));
  assert.deepEqual(find(r, 'Long function'), []);
});

test('function length: a real long function is still reported with its true length', () => {
  const r = health(project({ 'src/big.ts': `export function big() {\n  const s = "{";\n${body(88)}\n}\nexport function small() {\n  return 1;\n}\n` }));
  const f = find(r, 'Long function');
  assert.equal(f.length, 1);
  assert.match(f[0].evidence, /big\(\): 91 lines/);
});

test('function length: the "N more functions over 80 lines" total counts only real long functions', () => {
  const files = {};
  for (let i = 0; i < 9; i++) files[`src/long${i}.ts`] = `export function long${i}() {\n${body(85)}\n}\n`;
  for (let i = 0; i < 20; i++) files[`src/tricky${i}.ts`] = `export function tricky${i}(s: string) {\n  return s.startsWith("{") || /\\{/.test(s);\n}\n${body(90, 'export const x = 1;')}\n`;
  const r = health(project(files));
  assert.equal(find(r, 'Long function').filter((f) => f.title === 'Long function').length, 6);
  assert.equal(find(r, 'more functions over 80 lines')[0]?.title, '3 more functions over 80 lines');
});

test('blockEnd: TypeScript return types, default params, nested templates and regex vs division', async () => {
  const { blockEnd } = await import('../src/jsscan.js');
  const at = (src) => blockEnd(src.split('\n'), 0);
  assert.equal(at('function f(): { ok: boolean } {\n  return { ok: true };\n}\nmore'), 2);
  assert.equal(at('function f(a = {}, { b } = { b: 1 }) {\n  return a;\n}\nmore'), 2);
  assert.equal(at('const f = (x: number) => {\n  const s = `a${`b${x}{`}c`;\n  const r = x / 2 / 3;\n  return s.replace(/[{}]/g, "");\n}\nmore'), 4);
  assert.equal(at('function f(): Promise<{ a: string }> {\n  return run();\n}\n'), 2);
  assert.equal(at('{\n  a();\n}\n'), 2);
  assert.equal(at('function f() {\n  const w = `${r(a)}${/^(s|g):/.test(f) ? "" : `:${l}`}`;\n}\nmore'), 2, 'a regex that opens an interpolation');
  assert.equal(at('function P() {\n  return (\n    <S footer={<B onPress={pop} />}>\n      <V style={{ h: 1 }} />\n    </S>\n  );\n}\nmore'), 6, 'self-closing JSX after a brace');
  assert.equal(at('export function S(props: {\n  a: string;\n  on?: () => void;\n}) {\n  return null;\n}\nmore'), 5, 'multi-line parameter type');
  assert.equal(at('function useTeam(o: { strict: false }): Team | undefined;\nfunction useTeam(o?: { strict: true }): Team;\nfunction useTeam(o) {\n  return x;\n}'), 0, 'an overload signature has no body');
  assert.equal(at('export function useDrag(\n  s: Star\n): [{ isDragging: boolean }, Ref] {\n  const id = s.id;\n  return [{ isDragging }, ref];\n}\nmore'), 5, 'object type inside a tuple return type');
  assert.equal(at('const Input = (() => {\n  if (a) {\n    return null;\n  }\n  return b;\n})();\nmore'), 5, 'an arrow body inside parentheses');
  assert.equal(at('function merge<T extends { step: Step; slice: Slice | null }>(\n  changes: T[]\n): T[] {\n  return changes;\n}\nmore'), 4, 'object type in a generic constraint');
  assert.equal(at('function hasToJSON(value: unknown): value is { toJSON: () => unknown } {\n  return !!value;\n}\nmore'), 2, 'type predicate return type');
  assert.equal(at('function Host() {\n  return (\n    <Input prefix={<Prefix>https://</Prefix>} />\n  );\n}\nmore'), 4, 'a URL in JSX text is not a comment');
  assert.equal(at('function Options({\n  label = "Options",\n  onChange = () => { },\n}: {\n  label?: string;\n}) {\n  return label;\n}\nmore'), 7, 'an arrow default inside parameters is not the body');
});

// ---- fix 4: detection gaps ------------------------------------------------------------------------------------

const expressPkg = (extra = {}) => JSON.stringify({ name: 'app', dependencies: { express: '^4', zod: '^3', 'express-rate-limit': '^7' }, ...extra });

test('health endpoint: app.get("/api/health") under a prefix counts', () => {
  const r = health(project({
    'package.json': expressPkg(),
    'server/index.ts': 'import express from "express";\nconst app = express();\nregisterHealth(app);\n',
    'server/routes/status-routes.ts': 'export function registerHealth(app) {\n  app.get("/api/health", (req, res) => res.json({ ok: true }));\n}\n',
  }));
  assert.deepEqual(find(r, 'No health-check endpoint'), []);
});

test('health endpoint: still reported when there is none', () => {
  const r = health(project({ 'package.json': expressPkg(), 'server/index.ts': 'const app = express();\napp.get("/api/users", list);\n' }));
  assert.equal(find(r, 'No health-check endpoint').length, 1);
});

test('logging: an in-repo logger module counts as structured logging', () => {
  const r = health(project({
    'package.json': expressPkg(),
    'server/index.ts': 'import { logger } from "./lib/logger";\napp.get("/health", ok);\n',
    'server/lib/logger.ts': 'export const logger = { info: (msg: string, ctx: Record<string, unknown>) => process.stdout.write(JSON.stringify({ level: "info", msg, ...ctx }) + "\\n") };\n',
  }));
  assert.deepEqual(find(r, 'No structured logging'), []);
  assert.ok(r.design.stack.observability.some((x) => /server\/lib\/logger\.ts/.test(x)));
});

test('hard-coded URLs: example.com placeholders, form placeholders and test hosts are ignored; real endpoints are not', () => {
  const ph = project({
    'client/src/settings/connection-form.tsx': [
      'export function ConnectionForm() {',
      '  return <input placeholder="https://api.example.com/v2" />;',
      '}',
      'const FIELDS = [',
      '  { label: "API base", placeholder: "https://api.example.com/v2" },',
      '  { label: "Token URL", hint: "https://auth.example.com/oauth/token" },',
      '  { label: "Webhook", value: "https://hooks.example.com/in" },',
      '  { label: "SFTP", value: "https://files.example.net/drop" },',
      '];',
      'const DEFAULTS = { base: "https://api.example.org/v1", sandbox: "https://sandbox.test/x", local: "https://app.localhost/x" };',
      'const hint = "https://your-domain.com/callback";',
    ].join('\n'),
  });
  assert.deepEqual(find(health(ph), 'Service URLs hard-coded'), []);
  const real = project({ 'server/clients.ts': 'export const A = "https://api.stripe.com/v1";\nexport const B = "https://hooks.slack.com/x";\nexport const C = "https://api.acmepay.io/charge";\n' });
  assert.equal(find(health(real), 'Service URLs hard-coded').length, 1);
});

test('test script: test:* scripts and a configured runner are recognised', () => {
  const r = health(project({
    'package.json': JSON.stringify({ name: 'x', scripts: { 'test:integration:lane': 'vitest run --project int', 'test:destructive': 'vitest run d' }, devDependencies: { vitest: '^2' } }),
    'vitest.config.ts': 'export default {};\n',
    'src/a.ts': 'export const a = 1;\n',
    'src/a.test.ts': 'import { a } from "./a";\n',
  }));
  assert.deepEqual(find(r, 'No test script'), []);
  const f = find(r, 'No plain "test" script');
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'low');
  assert.match(f[0].evidence, /test:integration:lane.*vitest/);
  const none = health(project({ 'package.json': JSON.stringify({ name: 'x' }), 'src/a.ts': 'export const a = 1;\n', 'src/a.test.ts': 'a\n' }));
  assert.equal(find(none, 'No test script')[0].severity, 'medium');
});

// ---- fix 5: production first ----------------------------------------------------------------------------------

const lines = (n, f = (i) => `export const v${i} = ${i};`) => Array.from({ length: n }, (_, i) => f(i)).join('\n') + '\n';
const longFn = (name, n) => `export function ${name}() {\n${body(n)}\n}\n`;

function mixedRepo() {
  return project({
    'package.json': JSON.stringify({ name: 'm', scripts: { test: 'vitest' } }),
    'server/lib/order-builder.ts': lines(700),
    'server/lib/billing.ts': longFn('buildInvoice', 170),
    'client/src/hooks/__tests__/use-preferences.test.tsx': lines(1500, (i) => `it("case ${i}", () => {});`),
    'server/seed-data/scripts/orders/seed-orders.ts': lines(2500) + longFn('main', 700),
    'scripts/check-fixtures.ts': longFn('checkFixtures', 300),
    'artifacts/design-sandbox/src/Swatches.tsx': lines(900) + longFn('ColorPreview', 400),
    'e2e/flows.spec.ts': lines(10),
  });
}

test('classes: each file is production, test, seed/tooling or prototype/sandbox, with counts', () => {
  const r = health(mixedRepo());
  assert.deepEqual(r.classes, { production: 2, test: 2, tooling: 2, prototype: 1 });
});

test('classes: production findings come first; long test files and seed scripts are low', () => {
  const r = health(mixedRepo());
  const big = find(r, 'Very large file').filter((f) => f.title === 'Very large file');
  assert.equal(big[0].evidence.split(':')[0], 'server/lib/order-builder.ts');
  for (const f of big.filter((x) => !/order-builder/.test(x.evidence))) assert.equal(f.severity, 'low', f.evidence);
  const fns = find(r, 'Long function').filter((f) => f.title === 'Long function');
  assert.match(fns[0].evidence, /server\/lib\/billing\.ts:1 buildInvoice\(\): 172 lines/);
  assert.equal(fns[0].severity, 'medium');
  for (const f of fns.slice(1)) assert.equal(f.severity, 'low', f.evidence);
  assert.ok(r.findings.findIndex((f) => /billing\.ts/.test(f.evidence)) < r.findings.findIndex((f) => /seed-orders/.test(f.evidence)));
});

test('classes: untested files are counted among production files only', () => {
  const r = health(mixedRepo());
  const f = find(r, 'no test mentions')[0];
  assert.match(f.title, /^2 of 2 production files no test mentions$/);
  assert.doesNotMatch(f.evidence, /sandbox|seed|scripts\//);
});

test('copied code: destructuring a hook\'s return value is not duplication; a copied block is', () => {
  const names = ['activeDay', 'setActiveDay', 'roomOptions', 'staffOptions', 'isLoading', 'isSaving', 'error', 'refetch', 'filters', 'setFilters'];
  const r = health(project({
    'client/src/pages/schedule-hooks.ts': `export function useSchedule() {\n  const state = load();\n  return {\n${names.map((n) => `    ${n},`).join('\n')}\n  };\n}\n`,
    'client/src/pages/schedule.tsx': `export function Schedule() {\n  const {\n${names.map((n) => `    ${n},`).join('\n')}\n  } = useSchedule();\n  return null;\n}\n`,
  }));
  assert.deepEqual(find(r, 'Copied code'), []);
  const block = Array.from({ length: 10 }, (_, i) => `  total += items[${i}].price * items[${i}].qty;`).join('\n');
  const dup = health(project({ 'src/a.ts': `export function a(items) {\n  let total = 0;\n${block}\n  return total;\n}\n`, 'src/b.ts': `export function b(items) {\n  let total = 0;\n${block}\n  return total;\n}\n` }));
  assert.equal(find(dup, 'Copied code').length, 1);
});

test('health reports the skillhawk version that scored it, so scores from different versions are not compared', () => {
  const r = health(project({ 'src/a.ts': 'export const a = 1;\n' }));
  assert.equal(r.version, JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
});

test('line counts: a trailing newline does not add a line (health and map agree with wc -l)', async () => {
  const { buildMap } = await import('../src/map.js');
  const d = project({ 'src/exact.ts': lines(600), 'src/over.ts': lines(601), 'src/nonl.ts': lines(601).trimEnd() });
  const big = find(health(d), 'Very large file').map((f) => f.evidence).sort();
  assert.deepEqual(big, ['src/nonl.ts: 601 lines', 'src/over.ts: 601 lines']);
  const m = buildMap(d).map.files;
  assert.deepEqual([m['src/exact.ts'].lines, m['src/over.ts'].lines, m['src/nonl.ts'].lines], [600, 601, 601]);
});

// ---- re-audit on public monorepos (Outline, cal.com): shapes that were still wrong --------------------------------

test('import cycles: type-only imports are not a runtime cycle; value imports are', () => {
  const typeOnly = health(project({
    'app/models/Model.ts': 'import type Store from "../stores/Store";\nexport class Model { store?: Store; }\n',
    'app/stores/Store.ts': 'import { type Model } from "../models/Model";\nimport type { Other } from "../models/Model";\nexport class Store { items: Model[] = []; }\n',
  }));
  assert.deepEqual(find(typeOnly, 'Import cycle'), []);
  const real = health(project({
    'app/models/Model.ts': 'import { Store } from "../stores/Store";\nexport class Model { s = new Store(); }\n',
    'app/stores/Store.ts': 'import { Model } from "../models/Model";\nexport class Store { m = Model; }\n',
  }));
  assert.equal(find(real, 'Import cycle').length, 1);
});

test('health endpoint: /_health and a NestJS @Get("health") count', () => {
  const pkg = JSON.stringify({ name: 'a', dependencies: { koa: '^2', zod: '^3', 'rate-limiter-flexible': '^5' } });
  assert.deepEqual(find(health(project({ 'package.json': pkg, 'server/main.ts': 'router.get("/_health", async (ctx) => { ctx.body = "OK"; });\n' })), 'No health-check endpoint'), []);
  const nest = JSON.stringify({ name: 'b', dependencies: { '@nestjs/core': '^10', zod: '^3', 'express-rate-limit': '^7' } });
  assert.deepEqual(find(health(project({ 'package.json': nest, 'src/app.controller.ts': '@Controller()\nexport class AppController {\n  @Get("health")\n  check() { return "OK"; }\n}\n' })), 'No health-check endpoint'), []);
});

test('classes: dot-folders (agent skills, lint plugins, CI) are tooling; vendored .yarn/ is not scanned', () => {
  const r = health(project({
    'src/app.ts': 'export const a = 1;\n',
    '.claude/skills/verify/journeys/create.mjs': 'export const j = 1;\n',
    '.oxlint/rules.mjs': 'export const r = 1;\n',
    '.yarn/releases/yarn-4.cjs': 'module.exports = 1;\n',
    '__mocks__/console.js': 'module.exports = {};\n',
  }));
  assert.deepEqual(r.classes, { production: 1, test: 1, tooling: 2, prototype: 0 });
});

test('debug prints: a logger module\'s own console calls and root build scripts are not leftovers', () => {
  const files = { 'app/utils/Logger.ts': Array.from({ length: 6 }, (_, i) => `  console.log("level ${i}", msg);`).join('\n'), 'build.js': Array.from({ length: 6 }, (_, i) => `console.log("step ${i}");`).join('\n') };
  assert.deepEqual(find(health(project(files)), 'leftover debug prints'), []);
  files['src/checkout.ts'] = Array.from({ length: 6 }, (_, i) => `console.log("debug ${i}", cart);`).join('\n');
  assert.equal(find(health(project(files)), 'leftover debug prints').length, 1);
});
