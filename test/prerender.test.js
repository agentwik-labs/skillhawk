import crypto from 'node:crypto';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://example.test/base';
let tmp; let out;
const read = (rel) => fs.readFileSync(path.join(out, rel), 'utf8');
const textOf = (html) => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const ldOf = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sy-prerender-'));
  const data = path.join(tmp, 'data'); // small fixture: an empty registry; the library list comes from web/media/library.json
  fs.mkdirSync(data);
  out = path.join(tmp, 'site');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'skillyard.js'), 'export', 'site', '--data', data, '--out', out, '--site-url', `${SITE}/`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('landing text is in index.html without JavaScript, and the SPA scripts are still there', () => {
  const html = read('index.html');
  assert.match(textOf(html), /Catch the bill before it lands/);
  // the home receipt is in the static page too: plain checkboxes, and the default total printed for no-JS readers
  assert.match(html, /<input type="checkbox" id="i-cron" checked data-usd="1800">/);
  assert.match(textOf(html), /Tick what you do\. The bill adds up\./);
  assert.match(textOf(html), /What these cost real people \$1,800 Keys left in your logs 1/, 'the printed totals match the lines ticked by default');
  // every dollar figure on the receipt links to the case it comes from, and is a case about coding agents
  const rc = html.slice(html.indexOf('class="rc-lines"'), html.indexOf('data-bill'));
  const lines = rc.split('<li class="rc-line">').slice(1);
  assert.ok(lines.length >= 3);
  const priced = lines.filter((l) => /data-usd="\d+"/.test(l));
  assert.ok(priced.length >= 2);
  for (const l of priced) assert.match(l, /class="rc-src" href="https:\/\/github\.com\/anthropics\/claude-code\/issues\/\d+"/, 'each dollar figure links to its Claude Code billing report');
  for (const l of lines.filter((x) => !priced.includes(x))) assert.doesNotMatch(l, /\$\d/, 'a line with no sourced case shows no dollar figure');
  assert.doesNotMatch(html, /82,314|84,114/, 'the stolen-key figure is not about chats, so it is not on the home bill');
  // crawlers read the page visitors see: film, bill tiles, checks and the Autopilot offer
  for (const t of [/Watch it catch the bill/, /Eight checks, one command each/, /Autopilot runs them for you/, /30-day guarantee/]) assert.match(textOf(html), t);
  assert.doesNotMatch(html, /Planned, not built/);
  assert.match(html, /<link rel="canonical" href="https:\/\/example\.test\/base\/">/);
  assert.match(html, /src="app\.js/);
  const types = ldOf(html).map((x) => x['@type']);
  assert.ok(types.includes('SoftwareApplication'));
});

test('static pages exist with title, description, canonical and real text', () => {
  const pages = ['terms/index.html', 'privacy/index.html', 'teams/index.html', 'contact/index.html', 'skills/index.html', 'tools/index.html', 'tools/review/index.html', 'proof/index.html', 'proof/scan/index.html', 'proof/lift/index.html', 'proof/reviewer-accuracy/index.html', 'proof/library/index.html', 'proof/fixes/index.html', 'learn/index.html'];
  const lib = JSON.parse(read('media/library.json'));
  const s = lib.skills[0];
  pages.push(`skills/${s.id.split('/')[0].slice(1)}/${s.name}/index.html`);
  for (const p of pages) {
    const html = read(p);
    assert.match(html, /<title>[^<]{10,}<\/title>/, p);
    assert.match(html, /<meta name="description" content="[^"]{20,}"/, p);
    assert.match(html, /<link rel="canonical" href="https:\/\/example\.test\/base\//, p);
    assert.match(html, /<meta property="og:title"/, p);
    assert.ok(textOf(html).length > 400, `${p} has text`);
    ldOf(html); // parses
  }
  const sk = read(pages.at(-1));
  assert.match(textOf(sk), new RegExp(`Grade\\s+${s.grade}`));
  assert.match(textOf(sk), /npx skillhawk install/);
  assert.ok(ldOf(sk).some((x) => x['@type'] === 'BreadcrumbList'));
  assert.match(textOf(read('proof/scan/index.html')), /511 unique skills/);
});

test('Google is asked to skip the library pages, and only those', () => {
  const pages = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].slice(SITE.length + 1));
  const hidden = pages.filter((p) => /<meta name="googlebot" content="noindex, follow">/.test(read(`${p}index.html`)));
  assert.ok(hidden.length > 100);
  assert.deepEqual(hidden, pages.filter((p) => /^skills\/.+/.test(p)));
  for (const p of pages) assert.doesNotMatch(read(`${p}index.html`), /<meta name="robots"[^>]*noindex/, p);
});

