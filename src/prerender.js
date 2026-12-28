// Static, JS-free pages for search engines and AI answer engines. Called by `export site` after the SPA files are copied.
// Writes /skills/<id>/, /skills/, /tools/<slug>/, /tools/, /proof/*, /learn/<slug>/, sitemap.xml, robots.txt, llms.txt,
// llms-full.txt, and puts the landing's real text into index.html. The hash-router app keeps working on top: app.js
// replaces <main id="app"> as soon as it runs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { combine, renderHtml } from './checkup.js';
import { LEARN } from './prerender-content.js';
import { pricingBody } from './prerender-pricing.js';
import { teamsBody } from './prerender-teams.js';
import { contactBody } from './prerender-contact.js';
import { LEGAL, LEGAL_UPDATED } from './legal.js';

export const DEFAULT_SITE_URL = 'https://skillhawk.ai';
// Cloudflare Web Analytics (cookieless, anonymous counts) for the public skillhawk.ai build only. Self-hosted exports
// for any other site URL get no analytics.
const CF_BEACON_TOKEN = '4dca467d2e5844e980e8c97c370470c2';
const beaconTag = (siteUrl) => (siteUrl === DEFAULT_SITE_URL ? `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "${CF_BEACON_TOKEN}"}'></script>` : '');
const BOTS = ['*', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-Web', 'Claude-SearchBot', 'anthropic-ai', 'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Googlebot', 'Bingbot', 'Applebot-Extended', 'CCBot'];

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
const plain = (s) => String(s ?? '').replace(/`/g, '');
const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const npx = (cmd) => `npx ${cmd}`;
const LISTINGS = {
  npm: 'https://www.npmjs.com/package/skillhawk',
  registry: 'https://registry.modelcontextprotocol.io/v0/servers?search=io.github.agentwik-labs/skillhawk',
  glama: 'https://glama.ai/mcp/servers/agentwik-labs/skillhawk',
};
const jsonLd = (obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
const SECURE_LABEL = { clean: 'No security findings', low: 'Low-severity findings', medium: 'Medium-severity findings to review', high: 'High-severity findings' };
const SITE_DESC = "Free, open-source CLI that shows what your coding agents left behind: usage pace, stuck sessions, unsaved agent work, keys pasted into chats and agents billing an API key. Also grades and security-checks AI agent skills.";
// Content Signals (contentsignals.org): search engines, answer engines and model training may all use this site.
const CONTENT_SIGNAL = 'Content-Signal: search=yes, ai-input=yes, ai-train=yes';
// Skills published at /.well-known/agent-skills/ (Agent Skills Discovery RFC v0.2.0).
const AGENT_SKILLS = [{ name: 'skillhawk', dir: fileURLToPath(new URL('../skills/skillhawk/', import.meta.url)) }];

/** Read the landing's journey data out of web/app.js so the static text and the app never disagree. */
export function loadJourney(webDir, config = loadConfig(webDir)) {
  const src = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
  const a = src.indexOf('const FREE');
  const b = src.indexOf('\n// ---- end of landing data');
  if (a < 0 || b < 0) throw new Error('prerender: cannot find the landing data in web/app.js');
  const data = new Function('window', `${src.slice(a, b)}\nreturn { JOURNEY, PROTECT, ROADMAP, PRICING: typeof PRICING === 'undefined' ? null : PRICING, WATCH: typeof WATCH === 'undefined' ? null : WATCH, HOME_HERO: typeof HOME_HERO === 'undefined' ? '' : HOME_HERO };`)({ SKILLYARD_CONFIG: config });
  // The rest of the home page (film, bill tiles, checks, Autopilot) is built by the same function the app calls.
  const c = src.indexOf('// Home: the solo launch film');
  const d = src.indexOf('\n// ---- end of home sections');
  if (c < 0 || d < 0) throw new Error('prerender: cannot find the home sections in web/app.js');
  const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const CFG = { signup: {}, contact: { label: 'Contact', url: 'contact/' }, ...config };
  data.HOME_SECTIONS = new Function('esc', 'CFG', 'signupOn', `${src.slice(c, d)}\nreturn homeSections(CFG.preorder && CFG.preorder.watch);`)(esc, CFG, () => !!(CFG.signup && CFG.signup.action));
  return data;
}

/** web/config.js as data. */
export function loadConfig(webDir) {
  const win = {};
  new Function('window', fs.readFileSync(path.join(webDir, 'config.js'), 'utf8'))(win);
  return win.SKILLYARD_CONFIG || {};
}

/** The Teams Payment Links, or null while Teams cannot be bought. */
const teamsLinks = (webDir) => { const p = loadConfig(webDir).preorder || {}; return p.teamsMonthly ? { monthly: p.teamsMonthly, yearly: p.teamsYearly } : null; };

function allTools({ JOURNEY, PROTECT }) {
  const list = [];
  for (const s of JOURNEY) for (const t of s.tools) list.push({ ...t, step: s.step, stepId: s.id, tier: s.tier });
  for (const g of PROTECT.groups) for (const t of g.tools) list.push({ ...t, step: PROTECT.step, stepId: PROTECT.id, tier: PROTECT.tier, group: g.name });
  const seen = new Set();
  for (const t of list) { let s = slugify(t.name); while (seen.has(s)) s += '-2'; seen.add(s); t.slug = s; }
  return list;
}

const parseTable = (md) => {
  const rows = md.split('\n').filter((l) => /^\|/.test(l)).map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
  return rows.filter((r) => !r.every((c) => /^:?-+:?$/.test(c)));
};
const table = (rows, cls = 'list') => {
  if (!rows.length) return '';
  const [head, ...body] = rows;
  return `<table class="${cls}"><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${c && c.html !== undefined ? c.html : inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
};

export function prerenderSite({ out, webDir, reportsDir, siteUrl: siteUrlIn, now = new Date() }) {
  const siteUrl = String(siteUrlIn || process.env.SITE_URL || DEFAULT_SITE_URL).replace(/\/+$/, '');
  const today = now.toISOString().slice(0, 10);
  const journey = loadJourney(webDir);
  const BLOCKS_HOME = (() => { const src = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8'); const a = src.indexOf('const BLOCKS'); const z = src.indexOf(';\n', a); return a < 0 || z < 0 ? '' : new Function(`${src.slice(a, z)};\nreturn BLOCKS;`)(); })();
  const homeChecks = (() => { const src = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8'); const a = src.indexOf('const HOME_CHECKS'); const z = src.indexOf('\nconst ARROW', a); return a < 0 || z < 0 ? [] : new Function(`${src.slice(a, z)}\nreturn HOME_CHECKS;`)(); })();
  const tools = allTools(journey);
  const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
  const lib = readJson(path.join(out, 'media', 'library.json'));
  const proof = readJson(path.join(out, 'media', 'proof.json')) || {};
  const libSkills = lib?.skills || [];
  const libDate = (lib?.generatedAt || today).slice(0, 10);
  const urls = []; // { loc, lastmod }
  const texts = {}; // path -> plain text for llms-full.txt

  const write = (rel, content) => { const f = path.join(out, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); };

  const NAV = (b) => `<header class="top">
    <a class="brand" href="${b}"><span class="mark" aria-hidden="true"></span>skillhawk</a>
    <nav aria-label="Site"><a href="${b}#/?s=checks">Checks</a><a href="${b}proof/">Proof</a><a href="${b}pricing/">Pricing</a><a href="${b}skills/">Library</a><a href="https://github.com/agentwik-labs/skillhawk">GitHub</a></nav>
    <a class="top-cta" href="${b}install/">Install free</a>
  </header>`;
  const HOME_FOOT = (b) => `<div class="hr-home"><footer class="hm-foot">
  <div class="wrap">
    <svg class="blocks" viewBox="0 0 896 300" role="img" aria-label="skillhawk">${BLOCKS_HOME}</svg>
    <div class="foot-links">
      <div class="col"><b>Product</b><a href="${b}#/?s=checks">Checks</a><a href="${b}pricing/">Pricing</a><a href="${b}tools/">All commands</a><a href="${b}skills/">Library</a><a href="${b}audit/">Team checkup</a></div>
      <div class="col"><b>Learn</b><a href="${b}learn/">Answers</a><a href="${b}proof/">Proof</a><a href="${b}proof/fixes/">Fixes we sent</a><a href="${b}install/">Install</a></div>
      <div class="col"><b>Code</b><a href="https://github.com/agentwik-labs/skillhawk#readme">GitHub (MIT)</a><a href="${LISTINGS.npm}">npm</a><a href="${LISTINGS.glama}">Glama</a></div>
      <div class="contact"><b>Contact</b><a href="mailto:help@skillhawk.ai">help@skillhawk.ai</a><a href="${b}terms/">Terms and refunds</a><a href="${b}privacy/">Privacy</a></div>
    </div>
  </div>
</footer></div>`;
  const FOOT = (b) => `<footer class="foot"><span>Skillhawk shows what your coding agents left behind, and checks the skills they run. Open source (MIT). Questions: <a href="mailto:help@skillhawk.ai">help@skillhawk.ai</a></span><span><a href="${b}install/">Install</a> · <a href="${b}tools/">All commands</a> · <a href="${b}pricing/">Pricing</a> · <a href="${b}audit/">Team checkup</a> · <a href="${b}skills/">Library</a> · <a href="${b}proof/">Proof</a> · <a href="${b}learn/">Learn</a> · <a href="${b}terms/">Terms</a> · <a href="${b}privacy/">Privacy</a> · <a href="${b}llms.txt">llms.txt</a> · <a href="${LISTINGS.npm}">npm</a> · <a href="${LISTINGS.glama}">Glama</a> · <a href="https://github.com/agentwik-labs/skillhawk">GitHub</a></span></footer>`;

  // Library pages are short, near-identical pages, mostly about other people's skills. Google is asked to leave them
  // out so the site is judged on its guides and tools. They stay in the sitemap so Google recrawls them and sees the
  // tag; Bing and AI crawlers still index them. The /skills/ index itself stays in Google.
  const GOOGLE_HIDDEN = /^\/skills\/.+/;
  const page = ({ p, title, description, body, ld = [], lastmod = today, type = 'article' }) => {
    // Search results show about 60 characters of a title and 155 of a description; cut at a word, never mid-word.
    const clip = (t, n) => { t = String(t || '').replace(/\s+/g, ' ').trim(); if (t.length <= n) return t; const c = t.slice(0, n - 1); return `${c.slice(0, Math.max(c.lastIndexOf(' '), n * 0.6)).replace(/[\s,;:.\u2013\u2014-]+$/, '')}…`; };
    // Keep the brand suffix when it fits; a whole title without the brand beats a cut title with it.
    { const m = / \| Skillhawk$/.exec(title || ''); const base = m ? title.slice(0, m.index) : title; title = m && title.length <= 65 ? title : base.length <= 65 ? base : m ? `${clip(base, 65 - m[0].length)}${m[0]}` : clip(base, 65); }
    description = clip(description, 158);
    const depth = p.split('/').filter(Boolean).length;
    const b = depth ? '../'.repeat(depth) : '';
    const url = `${siteUrl}${p}`;
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${esc(url)}">${GOOGLE_HIDDEN.test(p) ? '\n  <meta name="googlebot" content="noindex, follow">' : ''}
  <meta property="og:type" content="${type}">
  <meta property="og:site_name" content="Skillhawk">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${esc(url)}">
  <meta property="og:image" content="${siteUrl}/media/og.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:image" content="${siteUrl}/media/og.png">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(description)}">
  <link rel="icon" href="${b}favicon.svg" type="image/svg+xml">
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&display=swap" rel="stylesheet">
  <link href="https://api.fontshare.com/v2/css?f[]=switzer@400,500,600&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="${b}style.css">
  <link rel="stylesheet" href="${b}landing.css">
  <link rel="stylesheet" href="${b}static.css">
  <link rel="stylesheet" href="${b}home.css">
  ${ld.map(jsonLd).join('\n  ')}
  ${beaconTag(siteUrl)}
</head>
<body class="sp">
  ${NAV(b)}
  <main class="sp-main">
${body(b)}
  </main>
  ${HOME_FOOT(b)}
</body>
</html>
`;
    write(`${p.replace(/^\//, '')}index.html`, html);
    urls.push({ loc: url, lastmod });
  };

  const crumbs = (items) => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map(([name, p], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${siteUrl}${p}` })) });
  const trail = (b, items) => `<nav class="sp-crumbs" aria-label="Breadcrumb">${items.map(([n, p]) => (p ? `<a href="${b}${p.replace(/^\//, '')}">${esc(n)}</a>` : `<span>${esc(n)}</span>`)).join(' / ')}</nav>`;
  const code = (s) => `<pre tabindex="0"><code>${esc(s)}</code></pre>`;

  // ---- static.css ---------------------------------------------------------------------------------------------
  write('static.css', `/* Styles for the pre-rendered pages. Colours, fonts and tables come from style.css. */
/* landing.css also has a .sp class (a card); the page body must not pick up its padding and grid. */
body.sp { padding: 0; display: flex; gap: 0; border-radius: 0; background: var(--bg); }
.sp-main { max-width: 980px; padding-top: 40px; padding-bottom: 120px; font-size: 17px; }
.sp-main h1 { font-size: clamp(44px, 5.4vw, 80px) !important; font-weight: 700; letter-spacing: -0.04em !important; line-height: 1 !important; max-width: 16ch; }
.sp-main h2 { font-size: clamp(26px, 2.4vw, 34px) !important; font-weight: 700; letter-spacing: -0.025em !important; margin-top: 56px !important; }
.sp-main .sp-answer { font-size: 21px; line-height: 1.45; }
.sp-main, .sp-main p, .sp-main li, .sp-main .sp-grid p { font-size: 17px !important; }
.sp-main .sp-grid + h2 { margin-top: 88px !important; }
.sp-main .sp-grid { display: grid !important; grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 28px 48px !important; }
.sp-main .sp-grid li { border-radius: 0 !important; border: 0 !important; background: none !important; padding: 0 !important; box-shadow: none !important; }
.sp-main .sp-grid li > a, .sp-main .sp-grid li > b { font-size: 20px; font-weight: 600; letter-spacing: -0.01em; }
@media (max-width: 700px) { .sp-main .sp-grid { grid-template-columns: 1fr !important; } }
.sp-main .sp-cta { background: var(--accent); color: #fff; padding: 14px 20px; text-decoration: none; font-weight: 600; display: inline-block; }
.sp-main pre { max-width: calc(100vw - 64px); box-sizing: border-box; overflow-x: auto; }
.sp-main h1 { font-size: clamp(1.9rem, 1.3rem + 2vw, 2.7rem); line-height: 1.12; letter-spacing: -0.03em; margin: 8px 0 14px; }
.sp-main h2 { font-size: 1.35rem; letter-spacing: -0.02em; margin: 34px 0 10px; }
.sp-main h3 { font-size: 1.05rem; margin: 22px 0 6px; }
.sp-main p, .sp-main li { font-size: 1.05rem; line-height: 1.6; color: var(--ink-2); max-width: 70ch; }
.sp-main p.sp-answer { color: var(--ink); font-size: 1.2rem; line-height: 1.5; }
.sp-main li { margin: 6px 0; }
.sp-main pre { background: var(--code-bg); border: 1px solid var(--line); border-radius: var(--radius); padding: 14px 16px; overflow-x: auto; font-size: 13px; line-height: 1.5; }
.sp-main :not(pre) > code { background: var(--code-bg); padding: 1px 6px; border-radius: 5px; }
.sp-main table.list { margin: 12px 0 20px; display: block; overflow-x: auto; }
.sp-crumbs { font-size: 13px; color: var(--muted); }
.sp-crumbs a { color: var(--muted); }
.sp-meta { font-size: 13px; color: var(--muted); }
.sp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px; padding: 0; list-style: none; }
.sp-grid li { border: 1px solid var(--line); border-radius: var(--radius); padding: 14px 16px; margin: 0; background: var(--surface); }
.sp-grid li a { font-weight: 600; text-decoration: none; }
.sp-grid li p { margin: 6px 0 0; font-size: 14px; }
.sp-cta { display: inline-block; margin: 8px 8px 0 0; padding: 9px 16px; border-radius: 8px; background: var(--accent); color: var(--accent-ink); text-decoration: none; font-weight: 500; }
.sp-badge { height: 20px; vertical-align: middle; }
.sp-step { margin: 26px 0; }
.sp-quote { border-left: 3px solid var(--line); padding-left: 12px; color: var(--muted); font-style: italic; }
@media (max-width: 600px) { .sp-main { padding: 20px 16px 48px; } .top { flex-wrap: wrap; gap: 10px 18px; padding: 14px 16px; } .top nav { flex-wrap: wrap; gap: 8px 16px; } }
`);

  // ---- tools --------------------------------------------------------------------------------------------------
  const NO_OUT = 'Run the command to see its output; no sample is shown here.';
  const noOutOf = (t) => t.noOut || NO_OUT;
  const toolText = (t) => `${t.name} (${t.step})\n${t.what}\nCommand: ${t.cmd}\n${t.out ? `Example output:\n${t.out}` : noOutOf(t)}\n${t.note ? `${t.note}\n` : ''}`;
  for (const t of tools) {
    const p = `/tools/${t.slug}/`;
    const firstSentence = `Skillhawk ${t.name}: ${t.what.split(/(?<=\.)\s/)[0].replace(/\.$/, '')}`;
    // A sentence too long for a search result gives way to the command itself, which is what people search for.
    const title = firstSentence.length <= 65 ? firstSentence : `${t.name}: the ${String(t.cmd).split(/\s+/).slice(0, 2).join(' ')} command | Skillhawk`;
    const ld = [crumbs([['Skillhawk', '/'], ['Tools', '/tools/'], [t.name, p]]), {
      '@context': 'https://schema.org', '@type': 'HowTo', name: `Use skillyard: ${t.name}`,
      step: [{ '@type': 'HowToStep', name: 'Run the command', text: `Run: ${npx(t.cmd)}` }, { '@type': 'HowToStep', name: 'Read the output', text: t.out || noOutOf(t) }],
    }];
    page({ p, title, description: `${t.what} Command: ${t.cmd}`.slice(0, 300), ld, body: (b) => `${trail(b, [['Skillhawk', ''], ['Tools', 'tools/'], [t.name]])}
    <h1>${esc(t.name)}</h1>
    <p class="sp-answer">${esc(t.what)}</p>
    <p class="sp-meta">${esc(t.step)} step · ${esc(t.tier)}</p>
    <h2>The command</h2>
    ${code(npx(t.cmd))}
    <h2>${t.out ? 'Example output' : 'Output'}</h2>
    ${t.out ? `<p>From a real run on the repository's examples, test fixtures or demo data; long output shortened.</p>${code(t.out)}` : `<p>${esc(noOutOf(t))}</p>`}
    ${t.note ? `<p>${esc(t.note)}</p>` : ''}
    ${(() => { const w = t.cmd.split(' ')[1]; const rel = LEARN.filter((l) => new RegExp(`skillhawk ${w}\\b`).test(l.command?.code || '')); return rel.length ? `<h2>Answers</h2><ul>${rel.map((l) => `<li><a href="${b}learn/${l.slug}/">${esc(l.title)}</a></li>`).join('')}</ul>` : ''; })()}
    <p><a href="${b}tools/">All tools</a> · <a href="${b}#/?s=${t.stepId}">See it in the app</a> · <a href="https://github.com/agentwik-labs/skillhawk">Source on GitHub</a></p>` });
    texts[p] = toolText(t);
  }
  page({ p: '/tools/', title: 'Skillhawk commands: every check, with real output', description: 'Every Skillhawk command with what it does, how to run it and real example output.', ld: [crumbs([['Skillhawk', '/'], ['Tools', '/tools/']])],
    body: (b) => `${trail(b, [['Skillhawk', ''], ['Tools']])}
    <h1>All Skillhawk commands</h1>
    <p class="sp-answer">Every command is free, open source and runs on your machine. Autopilot runs the checks for you in the background. The Protect commands (company vault, offboarding, leak tracing) need a <a href="${b}teams/">Teams</a> license.</p>
    <h2>Checks: what your agents left behind</h2><p>Run them one at a time, or all at once with <code>npx skillhawk brief</code>.</p><ul class="sp-grid">${homeChecks.map(([name, what, cmd]) => `<li><b>${esc(name)}</b><p>${esc(what)}</p><p><code>${esc(cmd)}</code></p></li>`).join('')}</ul>
    <h2>Skills: build, check, improve</h2>
    ${[...journey.JOURNEY, journey.PROTECT].map((s) => `<h2>${esc(s.step)}: ${esc(s.h)}</h2><p>${esc(s.promise)}</p><ul class="sp-grid">${tools.filter((t) => t.stepId === s.id).map((t) => `<li><a href="${b}tools/${t.slug}/">${esc(t.name)}</a><p>${esc(t.what)}</p></li>`).join('')}</ul>`).join('\n')}` });

  // ---- pricing ------------------------------------------------------------------------------------------------
  const P = journey.PRICING;
  if (P) {
    const plan = (id) => P.plans.find((x) => x.id === id);
    const team = plan('team');
    const perOf = (x) => (x.per ? ` ${x.per}` : '');
    // Listed prices only: nothing is sold through this page (no checkout), so the offers carry no url or availability.
    const offers = P.plans.filter((x) => typeof x.monthlyUsd === 'number').map((x) => ({ '@type': 'Offer', name: x.name, price: String(x.monthlyUsd), priceCurrency: 'USD', description: `${x.price}${perOf(x)}. ${x.blurb} ${P.note}` }));
    const watch = plan('watch');
    const summary = `Free open-source developer tools.${watch ? ` Autopilot ${watch.price}${perOf(watch)} (on sale; founding price $9 a month for the first 100).` : ''}${team ? ` Teams ${team.price} ${team.per} ${team.onSale ? '(on sale)' : '(waitlist)'}.` : ''}`;
    page({ p: '/pricing/', title: 'Skillhawk pricing: free checks today, Autopilot from $9 a month', description: `${summary} ${P.note}`,
      ld: [crumbs([['Skillhawk', '/'], ['Pricing', '/pricing/']]), { '@context': 'https://schema.org', '@type': 'Product', name: 'Skillhawk', description: 'Build, check and protect your company\'s AI agent skills.', offers }],
      body: (b) => `${trail(b, [['Skillhawk', ''], ['Pricing']])}
    <h1>${esc(P.heading || 'Skillhawk pricing')}</h1>
    <p class="sp-answer">The checks are free and open source, and run on your machine. Autopilot runs them for you in the background: $9 a month for the first 100 buyers, kept while you stay subscribed, then $19 a month or $190 a year. Cancel any time. Teams${team?.onSale ? ' is' : ' is a waitlist:'} $30 per developer a month.</p>
    <p><a class="sp-cta" href="${b}#/?s=pilot">Get Autopilot, $9 a month</a></p>
    ${P.plans.map((x) => `<h2>${esc(x.name)}: ${esc(x.price)}${esc(perOf(x))}</h2><p>${esc(x.blurb)}</p><ul>${x.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`).join('\n')}
    <p><a href="${b}#/?s=pilot">Get Autopilot</a> · <a href="${b}teams/">Teams: ${team?.onSale ? 'buy it or start a pilot' : 'start a pilot or join the waitlist'}</a></p>` });
    texts['/pricing/'] = `Pricing\n${P.plans.map((x) => `${x.name}: ${x.price}${perOf(x)}. ${x.blurb} ${x.items.join('; ')}.`).join('\n')}\n${P.note}`;
    // The pricing page is drawn in the home page's language (home.css + pricing.css), not the plain text-page shell.
    {
      const src = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
      const grab = (name, until) => { const a = src.indexOf(`const ${name}`); const z = src.indexOf(until, a); return a < 0 || z < 0 ? '' : new Function(`${src.slice(a, z)}\nreturn ${name};`)(); };
      const ARROW_SVG = grab('ARROW', '\nconst BLOCKS'); const BLOCKS_SVG = grab('BLOCKS', ';\n') ;
      const cfgSrc = fs.readFileSync(path.join(webDir, 'config.js'), 'utf8');
      const link = (k) => (new RegExp(`${k}: '([^']+)'`).exec(cfgSrc) || [])[1];
      const links = { founding: link('watch'), monthly: link('watchMonthly'), yearly: link('watchYearly'), teamsMonthly: link('teamsMonthly'), teamsYearly: link('teamsYearly') };
      if (links.founding) {
        const f = path.join(out, 'pricing', 'index.html');
        let html = fs.readFileSync(f, 'utf8');
        html = html.replace(/<link rel="stylesheet" href="\.\.\/style\.css">\n  <link rel="stylesheet" href="\.\.\/landing\.css">\n  <link rel="stylesheet" href="\.\.\/static\.css">/, '<link rel="preconnect" href="https://fonts.googleapis.com">\n  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&display=swap" rel="stylesheet">\n  <link rel="stylesheet" href="../home.css">\n  <link rel="stylesheet" href="../pricing.css">')
          .replace(/<body class="sp">[\s\S]*<\/body>/, () => `<body class="hp">\n${pricingBody({ b: '../', links, blocks: BLOCKS_SVG, arrow: ARROW_SVG })}\n</body>`);
        fs.writeFileSync(f, html);
      }
    }
  }

  // ---- terms and privacy -----------------------------------------------------------------------------------------
  for (const d of LEGAL) {
    page({ p: d.path, title: `${d.title} | Skillhawk`, description: d.description, lastmod: LEGAL_UPDATED,
      ld: [crumbs([['Skillhawk', '/'], [d.title, d.path]])],
      body: (b) => `${trail(b, [['Skillhawk', ''], [d.title]])}
    <h1>${esc(d.title)}</h1>
    <p class="sp-meta">Last updated ${LEGAL_UPDATED}</p>
    ${d.sections.map(([h, ps]) => `<h2>${esc(h)}</h2>${ps.map((x) => (Array.isArray(x) ? `<ul>${x.map((i) => `<li>${i}</li>`).join('')}</ul>` : `<p>${x}</p>`)).join('')}`).join('\n')}` });
  }

  // ---- teams: the Teams page, in the home page's language, with the seat calculator ------------------------------
  if (P && journey.PROTECT) {
    const team = P.plans.find((x) => x.id === 'team');
    const strip = (x, w) => x.replace(new RegExp(`^${w}: `), '');
    const built = (team?.items || []).filter((x) => x.startsWith('Built: ')).map((x) => strip(x, 'Built'));
    const building = (team?.items || []).filter((x) => x.startsWith('Building: ')).map((x) => strip(x, 'Building'));
    const groups = journey.PROTECT.groups.map((g) => ({ name: g.name, tools: g.tools.filter((t) => !/Not offered/.test(t.note || '')) }));
    page({ p: '/teams/', title: 'Skillhawk Teams: one policy for every coding agent', description: `${team ? `${team.price} ${team.per}. ` : ''}One set of rules for Claude Code, Codex, Gemini CLI and GitHub Copilot, and a check that each machine still follows it, and team knowledge that stays when someone leaves. ${team?.onSale ? 'Buy it online or start with a 30-day pilot.' : '30-day pilot or free waitlist.'}`,
      ld: [crumbs([['Skillhawk', '/'], ['Teams', '/teams/']])],
      body: (b) => `${trail(b, [['Skillhawk', ''], ['Teams']])}
    <h1>Skillhawk Teams</h1>
    <p class="sp-answer">${esc(team ? `${team.price} ${team.per}.` : '')} ${esc(team?.blurb || '')}</p>
    <ul>${built.map((x) => `<li>Built: ${esc(x)}</li>`).join('')}${building.map((x) => `<li>Building: ${esc(x)}</li>`).join('')}</ul>` });
    texts['/teams/'] = `Teams\n${team ? `${team.price} ${team.per}. ${team.blurb}` : ''}\n${[...built.map((x) => `Built: ${x}`), ...building.map((x) => `Building: ${x}`)].join('\n')}`;
    const src = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
    const grab = (name, until) => { const a = src.indexOf(`const ${name}`); const z = src.indexOf(until, a); return a < 0 || z < 0 ? '' : new Function(`${src.slice(a, z)}\nreturn ${name};`)(); };
    const f = path.join(out, 'teams', 'index.html');
    let html = fs.readFileSync(f, 'utf8');
    html = html.replace(/<link rel="stylesheet" href="\.\.\/style\.css">\n  <link rel="stylesheet" href="\.\.\/landing\.css">\n  <link rel="stylesheet" href="\.\.\/static\.css">/, '<link rel="preconnect" href="https://fonts.googleapis.com">\n  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&display=swap" rel="stylesheet">\n  <link rel="stylesheet" href="../home.css">\n  <link rel="stylesheet" href="../pricing.css">')
      .replace(/<body class="sp">[\s\S]*<\/body>/, () => `<body class="hp">\n${teamsBody({ b: '../', buy: teamsLinks(webDir), blocks: grab('BLOCKS', ';\n'), arrow: grab('ARROW', '\nconst BLOCKS'), built, building, groups })}\n</body>`);
    fs.writeFileSync(f, html);
  }

  // ---- contact: a form that reaches the support inbox. The site names the business, never a person. ---------------
  {
    const api = loadConfig(webDir).contactApi;
    if (api) {
      page({ p: '/contact/', title: 'Contact Skillhawk', description: 'Ask a question, start a Teams pilot or get help with a license key. A person reads every message and answers by email.',
        ld: [crumbs([['Skillhawk', '/'], ['Contact', '/contact/']])],
        body: (b) => `${trail(b, [['Skillhawk', ''], ['Contact']])}
    <h1>Contact Skillhawk</h1>
    <p class="sp-answer">Ask a question, start a Teams pilot or get help with a license key. A person reads every message and answers by email. You can also write to help@skillhawk.ai.</p>` });
      texts['/contact/'] = 'Contact\nAsk a question, start a Teams pilot or get help with a license key through the form at /contact/, or write to help@skillhawk.ai. A person reads every message and answers by email.';
      const src = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
      const grab = (name, until) => { const a = src.indexOf(`const ${name}`); const z = src.indexOf(until, a); return a < 0 || z < 0 ? '' : new Function(`${src.slice(a, z)}\nreturn ${name};`)(); };
      const f = path.join(out, 'contact', 'index.html');
      let html = fs.readFileSync(f, 'utf8');
      html = html.replace(/<link rel="stylesheet" href="\.\.\/style\.css">\n  <link rel="stylesheet" href="\.\.\/landing\.css">\n  <link rel="stylesheet" href="\.\.\/static\.css">/, '<link rel="preconnect" href="https://fonts.googleapis.com">\n  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&display=swap" rel="stylesheet">\n  <link rel="stylesheet" href="../home.css">\n  <link rel="stylesheet" href="../pricing.css">')
        .replace(/<body class="sp">[\s\S]*<\/body>/, () => `<body class="hp">\n${contactBody({ b: '../', api, blocks: grab('BLOCKS', ';\n'), arrow: grab('ARROW', '\nconst BLOCKS') })}\n</body>`);
      fs.writeFileSync(f, html);
    }
  }

  // ---- audit: the checkup, run with a team ------------------------------------------------------------------------
  {
    const mail = 'mailto:hello@skillhawk.ai?subject=AI%20agent%20checkup&body=Number%20of%20developers%3A%20%0AAgents%20we%20use%20(Claude%20Code%2C%20Codex%2C%20other)%3A%20%0AWhat%20made%20us%20look%3A%20';
    const sampleDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'examples', 'checkup');
    const samples = fs.existsSync(sampleDir) ? fs.readdirSync(sampleDir).filter((f) => f.endsWith('.json')).sort().map((f) => readJson(path.join(sampleDir, f))) : [];
    if (samples.length) write('audit/sample.html', renderHtml(combine(samples), { company: 'Example Co', date: samples[0].to }));
    const FINDS = [
      ['What your agents cost', 'Claude Code use at API list prices, by model, repo and machine, and how much ran with nobody at the keyboard.'],
      ['Keys in agent logs', 'Keys and passwords that were pasted or printed into Claude Code and Codex logs on developer machines.'],
      ['Risky permissions', 'Rules that let an agent do far more than intended, and tool servers with secrets or unpinned code.'],
      ['Weakened tests', 'Recent commits that skipped, deleted or loosened tests, listed for a person to judge.'],
    ];
    page({ p: '/audit/', title: 'AI agent checkup for engineering teams | Skillhawk', description: 'See what coding agents cost your team, which keys they left in logs, what they are allowed to do and which tests were weakened. Runs on your machines.',
      ld: [crumbs([['Skillhawk', '/'], ['Team checkup', '/audit/']])],
      body: (b) => `${trail(b, [['Skillhawk', ''], ['Team checkup']])}
    <h1>Find out what coding agents are doing across your team</h1>
    <p class="sp-answer">For teams of 20 to 100 developers using Claude Code or Codex. One week, one report, and the fixes to go with it.</p>
    <p><a class="sp-cta" href="${mail}">Ask about a team checkup</a>${samples.length ? `<a href="${b}audit/sample.html">See a made-up sample report</a>` : ''}</p>
    <h2>What it finds</h2>
    <ul>${FINDS.map(([h, t]) => `<li><b>${esc(h)}.</b> ${esc(t)}</li>`).join('')}</ul>
    <h2>How it works</h2>
    <ol><li>Each developer runs one command on their own machine. It sends nothing.</li><li>They read the file it wrote, then share it with you.</li><li>We combine the files, check the findings by hand and go through them with you.</li><li>We help fix the most serious ones.</li></ol>
    <h2>What leaves a machine</h2>
    <p>Only the file a developer chooses to share: counts, costs, model names, repo and file names, and commit ids. Keys, prompts, agent replies and code are left out. <code>--hide-names</code> replaces repo and file names. <a href="https://github.com/agentwik-labs/skillhawk/blob/main/docs/checkup-data.md" rel="noopener">The full list of what is in the file</a>.</p>
    <h2>Try it yourself, free</h2>
    ${code('npx skillhawk checkup\nnpx skillhawk checkup report *.json --for "Your team"')}
    <p>The tool is open source (MIT), so you can run the whole thing without us.</p>
    <h2>What it does not do</h2>
    <p>It looks for known patterns, so it can miss a problem or flag something harmless. Costs cover Claude Code only. It is not a penetration test or a compliance certificate.</p>` });
    texts['/audit/'] = `Team checkup\n${FINDS.map(([h, t]) => `${h}: ${t}`).join('\n')}\nRun: npx skillhawk checkup; npx skillhawk checkup report *.json\nContact: hello@skillhawk.ai`;
  }

  // ---- install: where to find Skillhawk in the tools people already use ---------------------------------------
  {
    const mcpJson = (key, extra = {}) => JSON.stringify({ [key]: { skillhawk: { ...extra, command: 'npx', args: ['-y', 'skillhawk', 'mcp'] } } }, null, 2);
    const CLIENTS = [
      ['Claude Code', 'npx skillhawk connect claude --write', 'claude mcp add --scope user skillhawk -- npx -y skillhawk mcp'],
      ['Codex', 'npx skillhawk connect codex --write', '# ~/.codex/config.toml\n[mcp_servers.skillhawk]\ncommand = "npx"\nargs = ["-y", "skillhawk", "mcp"]'],
      ['Cursor', 'npx skillhawk connect cursor --write', `// .cursor/mcp.json\n${mcpJson('mcpServers')}`],
      ['VS Code (Copilot)', 'npx skillhawk connect vscode --write', `// .vscode/mcp.json\n${mcpJson('servers', { type: 'stdio' })}`],
      ['Gemini CLI', 'npx skillhawk connect gemini --write', `// ~/.gemini/settings.json\n${mcpJson('mcpServers')}`],
      ['Claude Desktop', 'npx skillhawk connect claude-desktop --write', `// claude_desktop_config.json\n${mcpJson('mcpServers')}`],
    ];
    const LISTED = [
      ['npm', LISTINGS.npm, 'The package: npx skillhawk, no install needed.'],
      ['Official MCP Registry', LISTINGS.registry, 'Listed as io.github.agentwik-labs/skillhawk (registry entry, JSON).'],
      ['Glama MCP directory', LISTINGS.glama, 'MCP server listing with a build test of the tools.'],
      ['GitHub', 'https://github.com/agentwik-labs/skillhawk', 'Source, issues and releases (MIT).'],
    ];
    const FOR_AGENTS = [
      ['llms.txt', '/llms.txt', 'Site summary for language models.'],
      ['Agent skill', '/.well-known/agent-skills/skillhawk/SKILL.md', 'A SKILL.md your agent can load to use Skillhawk (discovery index at /.well-known/agent-skills/index.json).'],
    ];
    page({ p: '/install/', title: 'Install Skillhawk: CLI, MCP server and where to find it | Skillhawk',
      description: 'Run Skillhawk with npx, add its MCP server to Claude Code, Codex, Cursor, VS Code, Gemini CLI or Claude Desktop, and find it on npm, the MCP Registry and Glama.',
      ld: [crumbs([['Skillhawk', '/'], ['Install', '/install/']])],
      body: (b) => `${trail(b, [['Skillhawk', ''], ['Install']])}
    <h1>Use Skillhawk where you already work</h1>
    <p class="sp-answer">Everything here is free and open source and runs on your machine: no account, no key, nothing uploaded. You need Node.js 20 or newer.</p>
    <h2>1. Run the free check</h2>
    ${code('npx skillhawk brief')}
    <p>One list of what needs you: agents that bill a pay-per-token API key instead of your subscription, keys left in session logs, unsaved agent work, stuck sessions and usage pace. It prints variable names only, never key values. More commands on the <a href="${b}tools/">tools</a> page.</p>
    <h2>2. In Claude Code: install the plugin</h2>
    ${code('/plugin install skillhawk --marketplace agentwik-labs/skillhawk')}
    <p>Type it in Claude Code (2.1.275 or later). You get the MCP server, the commands <code>/skillhawk:billing</code>, <code>/skillhawk:review-skills</code> and <code>/skillhawk:secure</code>, and one line at session start only when a scheduled agent or your shell is set to bill an API key. It stays silent otherwise; <code>SKILLHAWK_NO_HINTS=1</code> turns it off. On older versions: <code>/plugin marketplace add agentwik-labs/skillhawk</code>, then <code>/plugin install skillhawk@skillhawk</code>.</p>
    <h2>3. Or add the MCP server to any agent</h2>
    <p>Your agent gets six tools: <code>check_agents</code>, <code>review_skill</code>, <code>secure_scan</code>, <code>compile_skill</code>, <code>map_query</code> and <code>skill_section</code>, plus three slash commands. In Claude Code type <code>/mcp__skillhawk__billing</code>, <code>/mcp__skillhawk__review-skills</code> or <code>/mcp__skillhawk__secure</code>. They run locally over stdio. <code>connect</code> writes the config for you; without <code>--write</code> it prints it so you can check it first.</p>
    ${CLIENTS.map(([n, cmd, manual]) => `<h3>${esc(n)}</h3>${code(cmd)}<details><summary>Or add it by hand</summary>${code(manual)}</details>`).join('\n')}
    <p>Any other MCP client: start the server with <code>npx -y skillhawk mcp</code>.</p>
    <h2>4. Find Skillhawk in directories</h2>
    <ul>${LISTED.map(([n, u, d]) => `<li><a href="${esc(u)}" rel="noopener">${esc(n)}</a>: ${esc(d)}</li>`).join('')}</ul>
    <h2>For agents reading this site</h2>
    <ul>${FOR_AGENTS.map(([n, u, d]) => `<li><a href="${b}${u.replace(/^\//, '')}">${esc(n)}</a>: ${esc(d)}</li>`).join('')}</ul>
    <p>The home page also offers browser agents two read-only WebMCP tools, where the browser supports WebMCP.</p>
    <h2>Questions</h2>
    <p>Email <a href="mailto:help@skillhawk.ai">help@skillhawk.ai</a> or open an issue on <a href="https://github.com/agentwik-labs/skillhawk/issues" rel="noopener">GitHub</a>.</p>` });
    texts['/install/'] = `Install\nRun: npx skillhawk brief\nMCP: ${CLIENTS.map(([n, cmd]) => `${n}: ${cmd}`).join('; ')}. Any client: npx -y skillhawk mcp\nListed on: ${LISTED.map(([n, u]) => `${n} ${u}`).join('; ')}\nContact: help@skillhawk.ai`;
  }

  // ---- skills -------------------------------------------------------------------------------------------------
  const refOf = (s) => (idScope(s) === 'skillyard' ? s.name : s.id);
  const srcUrl = (s) => (s.source?.repo ? (/^https?:/.test(s.source.repo) ? s.source.repo : `https://github.com/${s.source.repo}`) : null);
  const idScope = (s) => s.id.split('/')[0].slice(1);
  const skillPath = (s) => `/skills/${idScope(s)}/${s.name}/`;
  const badgeFile = (s) => `media/badges/${idScope(s)}/${s.name}.svg`;
  const nFind = (f) => (f ? f.high + f.medium + f.low : 0);
  const ownerOf = (s) => { const u = srcUrl(s); const m = u && /^https:\/\/github\.com\/([^/]+)\//.exec(`${u}/`); return m ? m[1] : null; };
  const catSlug = (c) => String(c).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  for (const s of libSkills) {
    const p = skillPath(s);
    const title = `${s.title} skill, grade ${s.grade} | Skillhawk`;
    const n = nFind(s.findings);
    // The grade goes first so it survives the cut; the skill's own text may already end in an ellipsis.
    const facts = `Grade ${s.grade} (${s.score}/100), ${n ? `${n} review finding${n > 1 ? 's' : ''}` : 'no review findings'}, ${SECURE_LABEL[s.secure].toLowerCase()}. `.replace(/\s+/g, ' ');
    // Longest ending that fits a search snippet whole, so nothing is cut.
    const desc = [`${n ? `See the top findings for ${s.title}, or grade` : `${s.title}, a ${s.category} skill. Grade`} your own skills free with Skillhawk.`, `${s.title}: grade your own skills free.`, 'Grade your own skills free.'].map((e) => `${facts} ${e}`).find((d) => d.length <= 158) || facts;
    const hasBadge = fs.existsSync(path.join(out, badgeFile(s)));
    const li = (f) => `<li><b>${esc(f.severity)}</b> <code>${esc(f.file)}:${f.line}</code> [${esc(f.rule)}] ${esc(f.message)}</li>`;
    page({ p, title, description: desc, lastmod: libDate, ld: [crumbs([['Skillhawk', '/'], ['Skills', '/skills/'], [s.title, p]])], body: (b) => `${trail(b, [['Skillhawk', ''], ['Skills', 'skills/'], [s.title]])}
    <h1>${esc(s.title)}</h1>
    <p class="sp-answer">${esc(s.description)}</p>
    <p class="sp-meta"><code>${esc(s.id)}</code> · <a href="${b}skills/category/${catSlug(s.category)}/">${esc(s.category)}</a>${hasBadge ? ` · <img class="sp-badge" src="${b}${badgeFile(s)}" alt="Skillhawk badge: grade ${esc(s.grade)}">` : ''}</p>
    <h2>Skillhawk's judgement</h2>
    ${table([['Measure', 'Result'], ['Grade', `${s.grade} (${s.score}/100)`], ['Review findings', n ? `${n} (${s.findings.high} high, ${s.findings.medium} medium, ${s.findings.low} low)` : 'none'], ['Security', `${SECURE_LABEL[s.secure]}${nFind(s.secureFindings) ? ` (${s.secureFindings.high} high, ${s.secureFindings.medium} medium, ${s.secureFindings.low} low)` : ''}`], ['Size', `about ${s.tokens} tokens, paid on every load`], ['Licence', s.source?.licence || 'not stated'], ['Source', srcUrl(s) ? srcUrl(s) : 'Skillhawk community']])}
    ${s.top?.length ? `<h3>Top review findings</h3><ul>${s.top.map(li).join('')}</ul>` : ''}
    ${s.secureTop?.length ? `<h3>Security findings</h3><ul>${s.secureTop.map(li).join('')}</ul>` : ''}
    <p class="sp-meta">Judged ${esc(libDate)} by <code>skillhawk review</code> and <code>skillhawk secure</code>, the same code as the CLI. Method on the <a href="${b}proof/library/">library grades</a> page. Automated checks, not an endorsement.</p>
    <p>Check your own skills and agents, free: <code>npx skillhawk brief</code>. <a href="${b}install/">How to install</a>.</p>
    <h2>Install</h2>
    ${code(npx(`skillhawk install ${refOf(s)} --agent claude`))}
    <p>Add <code>-g</code> to install for every project. ${srcUrl(s) ? `Original source: <a href="${esc(srcUrl(s))}" rel="noopener">${esc(srcUrl(s).replace('https://github.com/', ''))}</a> (${esc(s.source.licence || 'licence not stated')}).` : 'Maintained in the Skillhawk community registry.'}</p>
    <p><a class="sp-cta" href="${b}#/skill/${esc(s.id)}">Open the full skill in the app</a><a href="${b}skills/">All skills</a>${ownerOf(s) ? ` · <a href="${b}skills/from/${catSlug(ownerOf(s))}/">More from ${esc(ownerOf(s))}</a>` : ''}</p>` });
  }
  const byGrade = (g) => libSkills.filter((s) => s.grade === g).length;
  page({ p: '/skills/', title: `Agent skill library: ${libSkills.length} skills graded A to F | Skillhawk`, description: `${libSkills.length} public agent skills with Skillhawk's grade, findings and security status. Install them from a registry you run yourself (skillhawk serve).`, lastmod: libDate, ld: [crumbs([['Skillhawk', '/'], ['Skills', '/skills/']])],
    body: (b) => `${trail(b, [['Skillhawk', ''], ['Skills']])}
    <h1>Skill library</h1>
    <p class="sp-answer">${libSkills.length} public skills, each graded A to F by <code>skillhawk review</code> and checked by <code>skillhawk secure</code>. Judged ${esc(libDate)}. <a href="${b}proof/library/">How we grade</a>.</p>
    <p class="sp-meta">By category: ${[...new Set(libSkills.map((s) => s.category))].sort().map((c) => `<a href="${b}skills/category/${catSlug(c)}/">${esc(c)}</a>`).join(' · ')}</p>
    <p class="sp-meta">By source: ${[...new Set(libSkills.map(ownerOf).filter(Boolean))].sort().map((o) => `<a href="${b}skills/from/${catSlug(o)}/">${esc(o)}</a>`).join(' · ')}</p>
    ${table([['Skill', 'Grade', 'Security', 'Category', 'Licence'], ...[...libSkills].sort((a, c) => a.name.localeCompare(c.name)).map((s) => [{ html: `<a href="${b}skills/${idScope(s)}/${s.name}/">${esc(s.title)}</a>` }, s.grade, SECURE_LABEL[s.secure], { html: `<a href="${b}skills/category/${catSlug(s.category)}/">${esc(s.category)}</a>` }, s.source?.licence || '-'])])}` });
  // One hub per source owner (the GitHub account a skill was taken from). Each says plainly that the grades are ours.
  for (const owner of [...new Set(libSkills.map(ownerOf).filter(Boolean))].sort()) {
    const from = libSkills.filter((s) => ownerOf(s) === owner).sort((a, c) => c.score - a.score || a.name.localeCompare(c.name));
    const spread = ['A', 'B', 'C', 'D', 'F'].map((k) => [k, from.filter((s) => s.grade === k).length]).filter(([, v]) => v).map(([k, v]) => `${v} grade ${k}`).join(', ');
    const clean = from.filter((s) => s.secure === 'clean').length;
    const repos = [...new Set(from.map(srcUrl))];
    const p = `/skills/from/${catSlug(owner)}/`;
    page({ p, title: `Agent skills from ${owner}, graded A to F | Skillhawk`, description: [`${from.length} public agent skills from ${owner}, graded by Skillhawk: ${spread}.`, ' Grade your own skills free.'].reduce((d, e) => ((d + e).length <= 158 ? d + e : d)), lastmod: libDate, ld: [crumbs([['Skillhawk', '/'], ['Skills', '/skills/'], [owner, p]])],
      body: (b) => `${trail(b, [['Skillhawk', ''], ['Skills', 'skills/'], [owner]])}
    <h1>Agent skills from ${esc(owner)}</h1>
    <p class="sp-answer">${from.length} public skills that ${esc(owner)} published on GitHub, graded by <code>skillhawk review</code> and checked by <code>skillhawk secure</code>: ${spread}. ${clean} of ${from.length} have no security findings. Judged ${esc(libDate)}. <a href="${b}proof/library/">How we grade</a>.</p>
    <p class="sp-meta">These are Skillhawk's own automated grades of public files. Skillhawk is not affiliated with ${esc(owner)}, and a grade is not an endorsement by either side. Source: ${repos.map((u) => `<a href="${esc(u)}" rel="noopener">${esc(u.replace('https://github.com/', ''))}</a>`).join(', ')}.</p>
    ${table([['Skill', 'Grade', 'Score', 'Review findings', 'Security'], ...from.map((s) => [{ html: `<a href="${b}skills/${idScope(s)}/${s.name}/">${esc(s.title)}</a>` }, s.grade, `${s.score}/100`, String(nFind(s.findings)), SECURE_LABEL[s.secure]])])}
    <p>Check your own skills and agents, free: <code>npx skillhawk brief</code>. <a href="${b}skills/">All skills</a>.</p>` });
  }
  // One hub per category: the grade spread and every skill in it.
  for (const cat of [...new Set(libSkills.map((s) => s.category))].sort()) {
    const inCat = libSkills.filter((s) => s.category === cat).sort((a, c) => c.score - a.score || a.name.localeCompare(c.name));
    const spread = ['A', 'B', 'C', 'D', 'F'].map((k) => [k, inCat.filter((s) => s.grade === k).length]).filter(([, v]) => v).map(([k, v]) => `${v} grade ${k}`).join(', ');
    const clean = inCat.filter((s) => s.secure === 'clean').length;
    const p = `/skills/category/${catSlug(cat)}/`;
    const Cat = { ai: 'AI', devops: 'DevOps' }[cat] || cat[0].toUpperCase() + cat.slice(1);
    page({ p, title: `${Cat} agent skills, graded A to F | Skillhawk`, description: [`${inCat.length} ${Cat} agent skills graded by Skillhawk: ${spread}.`, ` ${clean} have no security findings.`, ' Grade your own skills free.'].reduce((d, e) => ((d + e).length <= 158 ? d + e : d)), lastmod: libDate, ld: [crumbs([['Skillhawk', '/'], ['Skills', '/skills/'], [cat, p]])],
      body: (b) => `${trail(b, [['Skillhawk', ''], ['Skills', 'skills/'], [cat]])}
    <h1>${esc(Cat)} agent skills</h1>
    <p class="sp-answer">${inCat.length} public ${esc(cat)} skills, graded by <code>skillhawk review</code> and checked by <code>skillhawk secure</code>: ${spread}. ${clean} of ${inCat.length} have no security findings. Judged ${esc(libDate)}. <a href="${b}proof/library/">How we grade</a>.</p>
    ${table([['Skill', 'Grade', 'Score', 'Review findings', 'Security'], ...inCat.map((s) => [{ html: `<a href="${b}skills/${idScope(s)}/${s.name}/">${esc(s.title)}</a>` }, s.grade, `${s.score}/100`, String(nFind(s.findings)), SECURE_LABEL[s.secure]])])}
    <p>Check your own skills and agents, free: <code>npx skillhawk brief</code>. <a href="${b}skills/">All skills</a>.</p>` });
  }

  // ---- proof --------------------------------------------------------------------------------------------------
  const report = (f) => { try { return fs.readFileSync(path.join(reportsDir, f), 'utf8'); } catch { return ''; } };
  const proofPages = [];
  const proofPage = (slug, title, description, lastmod, body, text) => {
    const p = `/proof/${slug}/`;
    proofPages.push({ slug, title, description, p });
    page({ p, title, description, lastmod, ld: [crumbs([['Skillhawk', '/'], ['Proof', '/proof/'], [title, p]])], body: (b) => `${trail(b, [['Skillhawk', ''], ['Proof', 'proof/'], [title]])}\n${body(b)}` });
    texts[p] = text;
  };
  const sc = proof.scan || {};
  const scanMd = report('2026-10-top-skills-scan.md');
  const scanRows = parseTable((scanMd.match(/\| Flag \|[\s\S]*?(?=\n\n)/) || [''])[0]);
  proofPage('scan', 'We scanned 511 public agent skills: what we found', 'Scan of 511 unique skills from 34 GitHub repos (2026-10-29): 96 ship scripts, 85 make network calls, 0 confirmed malicious. Method and limits included.', '2026-10-29', () => `
    <h1>We scanned ${sc.skills || 511} skills from the 34 repositories linked from the skills.sh leaderboard</h1>
    <p class="sp-answer">On 2026-10-29 we scanned ${sc.skills || 511} unique skills from the 34 GitHub repositories linked from the skills.sh all-time leaderboard. ${sc.confirmed_malicious ?? 0} were confirmed malicious after we hand-read every critical flag. ${sc.ship_scripts || 96} ship executable scripts, ${sc.network_calls || 85} make network calls from their scripts, and ${sc.fail_format || 33} fail the Agent Skills format.</p>
    <h2>Numbers</h2>
    ${table([['Measure', 'Count'], ['Unique skills scanned', String(sc.skills || 511)], ['Source repositories', '34'], ['Skills that ship executable scripts', String(sc.ship_scripts || 96)], ['Skills with network calls in scripts', String(sc.network_calls || 85)], ['Skills failing the Agent Skills format', String(sc.fail_format || 33)], ['Confirmed malicious (by this method)', String(sc.confirmed_malicious ?? 0)]])}
    <h2>What the false positives were</h2>
    <p>Our first pass flagged 40 folders as critical; all 40 were false positives. Good skills quote injection attacks to teach the agent to spot them, so a scanner that blocks on the phrase blocks the safest skills.</p>
    ${table(scanRows)}
    <h2>Method</h2>
    <ol><li>Took every repo linked from the skills.sh home page leaderboard on 2026-10-29 (34 repos), shallow-cloned each, ran nothing.</li><li>Found every folder with a <code>SKILL.md</code>, ran the Agent Skills format check and Skillhawk's scanner, and de-duplicated by <code>SKILL.md</code> hash.</li><li>Read every critical finding in context by hand.</li></ol>
    <p><b>Limits.</b> It is pattern matching, not a sandbox. It cannot see what a downloaded binary does, and a careful attacker can write around regexes. Read "0 confirmed" as "0 found by this method", not "safe". Rerun it with <code>npx skillhawk scan &lt;dir&gt;</code>.</p>
    <p><a href="../../learn/are-agent-skills-safe/">Are agent skills safe? What to check before installing one</a></p>`,
  `511-skill scan (2026-10-29): ${sc.skills || 511} unique skills, 34 repos; ${sc.ship_scripts} ship scripts, ${sc.network_calls} network calls, ${sc.fail_format} fail format, ${sc.confirmed_malicious ?? 0} confirmed malicious by hand-review. Pattern matching, not a sandbox.`);

  const liftRows = (proof.lift?.rows || []).map((r) => [r.skill, `${r.without}%`, `${r.with}%`, `${r.with - r.without >= 0 ? '+' : ''}${r.with - r.without} pts`]);
  proofPage('lift', 'Do agent skills help? Lift evals with and without the skill', 'Same task, same model (Claude Haiku), with and without the skill installed: four skills, 2 runs per condition, fixed checks and no AI judge.', '2026-10-29', () => `
    <h1>Do skills actually help? We measured.</h1>
    <p class="sp-answer">Across four skills, the same task on the same model scored higher with the skill installed in three cases and equal in one (the base model already knew database migrations). This is a small sample: one task per skill, 2 runs per condition.</p>
    <h2>Results</h2>
    ${table([['Skill', 'Without skill', 'With skill', 'Lift'], ...liftRows])}
    <h2>Method</h2>
    <p>Claude Code with Claude Haiku, run 2026-10-29. Each task ran twice in an empty folder and twice with the skill installed in <code>.claude/skills/</code>. Each answer is graded by fixed checks in the skill's <code>evals/evals.json</code>; there is no AI judge. Lift is the with-skill score minus the without-skill score. Rerun: <code>npx skillhawk eval &lt;skill-dir&gt; --model haiku --runs 3</code>.</p>
    <p><b>Limit.</b> These runs used the author's normal Claude Code setup, so personal instructions and memory were loaded in both conditions. <code>skillhawk eval</code> now runs locked down, so reruns may differ slightly.</p>
    <p>Source: <code>reports/2026-10-lift-evals.md</code> in the <a href="https://github.com/agentwik-labs/skillhawk">repository</a>.</p>`,
  `Lift evals (2026-10-29, Claude Haiku, 2 runs per condition): ${liftRows.map((r) => `${r[0]} ${r[1]} -> ${r[2]} (${r[3]})`).join('; ')}. Small sample; fixed checks, no AI judge.`);

  const rp = proof.reviewer_precision;
  const rpRows = rp ? rp.skills.map((k, i) => [k, rp.before[i], rp.after[i]]) : [];
  proofPage('reviewer-accuracy', 'How accurate is the Skillhawk reviewer? A false-positive corpus', 'We graded six well-made skills (ibelick/ui-skills, MIT) before and after fixing the reviewer\'s false positives: grades moved from D, C, F to A and B.', today, () => `
    <h1>How accurate is the reviewer?</h1>
    <p class="sp-answer">A reviewer that cries wolf gets ignored. We used six well-made third-party skills (${esc(rp?.source || 'ibelick/ui-skills (MIT)')}) as a false-positive corpus: skills that should grade well. Before we fixed the reviewer's rules they graded ${esc(rp?.before.join(', '))}; after, ${esc(rp?.after.join(', '))}.</p>
    ${table([['Skill', 'Grade before fixes', 'Grade after fixes'], ...rpRows])}
    <h2>Method and limits</h2>
    <p>Grades come from <code>skillhawk review</code> (A to F with line-level findings), run on the same six skills before and after fixing the reviewer's false positives. This tests false positives only. It does not measure how many real problems the reviewer misses, and six skills from one author is a small corpus. The reviewer uses deterministic heuristics, no model calls.</p>`,
  `Reviewer accuracy: false-positive corpus of ${rp?.skills.length} skills. ${rpRows.map((r) => `${r[0]} ${r[1]} -> ${r[2]}`).join('; ')}. Tests false positives only; small corpus.`);

  const g = lib?.grades || {};
  proofPage('library', `Library grades: ${lib?.total || libSkills.length} public skills reviewed and security-checked`, `Grade distribution and security status for ${lib?.total || libSkills.length} public agent skills, judged ${libDate} with skillhawk review and skillhawk secure.`, libDate, (b) => `
    <h1>Library grades</h1>
    <p class="sp-answer">${lib?.total || libSkills.length} public skills judged on ${esc(libDate)}: ${['A', 'B', 'C', 'D', 'F'].map((k) => `${g[k] ?? 0} grade ${k}`).join(', ')}. ${lib?.secure ? `Security: ${lib.secure.clean} clean, ${lib.secure.low} low, ${lib.secure.medium} medium, ${lib.secure.high} high.` : ''}</p>
    <h2>Grades</h2>
    ${table([['Grade', 'Skills'], ...['A', 'B', 'C', 'D', 'F'].map((k) => [k, String(g[k] ?? 0)])])}
    <h2>Security status</h2>
    ${lib?.secure ? table([['Status', 'Skills'], ['Clean', String(lib.secure.clean)], ['Low severity', String(lib.secure.low)], ['Medium severity', String(lib.secure.medium)], ['High severity', String(lib.secure.high)]]) : ''}
    <h2>Method</h2>
    <p>${esc(lib?.method || 'Grade from skillhawk review (A to F, line-level findings). Security from skillhawk secure.')} Sources are public repositories under their own licences; we link each one on its skill page. Grades are automated checks of instruction quality (contradictions, vague wording, size, broken links), not a judgement of the author or a guarantee of safety.</p>
    <p>By scope: ${Object.entries(lib?.scopes || {}).map(([k, v]) => `${v} ${esc(k)}`).join(', ')}. <a href="${b}skills/">Browse all skills</a>.</p>`,
  `Library grades (${libDate}): ${lib?.total} skills; ${['A', 'B', 'C', 'D', 'F'].map((k) => `${k}=${g[k] ?? 0}`).join(' ')}; security clean=${lib?.secure?.clean} low=${lib?.secure?.low} medium=${lib?.secure?.medium} high=${lib?.secure?.high}.`);

  // Fixes sent to other projects. Add a row only after the pull request is open; the link shows whether it was merged.
  const FIXES = [
    { repo: 'oven-sh/bun', url: 'https://github.com/oven-sh/bun/pull/51552', sent: '2026-12-21', check: 'skillhawk rules', what: 'CLAUDE.md named src/shell/ and src/bake/; both had moved to src/runtime/.' },
    { repo: 'tirth8205/code-review-graph', url: 'https://github.com/tirth8205/code-review-graph/pull/1323', sent: '2026-12-21', check: 'skillhawk rules', what: 'CLAUDE.md pointed at docs/LLM-OPTIMIZED-REFERENCE.md; the file is in code_review_graph/docs/.' },
    { repo: 'pmndrs/react-spring', url: 'https://github.com/pmndrs/react-spring/pull/2713', sent: '2026-12-21', check: 'skillhawk rules', what: 'CLAUDE.md named tests/e2e/parallax.spec.ts; the file is parallax.spec.tsx.' },
    { repo: 'iii-hq/iii', url: 'https://github.com/iii-hq/iii/pull/2847', sent: '2026-12-21', check: 'skillhawk rules', what: 'AGENTS.md said the blog lives in website/src/content/blog/; it is in website/content/blog/.' },
    { repo: 'mvanhorn/last30days-skill', url: 'https://github.com/mvanhorn/last30days-skill/pull/2010', sent: '2026-12-21', check: 'skillhawk rules', what: 'AGENTS.md gave scripts/last30days.py in two places; from the repo root it is skills/last30days/scripts/last30days.py.' },
    { repo: 'remoteintech/remote-jobs', url: 'https://github.com/remoteintech/remote-jobs/pull/2352', sent: '2026-12-21', check: 'skillhawk rules', what: 'CLAUDE.md listed src/_data/companyTags.js, which does not exist; the tags are built in src/_config/collections.js.' },
    { repo: 'Automattic/harper', url: 'https://github.com/Automattic/harper/pull/5315', sent: '2026-12-21', check: 'skillhawk rules', what: 'AGENTS.md named harper-desktop/src-tauri/src/lib.rs twice; the code is in main.rs and commands.rs.' },
    { repo: 'monoscope-tech/monoscope', url: 'https://github.com/monoscope-tech/monoscope/pull/1439', sent: '2026-12-21', check: 'skillhawk rules', what: 'AGENTS.md listed src/Data/Effectful/Wreq.hs; the file is in shared/src/Data/Effectful/.' },
    { repo: 'nowsecure/r2frida', url: 'https://github.com/nowsecure/r2frida/pull/959', sent: '2026-12-21', check: 'skillhawk rules', what: 'AGENTS.md listed src/agent/lib/trace.ts; the file is in src/agent/lib/debug/.' },
    { repo: 'symfony/webpack-encore', url: 'https://github.com/symfony/webpack-encore/pull/1587', sent: '2026-12-21', check: 'skillhawk rules', what: 'AGENTS.md used lib/loaders/sass.js as its example; the source file is sass.ts.' },
  ];
  proofPage('fixes', 'Fixes we sent to open-source projects, found with Skillhawk', `Problems Skillhawk found in public repositories that we reported as a pull request: ${FIXES.length} so far, each linked.`, FIXES[0].sent, () => `
    <h1>Fixes we sent to open-source projects</h1>
    <p class="sp-answer">We run Skillhawk on public repositories that commit their agent setup. When it finds something real and small, we send the fix. ${FIXES.length} sent so far, so this is a small sample. Each link shows whether the project took it.</p>
    ${table([['Project', 'Sent', 'Found by', 'What was wrong', 'Pull request'], ...FIXES.map((f) => [f.repo, f.sent, { html: `<code>${esc(f.check)}</code>` }, f.what, { html: `<a href="${esc(f.url)}">${esc(f.url.replace('https://github.com/', ''))}</a>` }])])}
    <h2>Method and limits</h2>
    <p>We check each finding by hand before sending anything, read the project's contribution rules first, and send at most two a week. Security findings are never listed here: those go to the maintainers in private. A sent fix is not an accepted fix; follow the link for its status. One more fix was closed by a project that does not take changes to this file from outside, so it is not listed.</p>
    <p>Run the same check on your repository: <code>npx skillhawk rules</code>.</p>`,
  `Fixes sent to open-source projects: ${FIXES.map((f) => `${f.repo} (${f.sent}, ${f.check}): ${f.what} ${f.url}`).join('; ')}. A sent fix is not an accepted fix.`);

  page({ p: '/proof/', title: 'Skillhawk proof: measured results, with method', description: 'Skill scan of 511 skills, lift evals, reviewer accuracy and library grades. Dated, with method and limits.', ld: [crumbs([['Skillhawk', '/'], ['Proof', '/proof/']])],
    body: (b) => `${trail(b, [['Skillhawk', ''], ['Proof']])}
    <h1>Measured, not claimed</h1>
    <p class="sp-answer">The scan, lift, reviewer and library numbers come from runs you can repeat from the repository. The token week on the landing page is one developer's own logs. Small samples are labelled as small.</p>
    <ul class="sp-grid">${[...proofPages].sort((a, c) => (c.slug === 'fixes') - (a.slug === 'fixes')).map((x) => `<li><a href="${b}proof/${x.slug}/">${esc(x.title)}</a><p>${esc(x.description)}</p></li>`).join('')}</ul>` });

  // ---- learn --------------------------------------------------------------------------------------------------
  const learnText = (l) => [`${l.title}`, l.answer, ...l.sections.flatMap((s) => [s.h, ...(s.paras || []), ...(s.list || []).map((x) => `- ${x}`)]), 'Worked example', l.example.intro, l.example.code, 'The Skillhawk command', l.command.intro, l.command.code, l.command.note, 'Sources', ...l.sources.map((x) => `- ${x.label}: ${x.url}`)].map(plain).join('\n');
  for (const l of LEARN) {
    const p = `/learn/${l.slug}/`;
    const ld = [crumbs([['Skillhawk', '/'], ['Learn', '/learn/'], [l.title, p]]), { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: l.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: plain(f.a) } })) }];
    if (l.howto) ld.push({ '@context': 'https://schema.org', '@type': 'HowTo', name: l.howto.name, step: l.howto.steps.map(([name, text], i) => ({ '@type': 'HowToStep', position: i + 1, name, text })) });
    page({ p, title: `${l.title} | Skillhawk`, description: l.desc, ld, body: (b) => `${trail(b, [['Skillhawk', ''], ['Learn', 'learn/'], [l.title]])}
    <h1>${esc(l.title)}</h1>
    <p class="sp-answer">${inline(l.answer)}</p>
    ${l.sections.map((s) => `<h2>${esc(s.h)}</h2>${(s.paras || []).map((x) => `<p>${inline(x)}</p>`).join('')}${s.list ? `<ul>${s.list.map((x) => `<li>${inline(x)}</li>`).join('')}</ul>` : ''}`).join('\n')}
    <h2>A worked example</h2>
    <p>${inline(l.example.intro)}</p>
    ${code(l.example.code)}
    <h2>The Skillhawk command that helps</h2>
    <p>${inline(l.command.intro)}</p>
    ${code(l.command.code)}
    <p>${inline(l.command.note)}</p>
    ${l.proofLink ? `<p>Data behind this: <a href="${b}proof/scan/">the 511-skill scan</a>.</p>` : ''}
    <h2>Questions</h2>
    ${l.faq.map((f) => `<h3>${esc(f.q)}</h3><p>${inline(f.a)}</p>`).join('')}
    <h2>Sources</h2>
    <ul>${l.sources.map((x) => `<li><a href="${esc(x.url)}" rel="noopener">${esc(x.label)}</a>${x.quote ? `<br><span class="sp-quote">"${esc(x.quote)}"</span>` : ''}</li>`).join('')}</ul>
    <p class="sp-meta">Skillhawk is a tool in this space, so weigh our framing accordingly. Last updated ${today}.</p>
    <h2>Related</h2>
    <ul>${l.related.map((r) => { const x = LEARN.find((y) => y.slug === r); return `<li><a href="${b}learn/${r}/">${esc(x.title)}</a></li>`; }).join('')}</ul>
    <p><a class="sp-cta" href="${b}tools/review/">Try skillhawk review</a></p>` });
    texts[p] = learnText(l);
  }
  page({ p: '/learn/', title: 'Learn: agent skills, AGENTS.md and CLAUDE.md | Skillhawk', description: 'Short, sourced answers to common problems with agent skills and instruction files.', ld: [crumbs([['Skillhawk', '/'], ['Learn', '/learn/']])],
    body: (b) => `${trail(b, [['Skillhawk', ''], ['Learn']])}
    <h1>Learn</h1>
    <p class="sp-answer">Direct answers to common problems with agent skills and instruction files, each with a worked example and sources.</p>
    <ul class="sp-grid">${LEARN.map((l) => `<li><a href="${b}learn/${l.slug}/">${esc(l.title)}</a><p>${esc(l.desc)}</p></li>`).join('')}</ul>` });

  // ---- landing (index.html) -----------------------------------------------------------------------------------
  const indexFile = path.join(out, 'index.html');
  // The home hero (h1, the command and the receipt) is the same markup app.js renders; its ticks work without JS.
  // The same page visitors get once app.js runs, then the links a crawler needs to reach the rest of the site.
  const landing = `<div class="hr-home">${journey.HOME_HERO}
${journey.HOME_SECTIONS}</div><div class="sp-landing">
    <p class="sp-answer">${esc(SITE_DESC)} Nothing leaves your machine. Autopilot runs the free checks for you in the background and has a 30-day guarantee: it catches a billing problem, cuts a repeated correction or ships a skill with measured lift, or your money back.</p>
    <section><h2>Every command</h2><p>${tools.length} tools, each with real output: <a href="tools/">all commands</a>. <a href="install/">Install</a> · <a href="pricing/">Pricing</a> · <a href="teams/">Teams</a>.</p></section>
    <section><h2>Measured, not claimed</h2><p>The scan, lift, reviewer and trace numbers come from runs you can repeat from the repository.</p><ul>${proofPages.map((x) => `<li><a href="proof/${x.slug}/">${esc(x.title)}</a></li>`).join('')}</ul></section>
    <section><h2>Skill library</h2><p>${libSkills.length} public skills graded A to F and security-checked: ${['A', 'B', 'C', 'D', 'F'].map((k) => `${g[k] ?? 0} grade ${k}`).join(', ')}. <a href="skills/">Browse the library</a>.</p></section>
    <section><h2>Answers</h2><ul>${LEARN.map((l) => `<li><a href="learn/${l.slug}/">${esc(l.title)}</a></li>`).join('')}</ul></section>
  </div>`;
  if (fs.existsSync(indexFile)) {
    const ldApp = { '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'Skillhawk', applicationCategory: 'DeveloperApplication', operatingSystem: 'macOS, Linux, Windows (Node.js 20+)', description: SITE_DESC, url: `${siteUrl}/`, license: 'https://opensource.org/license/mit', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, codeRepository: 'https://github.com/agentwik-labs/skillhawk' };
    let html = fs.readFileSync(indexFile, 'utf8');
    html = html.replace(/(<link rel="canonical" href=")[^"]*(">)/, `$1${siteUrl}/$2`).replace(/(<meta property="og:url" content=")[^"]*(">)/, `$1${siteUrl}/$2`).replace(/https:\/\/skillhawk\.ai\/media\/og\.png/g, `${siteUrl}/media/og.png`)
      .replace('</head>', `  <link rel="stylesheet" href="static.css">\n  ${jsonLd(ldApp)}\n  ${beaconTag(siteUrl)}\n</head>`)
      .replace(/<main id="app" tabindex="-1"><\/main>/, `<main id="app" tabindex="-1">\n${landing}\n  </main>`);
    fs.writeFileSync(indexFile, html);
  }
  urls.unshift({ loc: `${siteUrl}/`, lastmod: today });
  texts['/'] = `${SITE_DESC}\n${journey.JOURNEY.concat(journey.PROTECT).map((s) => `${s.step}: ${s.h} ${s.promise}`).join('\n')}`;

  // ---- sitemap, robots, llms ----------------------------------------------------------------------------------
  write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${esc(u.loc)}</loc><lastmod>${u.lastmod}</lastmod></url>`).join('\n')}\n</urlset>\n`);
  write('robots.txt', `# Everyone, including AI search and answer crawlers, may read the whole site.\n${BOTS.map((b) => `User-agent: ${b}\n${CONTENT_SIGNAL}\nAllow: /\n`).join('\n')}\nSitemap: ${siteUrl}/sitemap.xml\n`);
  const skillEntries = AGENT_SKILLS.map((k) => {
    const md = fs.readFileSync(path.join(k.dir, 'SKILL.md'));
    const description = /^description:\s*(.+)$/m.exec(md.toString('utf8'))?.[1].trim() ?? '';
    write(`.well-known/agent-skills/${k.name}/SKILL.md`, md);
    return { name: k.name, type: 'skill-md', description, url: `/.well-known/agent-skills/${k.name}/SKILL.md`, digest: `sha256:${crypto.createHash('sha256').update(md).digest('hex')}` };
  });
  write('.well-known/agent-skills/index.json', `${JSON.stringify({ $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json', skills: skillEntries }, null, 2)}\n`);
  const L = (t, p, d) => `- [${t}](${siteUrl}${p}): ${d}`;
  write('llms.txt', `# Skillhawk

> ${SITE_DESC} Open source (MIT) command-line tools: show agents that run without you and the account each scheduled one bills, grade skills A to F, security-check them and the config around them, measure whether they help, compile them for Claude Code, Codex, Cursor, Copilot and Gemini.

## Key pages
${L('Home', '/', 'What Skillhawk does, step by step')}
${L('Install', '/install/', 'The CLI, the MCP server for Claude Code, Codex, Cursor, VS Code, Gemini CLI and Claude Desktop, and where Skillhawk is listed')}
${L('Tools', '/tools/', 'Every command, with real example output')}
${L('Skill library', '/skills/', `${libSkills.length} public skills with grade, findings and security status`)}
${L('Team checkup', '/audit/', 'Agent cost, exposed keys, risky permissions and weakened tests across a team')}
${L('Proof', '/proof/', 'Scan of 511 skills, lift evals, reviewer accuracy, library grades, with method')}
${L('Learn', '/learn/', 'Sourced answers about skills and instruction files')}

## Answers
${LEARN.map((l) => L(l.title, `/learn/${l.slug}/`, l.desc)).join('\n')}

## Commands
- npx skillhawk brief
- npx skillhawk checkup
- npx skillhawk agents
- npx skillhawk setup
- npx skillhawk health
- npx skillhawk brain init
- npx skillhawk brain search "<question>"
- npx skillhawk factory
- npx skillhawk review <dir>
- npx skillhawk secure <dir>
- npx skillhawk scan <dir>
- npx skillhawk compile <skill-dir> --to all
- npx skillhawk tokens --days 7 [--logs <dir>]
- npx skillhawk eval <skill-dir>
- npx skillhawk optimize <skill-dir>
- npx skillhawk install <skill> --agent claude

## MCP server
- Any MCP client: npx -y skillhawk mcp (tools: check_agents, review_skill, secure_scan, compile_skill, map_query, skill_section; prompts: billing, review-skills, secure)
- Claude Code: npx skillhawk connect claude --write

## Listings
- [npm](${LISTINGS.npm})
- [Official MCP Registry](${LISTINGS.registry})
- [Glama](${LISTINGS.glama})

## Source
- [GitHub](https://github.com/agentwik-labs/skillhawk)
- Contact: help@skillhawk.ai
- Full text of tools and answers: ${siteUrl}/llms-full.txt
- Agent skill: ${siteUrl}/.well-known/agent-skills/skillhawk/SKILL.md
`);
  write('llms-full.txt', `# Skillhawk (full text)\n\n> ${SITE_DESC}\n\nSite: ${siteUrl}/\n\n# Tools\n\n${tools.map((t) => `## ${t.name}\nURL: ${siteUrl}/tools/${t.slug}/\n${toolText(t)}`).join('\n')}\n# Data pages\n\n${proofPages.map((x) => `## ${x.title}\nURL: ${siteUrl}${x.p}\n${texts[x.p]}\n`).join('\n')}\n# Answers\n\n${LEARN.map((l) => `## ${l.title}\nURL: ${siteUrl}/learn/${l.slug}/\n${texts[`/learn/${l.slug}/`]}\n`).join('\n')}`);

  return { siteUrl, pages: urls.length, skills: libSkills.length, tools: tools.length, learn: LEARN.length };
}
