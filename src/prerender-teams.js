// The Teams page and the Teams bill, in the home page's language (home.css + pricing.css, scoped .hr-home).
// The bill grows with the team: developers x price, a month and a year, the pilot credit and what is left after it.
// Every cost figure on the page links to its source. Works without JS: the 10-developer bill is printed.
import { PREORDERS, teamsPilotUsd } from './plans.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const T = PREORDERS.teams;
const usd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const MAX_SEATS = 500;
// A pilot starts with a message through the contact form, with the topic already chosen.
const pilotLink = (b) => `${b}contact/?topic=pilot`;
const WAIT_MAIL = 'mailto:hello@skillhawk.ai?subject=Skillhawk%20Teams%20waitlist&body=Team%20size%3A%20%0AAgents%20we%20use%3A%20';

export const TEAM_SOURCES = {
  stolenKey: { url: 'https://www.theregister.com/2026/03/03/gemini_api_key_82314_dollar_charge/', label: 'The Register' },
  scheduled: { url: 'https://github.com/anthropics/claude-code/issues/37686', label: 'GitHub #37686' },
  turnover: { url: 'https://www.gallup.com/workplace/247391/fixable-problem-costs-businesses-trillion.aspx', label: 'Gallup' },
  deletedDb: { url: 'https://www.tomshardware.com/tech-industry/artificial-intelligence/claude-powered-ai-coding-agent-deletes-entire-company-database-in-9-seconds-backups-zapped-after-cursor-tool-powered-by-anthropics-claude-goes-rogue', label: "Tom's Hardware" },
};

/** The bill for a team: what the calculator prints for `seats` developers on monthly or yearly billing. */
export function teamsBill(seats, yearly = false) {
  const n = Math.min(MAX_SEATS, Math.max(T.minSeats, Math.round(Number(seats) || T.minSeats)));
  const per = yearly ? T.annualPerSeatUsd : T.perSeatUsd;
  const month = n * per;
  const year = month * 12;
  const pilot = teamsPilotUsd(n);
  return { seats: n, per, month, year, pilot, afterPilot: year - pilot, yearlySaves: n * (T.perSeatUsd - T.annualPerSeatUsd) * 12 };
}

export function teamsCalc(id = 'tc', seats = 10, buy = null) {
  const b = teamsBill(seats);
  return `<form class="receipt tc" data-ui data-tc id="${id}" aria-labelledby="${id}-t">
        <div class="rc-head">
          <p class="rc-title" id="${id}-t">Your Teams bill</p>
          <p class="rc-sub">$${T.perSeatUsd} a developer a month · ${T.minSeats} developers minimum</p>
        </div>
        <p class="rc-ask"><label for="${id}-n">Developers using coding agents</label></p>
        <div class="tc-seats">
          <button type="button" data-step="-1" aria-label="One developer fewer">&minus;</button>
          <input id="${id}-n" name="seats" type="number" min="${T.minSeats}" max="${MAX_SEATS}" step="1" value="${b.seats}" inputmode="numeric">
          <button type="button" data-step="1" aria-label="One developer more">+</button>
        </div>
        <p class="tc-chips">${[5, 10, 25, 50, 100].map((n) => `<button type="button" data-set="${n}">${n}</button>`).join('')}</p>
        <ul class="rc-lines">
          <li class="rc-line"><input type="radio" name="billing" id="${id}-m" value="monthly" checked><label for="${id}-m"><span class="rc-box"></span><span>Monthly</span><span class="rc-amt">$${T.perSeatUsd} each</span></label></li>
          <li class="rc-line"><input type="radio" name="billing" id="${id}-y" value="yearly"><label for="${id}-y"><span class="rc-box"></span><span>Yearly <span class="pp-note">billed once a year</span></span><span class="rc-amt">$${T.annualPerSeatUsd} each</span></label></li>
        </ul>
        <div class="rc-total">
          <p class="rc-row"><span data-o="line">${b.seats} developers &times; $${b.per}</span><span data-o="month">${usd(b.month)} a month</span></p>
          <p class="rc-row big"><span>A year</span><span data-o="year">${usd(b.year)}</span></p>
          <p class="rc-row" data-o="saves-row"><span>Pay yearly and save</span><span data-o="saves">${usd(b.yearlySaves)}</span></p>
          <p class="rc-row tc-pilot"><span>${T.pilotDays}-day pilot, credited to that year</span><span data-o="pilot">${usd(b.pilot)}</span></p>
          <p class="rc-row" data-o="after-row"><span>Rest of the first year</span><span data-o="after">${usd(b.afterPilot)}</span></p>
        </div>
        <p class="rc-foot">Compare: replacing one employee costs half to two times their salary (<a class="rc-src" href="${TEAM_SOURCES.turnover.url}">${TEAM_SOURCES.turnover.label}</a>).</p>${buy ? `
        <p class="pp-act"><a class="hm-btn" data-buy data-monthly="${esc(buy.monthly)}" data-yearly="${esc(buy.yearly || buy.monthly)}" href="${esc(buy.monthly)}">Get Teams</a></p>
        <p class="rc-foot">You set the number of developers on the Stripe page. Cancel any time.</p>` : ''}
      </form>`;
}

