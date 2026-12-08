// map on large monorepos: source before docs and generated output, an honest skipped line, multi-line imports and
// tsconfig path aliases. Fixtures are synthetic and built in a temp folder at test time.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildMap, MAX_FILES } from '../src/map.js';

const BIN = path.resolve('bin/skillyard.js');
const W = (root, f, s = '') => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), s); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sh-map-'));

// Docs and generated output sort before the source folders, the way they did in the audited monorepo.
function monorepo() {
  const r = tmp();
  for (let i = 0; i < 12; i++) W(r, `attached_assets/notes-${String(i).padStart(2, '0')}.md`, `# Note ${i}\n`);
  for (let i = 0; i < 6; i++) W(r, `client/src/generated/api-${i}.ts`, `export const api${i} = ${i};\n`);
  for (let i = 0; i < 4; i++) W(r, `client/src/pages/page-${i}.tsx`, `export function Page${i}() { return null; }\n`);
  for (let i = 0; i < 5; i++) W(r, `docs/guide-${i}.md`, `# Guide ${i}\n`);
  for (let i = 0; i < 5; i++) W(r, `server/lib/mod-${i}.ts`, `export function mod${i}() {}\n`);
  for (let i = 0; i < 3; i++) W(r, `shared/types-${i}.ts`, `export type T${i} = string;\n`);
  W(r, 'scripts/seed.ts', 'export async function seed() {}\n');
  return r;
}

test('map: the default cap fits a large monorepo', () => {
  assert.ok(MAX_FILES >= 20000, `MAX_FILES is ${MAX_FILES}`);
});

test('map: when the cap is hit, source folders are mapped before docs and generated output', () => {
  const r = monorepo();
  const { map, stats } = buildMap(r, { maxFiles: 14 });
  const files = Object.keys(map.files);
  for (const want of ['server/lib/mod-4.ts', 'shared/types-2.ts', 'scripts/seed.ts', 'client/src/pages/page-3.tsx']) assert.ok(files.includes(want), `${want} mapped`);
  assert.equal(files.length, 14);
  assert.equal(stats.skipped.count, 36 - 14);
  assert.ok(stats.skipped.folders.attached_assets > 0 && stats.skipped.folders.docs > 0, JSON.stringify(stats.skipped));
  assert.equal(stats.skipped.folders.server, undefined);
  assert.deepEqual(map.skipped, stats.skipped, 'map.json records that it is partial');
});

test('map: a full map reports nothing skipped', () => {
  const { map, stats } = buildMap(monorepo());
  assert.equal(Object.keys(map.files).length, 36);
  assert.equal(stats.skipped.count, 0);
});

test('map CLI: "mapped N files" on a partial map is always followed by the skipped line', () => {
  const r = monorepo();
  W(r, 'server/huge.ts', `export const big = "${'x'.repeat(420 * 1024)}";\n`);
  const out = spawnSync('node', [BIN, 'map', r], { encoding: 'utf8' }).stdout;
  assert.match(out, /mapped 36 files/);
  assert.match(out, /skipped 1 file\b.*server\/ \(1\)/s, out);
  assert.match(fs.readFileSync(path.join(r, '.skillyard/map/MAP.md'), 'utf8'), /partial map: 1 file skipped/i);
});

// ---- imports --------------------------------------------------------------------------------------------

function tsRepo() {
  const r = tmp();
  W(r, 'tsconfig.base.json', `{
  // shared options
  "compilerOptions": {
    "baseUrl": ".",
    "paths": {
      "@/*": ["./client/src/*"],
      "@shared/*": ["./shared/*"],
      "@config": ["./shared/config/index.ts"],
    },
  },
}`);
  W(r, 'tsconfig.json', '{ "extends": "./tsconfig.base.json", "compilerOptions": { "strict": true } }');
  W(r, 'shared/schema.ts', 'export type User = { id: string };\n');
  W(r, 'shared/config/index.ts', 'export const config = {};\n');
  W(r, 'client/src/lib/api.ts', 'export const get = () => 1;\nexport const post = () => 2;\n');
  W(r, 'client/src/hooks/index.ts', 'export const useThing = () => 1;\n');
  W(r, 'client/src/pages/home.tsx', [
    'import {',
    '  get,',
    '  post,',
    '} from "@/lib/api";',
    'import type {',
    '  User,',
    '} from "@shared/schema";',
    "import { useThing } from '@/hooks';",
    "import { config } from '@config';",
    "import './home.css';",
    'import React from "react";',
    'export function Home() { return null; }',
  ].join('\n'));
  W(r, 'server/routes.ts', [
    'export {',
    '  get as fetchIt,',
    "} from '../client/src/lib/api.js';",
    'import { User } from "@shared/schema";',
  ].join('\n'));
  return r;
}

test('map: multi-line imports and re-exports are parsed', () => {
  const { map } = buildMap(tsRepo());
  assert.ok(map.files['client/src/pages/home.tsx'].imports.includes('@/lib/api'));
  assert.ok(map.files['client/src/pages/home.tsx'].imports.includes('@shared/schema'));
  assert.ok(map.files['server/routes.ts'].deps.includes('client/src/lib/api.ts'), 'multi-line export-from, .js -> .ts');
});

test('map: tsconfig paths (with extends, comments, trailing commas) resolve to files', () => {
  const { map } = buildMap(tsRepo());
  assert.deepEqual(map.files['client/src/pages/home.tsx'].deps.sort(), ['client/src/hooks/index.ts', 'client/src/lib/api.ts', 'shared/config/index.ts', 'shared/schema.ts']);
  assert.deepEqual(map.files['shared/schema.ts'].usedBy.sort(), ['client/src/pages/home.tsx', 'server/routes.ts']);
});

test('map: a package tsconfig with its own paths wins for files under it', () => {
  const r = tsRepo();
  W(r, 'client/tsconfig.json', '{ "compilerOptions": { "paths": { "@/*": ["./src/lib/*", "./src/*"] } } }');
  const { map } = buildMap(r);
  assert.ok(map.files['client/src/pages/home.tsx'].deps.includes('client/src/lib/api.ts'));
  W(r, 'client/src/lib/hooks.ts', 'export const useThing = () => 2;\n');
  assert.ok(buildMap(r).map.files['client/src/pages/home.tsx'].deps.includes('client/src/lib/hooks.ts'), '@/hooks now means src/lib/hooks');
});