test('learn pages answer first, cite sources, and carry FAQPage JSON-LD', () => {
  const dirs = fs.readdirSync(path.join(out, 'learn')).filter((d) => fs.statSync(path.join(out, 'learn', d)).isDirectory());
  assert.equal(dirs.length, 11);
  const painpoints = '/private/tmp/claude-501/painpoints.md';
  for (const d of dirs) {
    const html = read(`learn/${d}/index.html`);
    assert.ok(ldOf(html).some((x) => x['@type'] === 'FAQPage' && x.mainEntity.length >= 2), d);
    assert.match(html, /<p class="sp-answer">/);
    const cited = [...html.matchAll(/<a href="(https?:\/\/[^"]+)" rel="noopener">/g)].map((m) => m[1]);
    assert.ok(cited.length >= 2 && cited.length <= 4, `${d}: ${cited.length} sources`);
    if (fs.existsSync(painpoints)) { const pp = fs.readFileSync(painpoints, 'utf8'); for (const u of cited) assert.ok(pp.includes(u), `${d}: ${u} not in painpoints.md`); }
  }
});

test('sitemap lists every static page; robots allows the AI bots; llms files exist', () => {
  const sm = read('sitemap.xml');
  const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.every((l) => l.startsWith(`${SITE}/`)));
  for (const p of ['', 'skills/', 'tools/', 'tools/review/', 'proof/scan/', 'proof/lift/', 'proof/reviewer-accuracy/', 'proof/library/', 'learn/', 'learn/are-agent-skills-safe/']) assert.ok(locs.includes(`${SITE}/${p}`), p);
  assert.match(sm, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
  // every generated index.html (except the studio demo) is in the sitemap
  const found = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (['api', 'studio', 'media'].includes(e.name)) continue; const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name === 'index.html') found.push(path.relative(out, path.dirname(f))); } };
  walk(out);
  for (const f of found) assert.ok(locs.includes(f ? `${SITE}/${f}/` : `${SITE}/`), `${f} missing from sitemap`);
  const robots = read('robots.txt');
  for (const bot of ['GPTBot', 'ClaudeBot', 'Claude-Web', 'PerplexityBot', 'Google-Extended', 'Bingbot']) assert.match(robots, new RegExp(`User-agent: ${bot}\\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\\nAllow: /`));
  assert.ok(!/Disallow: \//.test(robots));
  assert.match(robots, new RegExp(`Sitemap: ${SITE}/sitemap.xml`));
  assert.match(read('llms.txt'), /^# Skillhawk/);
  const full = read('llms-full.txt');
  assert.match(full, /Are agent skills safe/);
  assert.match(full, /Command: skillhawk review skills\//);
});

test('agent discovery: skills index with a correct digest, WebMCP script on the landing', () => {
  const idx = JSON.parse(read('.well-known/agent-skills/index.json'));
  assert.equal(idx.$schema, 'https://schemas.agentskills.io/discovery/0.2.0/schema.json');
  assert.equal(idx.skills.length, 1);
  const s = idx.skills[0];
  assert.equal(s.name, 'skillhawk'); assert.equal(s.type, 'skill-md'); assert.match(s.description, /which account/);
  const md = fs.readFileSync(path.join(out, s.url));
  assert.equal(s.digest, `sha256:${crypto.createHash('sha256').update(md).digest('hex')}`);
  assert.match(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), /<script src="webmcp\.js[^"]*" defer>/);
  assert.ok(fs.existsSync(path.join(out, 'webmcp.js')));
});

test('Cloudflare Web Analytics only on the public skillhawk.ai build, never on other site URLs', () => {
  assert.doesNotMatch(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), /cloudflareinsights/);
  const pub = fs.mkdtempSync(path.join(os.tmpdir(), 'sy-pub-'));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'skillyard.js'), 'export', 'site', '--data', path.join(tmp, 'data'), '--out', pub, '--site-url', 'https://skillhawk.ai'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  for (const f of ['index.html', 'tools/index.html']) assert.match(fs.readFileSync(path.join(pub, f), 'utf8'), /static\.cloudflareinsights\.com\/beacon\.min\.js/);
  assert.doesNotMatch(fs.readFileSync(path.join(pub, 'index.html'), 'utf8'), /googletagmanager|google-analytics/);
});

test('install page: every MCP client, the directory listings and the contact address, linked from footer and llms.txt', () => {
  const h = read('install/index.html');
  for (const c of ['claude', 'codex', 'cursor', 'vscode', 'gemini', 'claude-desktop']) assert.match(h, new RegExp(`connect ${c} --write`));
  for (const u of ['www.npmjs.com/package/skillhawk', 'registry.modelcontextprotocol.io', 'glama.ai/mcp/servers/agentwik-labs/skillhawk', 'mailto:help@skillhawk.ai']) assert.ok(h.includes(u), u);
  assert.match(read('tools/index.html'), /href="\.\.\/install\/"/);
  assert.match(read('llms.txt'), /\/install\/\)/);
  assert.match(read('sitemap.xml'), /\/install\/<\/loc>/);
});

test('terms and privacy are linked from the pages where people buy, with no draft text left in them', () => {
  for (const p of ['pricing/index.html', 'teams/index.html', 'install/index.html', 'index.html']) { const h = read(p); assert.match(h, /href="[./]*terms\/"/, p); assert.match(h, /href="[./]*privacy\/"/, p); }
  for (const p of ['terms/index.html', 'privacy/index.html']) assert.doesNotMatch(textOf(read(p)), /DRAFT|counsel|\[[^\]]+\]/, p);
  assert.match(read('sitemap.xml'), /\/terms\//);
});