// The same arithmetic as teamsBill, in the browser. Kept small and dependency-free.
export const TEAMS_CALC_SCRIPT = `<script>
(() => {
  const T = ${JSON.stringify({ per: T.perSeatUsd, year: T.annualPerSeatUsd, min: T.minSeats, max: MAX_SEATS, })};
  const usd = (n) => '$' + Math.round(n).toLocaleString('en-US');
  document.querySelectorAll('[data-tc]').forEach((f) => {
    const n = f.querySelector('input[name=seats]'); const o = (k) => f.querySelector('[data-o="' + k + '"]');
    const set = () => {
      const seats = Math.min(T.max, Math.max(T.min, Math.round(Number(n.value) || T.min)));
      const yearly = f.querySelector('input[name=billing]:checked')?.value === 'yearly';
      const per = yearly ? T.year : T.per; const month = seats * per; const year = month * 12;
      const buy = f.querySelector('[data-buy]'); if (buy) buy.href = yearly ? buy.dataset.yearly : buy.dataset.monthly;
      o('line').textContent = seats + ' developers \\u00d7 $' + per;
      o('month').textContent = usd(month) + ' a month';
      o('year').textContent = usd(year);
      o('saves-row').hidden = yearly; o('saves').textContent = usd(seats * (T.per - T.year) * 12);
      const pilot = seats * T.per; o('pilot').textContent = usd(pilot);
      o('after').textContent = usd(year - pilot);
      f.querySelectorAll('[data-set]').forEach((c) => c.setAttribute('aria-pressed', String(Number(c.dataset.set) === seats)));
    };
    f.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.step) n.value = Math.min(T.max, Math.max(T.min, (Math.round(Number(n.value)) || T.min) + Number(b.dataset.step)));
      if (b.dataset.set) n.value = b.dataset.set;
      set();
    });
    f.addEventListener('input', set); f.addEventListener('change', () => { n.value = Math.min(T.max, Math.max(T.min, Math.round(Number(n.value)) || T.min)); set(); });
    f.addEventListener('submit', (e) => e.preventDefault());
    set();
  });
})();
</script>`;

function nav(b, current) {
  const li = (href, label, key, wide) => `<li${wide ? ' class="wide"' : ''}><a href="${href}"${current === key ? ' aria-current="page"' : ''}>${label}</a></li>`;
  return `<header class="nav">
  <a class="hm-mark" href="${b}" aria-label="skillhawk home">skillhawk</a>
  <nav class="nav-r" aria-label="Main"><ul>
    ${li(`${b}#/?s=checks`, 'Checks', 'checks', true)}
    ${li(`${b}teams/`, 'Teams', 'teams')}
    ${li(`${b}pricing/`, 'Pricing', 'pricing')}
    ${li(`${b}proof/`, 'Proof', 'proof', true)}
    ${li(`${b}skills/`, 'Library', 'library', true)}
    ${li(`${b}contact/`, 'Contact', 'contact', true)}
    <li><a class="hm-btn" href="https://github.com/agentwik-labs/skillhawk#readme">Install free</a></li>
  </ul></nav>
</header>`;
}
export { nav as siteNav };

export function siteFooter(b, blocks) {
  return `<footer class="hm-foot">
  <div class="wrap">
    <svg class="blocks" viewBox="0 0 896 300" role="img" aria-label="skillhawk">${blocks}</svg>
    <div class="foot-links">
      <div class="col"><b>Product</b><a href="${b}#/?s=checks">Checks</a><a href="${b}teams/">Teams</a><a href="${b}pricing/">Pricing</a><a href="${b}tools/">All commands</a><a href="${b}skills/">Library</a></div>
      <div class="col"><b>Proof</b><a href="${b}proof/fixes/">Fixes we sent</a><a href="${b}proof/">511 skills scanned</a><a href="https://github.com/anthropics/claude-code/issues/37686">The $1,800 case</a></div>
      <div class="col"><b>Code</b><a href="https://github.com/agentwik-labs/skillhawk#readme">GitHub (MIT)</a><a href="${b}install/">Install</a></div>
      <div class="contact"><b>Contact</b><a href="${b}contact/">Contact form</a><a href="mailto:hello@skillhawk.ai">hello@skillhawk.ai</a><a href="${b}terms/">Terms and refunds</a><a href="${b}privacy/">Privacy</a></div>
    </div>
  </div>
</footer>`;
}

/**
 * @param {{ b: string, blocks: string, arrow: string, built: string[], building: string[], groups: {name: string, tools: {name: string, cmd: string, what: string}[]}[] }} o
 */
export function teamsBody({ b, buy = null, blocks = '', arrow = '', built = [], building = [], groups = [] }) {
  const ten = teamsBill(10);
  const S = TEAM_SOURCES;
  const faq = [
    ['Does it read our developers\' agent sessions?', 'No. Team knowledge comes from git history you already have and from what a developer chooses to share, after they review it. Nothing is captured silently, and the manager view never reads a session. The separate radar check reads only the log folders you hand it.'],
    ['How does the pilot work?', `${T.pilotDays} days on your team with a full Teams license, at your team's own monthly price: ${usd(teamsPilotUsd(T.minSeats))} for ${T.minSeats} developers, ${usd(teamsPilotUsd(10))} for 10. Invoiced by email and credited to your first year if you stay, so the pilot never costs more than Teams itself.`],
    buy ? ['How do we get our key?', 'It is on the screen as soon as you pay. Copy it then; if you lose it, write to help@skillhawk.ai and we send it again. Run <code>skillhawk license activate &lt;key&gt;</code>, or set <code>SKILLHAWK_LICENSE</code> on a server. It renews itself while you stay subscribed: near its end date it sends the key, and nothing else, to our license server.']
      : ['Can we buy it today without a pilot?', 'Not yet. Self-serve checkout is a waitlist while we wire payment; joining is free and no payment is collected.'],
    ...(buy ? [['Can we add or remove developers later?', 'Yes. Write to <a class="link" href="mailto:help@skillhawk.ai">help@skillhawk.ai</a>. Your key picks up the new number the next time it renews.']] : []),
    ['Where do our skills live?', 'In a vault with roles and a hash-chained audit log. You can run it on your own server with <code>skillhawk serve</code>.'],
    ['What is not built yet?', 'Single sign-on, an admin web app, and policy for Cursor and Amp. Alerts when an installed MCP server or skill changes, and an exported audit trail of agent actions, are in progress.'],
    ['Does it make us compliant?', 'No. The governance export labels your evidence with the SOC 2, ISO 42001 and EU AI Act controls it supports, for your auditor. Skillhawk itself is not certified.'],
  ];
  return `<div class="hr-home pp tm" data-home>
${nav(b, 'teams')}

<main>
<section class="hm-hero" aria-labelledby="tm-h">
  <div class="hero-field" aria-hidden="true"></div>
  <div class="hm-grid wrap">
    <div class="hero-copy">
      <p class="tm-kicker" data-load style="--d:0ms">Skillhawk Teams</p>
      <h1 id="tm-h" class="lines"><span class="line"><span data-load style="--d:40ms">One policy.</span></span><span class="line"><span data-load style="--d:100ms">Every agent.</span></span><span class="line"><span data-load style="--d:160ms">Knowledge that stays.</span></span></h1>
      <p class="lead" data-load style="--d:300ms">One set of rules for Claude Code, Codex, Gemini CLI and GitHub Copilot on every developer's machine, and a check that each machine still follows it. When someone leaves, what only they knew stays, from git history and opt-in sharing, never from their agent sessions.</p>
      <p class="pp-act" data-load style="--d:380ms">${buy ? `<a class="hm-btn pp-buy" href="#tc-t">Price and buy Teams${arrow}</a>` : `<a class="hm-btn pp-buy" href="${pilotLink(b)}">Start a ${T.pilotDays}-day pilot${arrow}</a>`}</p>
      <p class="cmd-note" data-load style="--d:440ms">${buy ? `Or <a class="link" href="${pilotLink(b)}">start with a ${T.pilotDays}-day pilot</a>: one` : 'One'} month at your team's price, from ${usd(teamsPilotUsd(T.minSeats))} for ${T.minSeats} developers, invoiced by email and credited to your first year.${buy ? '' : ` Or <a class="link" href="${WAIT_MAIL}">join the free waitlist</a> for self-serve checkout.`}</p>
    </div>
    <div class="hero-receipt" data-load style="--d:200ms">
      ${teamsCalc('tc-t', 10, buy)}
    </div>
  </div>
</section>

<section class="sec wrap tm-cost" aria-labelledby="cost-h">
  <h2 id="cost-h" data-reveal>What it costs when nobody is watching.</h2>
  <div class="tiles tm-tiles">
    <div class="tile lead-tile" data-reveal style="--i:1"><p class="num">$1,800+</p><p>billed in two days when scheduled coding-agent jobs picked up an API key. <a class="link" href="${S.scheduled.url}">${S.scheduled.label}</a></p></div>
    <div class="tile" data-reveal style="--i:2"><p class="num">$82,314</p><p>what one stolen API key cost a three-person startup in 48 hours. <a class="link" href="${S.stolenKey.url}">${S.stolenKey.label}</a></p></div>
    <div class="tile" data-reveal style="--i:3"><p class="num">&frac12;&ndash;2&times;</p><p>a year's salary to replace one employee who leaves. <a class="link" href="${S.turnover.url}">${S.turnover.label}</a></p></div>
    <div class="tile dark" data-reveal style="--i:4"><p class="num">9 s</p><p>for an agent with a broad token to delete a production database and its backups. <a class="link" href="${S.deletedDb.url}">${S.deletedDb.label}</a></p></div>
  </div>
  <p class="tm-vs" data-reveal>Teams for 10 developers: <b>${usd(ten.month)} a month</b>.</p>
</section>

<section class="sec wrap hm-see" aria-labelledby="see-h">
  <div class="hm-grid">
    <div class="see-copy" data-reveal style="--i:0">
      <h2 id="see-h">Watch it run on a team.</h2>
      <p>54 seconds, no sound. One policy compiled to four coding agents, drift caught on a laptop, knowledge risk from git history, and an offboarding report that keeps the leaver's context.</p>
      <p class="see-note">Real skillhawk output, on a made-up company.</p>
    </div>
    <figure class="see-vid">
      <video controls muted playsinline preload="metadata" poster="${b}media/launch-teams-poster.jpg" aria-label="54-second Skillhawk Teams film, no sound">
        <source src="${b}media/launch-teams.mp4" type="video/mp4">
        <a href="${b}media/launch-teams.mp4">Download the Teams film (MP4)</a>
      </video>
    </figure>
  </div>
</section>

<section class="sec wrap tm-stack" aria-labelledby="stack-h">
  <div class="hm-grid">
    <div class="tm-stack-say">
      <h2 id="stack-h" data-reveal>Everything in Teams.</h2>
      <ul class="tm-built" data-reveal style="--i:1">${built.map((x) => `<li><b>Built</b> ${esc(x)}</li>`).join('')}${building.map((x) => `<li class="next"><b>Building</b> ${esc(x)}</li>`).join('')}</ul>
    </div>
    <div class="tm-groups">${groups.map((g, gi) => `
      <div class="tm-group" data-reveal style="--i:${gi % 3}"><h3>${esc(g.name)}</h3><ul>${g.tools.map((t) => `<li><b>${esc(t.name)}</b><span>${esc(t.what)}</span><code>${esc(t.cmd)}</code></li>`).join('')}</ul></div>`).join('')}
    </div>
  </div>
</section>

<section class="sec wrap pp-faq" aria-labelledby="faq-h">
  <div class="hm-grid">
    <div class="pp-faq-side"><h2 id="faq-h" data-reveal>Before you start.</h2></div>
    <dl>${faq.map(([q, a], i) => `<div data-reveal style="--i:${i % 3}"><dt>${esc(q)}</dt><dd>${a}</dd></div>`).join('')}</dl>
  </div>
</section>

<section class="band" aria-labelledby="band-h">
  <div class="wrap">
    <div class="band-top"><div class="say">
      <h2 id="band-h" class="h-sub">Start a ${T.pilotDays}-day pilot</h2>
      <p>One month at your team's price, from ${usd(teamsPilotUsd(T.minSeats))}, credited to your first year. Tell us your team size and what the pilot should prove.</p>
    </div></div>
    <a class="join" href="${pilotLink(b)}" aria-label="Start a ${T.pilotDays}-day pilot"><span>Start${arrow}</span></a>
  </div>
</section>
</main>

${siteFooter(b, blocks)}
</div>
${TEAMS_CALC_SCRIPT}
<script>
(() => {
  document.documentElement.classList.add('pp-js');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { document.querySelectorAll('[data-reveal],[data-load]').forEach((e) => e.classList.add('in')); return; }
  requestAnimationFrame(() => document.querySelectorAll('[data-load]').forEach((e) => e.classList.add('in')));
  const io = new IntersectionObserver((xs) => xs.forEach((x) => { if (x.isIntersecting) { x.target.classList.add('in'); io.unobserve(x.target); } }), { rootMargin: '0px 0px -8% 0px' });
  document.querySelectorAll('[data-reveal]').forEach((e) => io.observe(e));
})();
</script>`;
}
