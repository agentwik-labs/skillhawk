// The pricing page, in the home page's language (home.css, scoped .hr-home): the receipt is the bill for Autopilot
// itself. Picking a plan updates the total, the cost per check and where the buy button goes. Works without JS:
// the founding plan is selected and every plan has its own link below the receipt.
import { siteNav, siteFooter, teamsCalc, TEAMS_CALC_SCRIPT } from './prerender-teams.js';
import { PREORDERS } from './plans.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Every 10 minutes, all month: 6 an hour, 24 hours, 30 days.
export const CHECKS_A_MONTH = 6 * 24 * 30;

export function pricingBody({ b, links, blocks = '', arrow = '' }) {
  const plans = [
    { id: 'founding', name: 'Founding', note: 'first 100 buyers', amt: '$9 a month', monthly: 9, href: links.founding, label: 'Get Autopilot, $9 a month' },
    { id: 'monthly', name: 'Monthly', note: 'after the first 100', amt: '$19 a month', monthly: 19, href: links.monthly, label: 'Get Autopilot, $19 a month' },
    { id: 'yearly', name: 'Yearly', note: 'two months free', amt: '$190 a year', monthly: 190 / 12, href: links.yearly, label: 'Get Autopilot, $190 a year' },
  ].filter((p) => p.href);
  const per = (m) => `${((m * 100) / CHECKS_A_MONTH).toFixed(2)}¢`;
  const money = (m) => `$${m.toFixed(2)}`;
  const f = plans[0];
  const teams = links.teamsMonthly ? { monthly: links.teamsMonthly, yearly: links.teamsYearly } : null;
  const rows = [
    ['Every check, when you run it', 'Yes', 'Yes'],
    ['Runs by itself, every 10 minutes', 'No', 'Yes'],
    ['Alert when an agent starts billing an API key', 'Run <code>agents</code>', 'Desktop; Slack or phone if you connect them'],
    ['Cost of each headless job; stop a runaway one', 'No', 'Yes (stopping is opt-in)'],
    ['Morning brief: what it did, what needs you', 'Run <code>brief</code>', 'Every morning'],
    ['Unsaved agent work snapshotted', 'Run <code>snapshot</code>', 'Every night, once you allow it'],
    ['Sessions stuck on a question', 'Run <code>stuck</code>', 'Alert; on your phone with ntfy'],
    ['Weekly report', 'No', 'Yes'],
    ['Keeps itself up to date', 'Yes, with npx', 'Yes, a day after each release'],
    ['Your code and chats stay on your machine', 'Yes', 'Yes'],
  ];
  const faq = [
    ['Does my code or my chats leave my machine?', 'No. Every check runs locally. Autopilot sends one thing over the network: your license key, to renew it. It also asks npm whether a new version is out. If you connect Slack, ntfy, a sync repo or the CI fixer, those get what you point them at.'],
    ['How do I get my license key?', 'It is on the screen as soon as you pay, with the commands to set it up. Keep the page; its link works for 30 days.'],
    ['What do I have to run after setup?', 'Nothing. During setup, <code>skillhawk-watch setup</code> asks what it may do for you; until you choose, it only tells you and changes nothing. Add the repos you want graded daily with <code>skillhawk-watch repos add</code>. <code>skillhawk-watch install</code> puts it in your Mac\'s launchd or Linux\'s systemd. It runs every 10 minutes, survives restarts and updates itself.'],
    ['Which agents does it watch?', 'Cost and session checks read Claude Code. The process and billing checks also see Codex, Cursor, Gemini CLI, Aider and others, plus cron, launchd, systemd and GitHub Actions schedules.'],
    ['How do I cancel?', 'Any time, from the "change your card or cancel" link on your key page. Your key keeps working until the end of the period you paid for.'],
    ['Can I get my money back?', 'Yes. The 30-day guarantee: it catches a billing problem, cuts a repeated correction or ships a skill with measured lift, or your money back. Write to help@skillhawk.ai.'],
  ];
  return `<div class="hr-home pp" data-home>
${siteNav(b, 'pricing')}

<main>
<section class="hm-hero" aria-labelledby="pp-h">
  <div class="hero-field" aria-hidden="true"></div>
  <div class="hm-grid wrap">
    <div class="hero-copy">
      <h1 id="pp-h" class="lines"><span class="line"><span data-load style="--d:0ms">Free to run.</span></span><span class="line"><span data-load style="--d:90ms">$9 to forget.</span></span></h1>
      <p class="lead" data-load style="--d:300ms">The checks are free and open source. Autopilot runs them for you every 10 minutes, on your machine, and tells you before an agent bills a key you forgot.</p>
      <p class="pp-act" data-load style="--d:380ms"><a class="hm-btn pp-buy" id="pp-buy" href="${esc(f.href)}">${esc(f.label)}${arrow}</a></p>
      <p class="cmd-note" data-load style="--d:440ms">30-day guarantee: it catches a billing problem, cuts a repeated correction or ships a skill with measured lift, or your money back.</p>
      <p class="cmd-note" data-load style="--d:440ms">Or run every check yourself, free: <code>npx skillhawk brief</code></p>
    </div>
    <div class="hero-receipt">
      <form class="receipt" data-ui data-load style="--d:200ms" aria-labelledby="pp-rc" id="pp-rc-form">
        <div class="rc-head">
          <p class="rc-title" id="pp-rc">Your Autopilot bill</p>
          <p class="rc-sub">paid through Stripe · cancel any time</p>
        </div>
        <p class="rc-ask">Pick a plan. The bill updates.</p>
        <ul class="rc-lines">${plans.map((p, i) => `
          <li class="rc-line"><input type="radio" name="plan" id="pl-${p.id}" value="${p.id}" data-href="${esc(p.href)}" data-label="${esc(p.label)}" data-monthly="${p.monthly}"${i === 0 ? ' checked' : ''}>
            <label for="pl-${p.id}"><span class="rc-box"></span><span>${esc(p.name)} <span class="pp-note">${esc(p.note)}</span></span><span class="rc-amt">${esc(p.amt)}</span></label></li>`).join('')}
        </ul>
        <p class="rc-ask pp-inc">Included every month</p>
        <ul class="pp-items">
          <li><span>Checks, every 10 minutes</span><span>${CHECKS_A_MONTH.toLocaleString('en-US')}</span></li>
          <li><span>Morning briefs</span><span>30</span></li>
          <li><span>Nightly snapshots, if you allow them</span><span>30</span></li>
          <li><span>Weekly reports</span><span>4</span></li>
          <li><span>Updates</span><span>automatic</span></li>
        </ul>
        <div class="rc-total">
          <p class="rc-row"><span>Per check</span><span id="pp-per">${per(f.monthly)}</span></p>
          <p class="rc-row big"><span>Total a month</span><span id="pp-total">${money(f.monthly)}</span></p>
        </div>
        <p class="rc-foot">Founding price kept while you stay subscribed.</p>
        <p class="rc-foot">30-day guarantee: it catches a billing problem, cuts a repeated correction or ships a skill with measured lift, or your money back.</p>
      </form>
      <p class="pp-plain">${plans.map((p) => `<a href="${esc(p.href)}">${esc(p.name)}: ${esc(p.amt)}</a>`).join(' · ')}</p>
    </div>
  </div>
</section>

<section class="sec wrap pp-cmp" aria-labelledby="cmp-h">
  <div class="hm-grid pp-cmp-head">
    <div class="pp-cmp-say"><h2 id="cmp-h" data-reveal>What $9 adds to free.</h2>
    <p data-reveal style="--i:1">Free gives you every check, when you remember to run it. Autopilot remembers for you, and tells you like this:</p></div>
    <div class="pp-alerts" data-ui aria-label="Real Autopilot alerts on an example machine">
      <div class="pp-alert" data-reveal style="--i:2"><b>Your shell exports an API key</b><span>~/.zshrc: ANTHROPIC_API_KEY. Agents started from this shell bill it per token.</span></div>
      <div class="pp-alert" data-reveal style="--i:3"><b>Morning brief: 1 thing needs you</b><span>Billing an API key: your shell exports ANTHROPIC_API_KEY</span></div>
      <div class="pp-alert" data-reveal style="--i:4"><b>Your weekly Skillhawk report</b><span>$0.00 headless spend, 1 billing problem</span></div>
      <p class="pp-cap">Real output of <code>skillhawk-watch run</code> on an example machine.</p>
    </div>
  </div>
  <div class="pp-table" data-ui>
    <table>
      <thead><tr><th scope="col">Every month</th><th scope="col">Free<span>$0</span></th><th scope="col" class="on">Autopilot<span>from $9</span></th></tr></thead>
      <tbody>${rows.map(([what, free, auto], r) => `<tr data-reveal style="--i:${Math.min(r, 6)}"><th scope="row">${what}</th><td${free === 'No' ? ' class="no"' : ''}>${free}</td><td class="on">${auto}</td></tr>`).join('')}</tbody>
    </table>
  </div>
</section>

<section class="sec wrap tm-price" id="teams" aria-labelledby="tp-h">
  <div class="hm-grid">
    <div class="tm-price-say">
      <h2 id="tp-h" data-reveal>Teams: $${PREORDERS.teams.perSeatUsd} a developer.</h2>
      <p data-reveal style="--i:1">One policy for every coding agent, team knowledge that survives people leaving, and a check that each machine still follows the policy. $${PREORDERS.teams.annualPerSeatUsd} a developer billed yearly, ${PREORDERS.teams.minSeats} developers minimum. Add developers and the bill shows what your team pays.</p>
      <p data-reveal style="--i:2">Start with a ${PREORDERS.teams.pilotDays}-day pilot at your team's monthly price, from $${PREORDERS.teams.minSeats * PREORDERS.teams.perSeatUsd} for ${PREORDERS.teams.minSeats} developers, invoiced by email and credited to your first year.${teams ? '' : ' Self-serve checkout is a free waitlist.'}</p>
      <p class="tm-links" data-reveal style="--i:3"><a class="hm-btn" href="${b}teams/">See Teams</a><a class="link" href="${b}contact/?topic=pilot">Start a pilot</a></p>
    </div>
    <div class="tm-field">${teamsCalc('tc-p', 10, teams)}</div>
  </div>
</section>

<section class="sec pp-why" aria-labelledby="why-h">
  <div class="wrap">
    <h2 id="why-h" data-reveal>One missed key: $1,800.</h2>
    <div class="tiles pp-tiles">
      <div class="tile" data-reveal style="--i:1"><p class="num">$108</p><p>a year of Autopilot at the founding price.</p></div>
      <div class="tile lead-tile" data-reveal style="--i:2"><p class="num">${CHECKS_A_MONTH.toLocaleString('en-US')}</p><p>checks a month, so the key gets caught the day it lands, not when the bill does.</p></div>
      <div class="tile w2 dark" data-reveal style="--i:3"><p class="num">$1,800+</p><p>billed in two days to a Max subscriber whose scheduled jobs picked up an API key. <a class="link" href="https://github.com/anthropics/claude-code/issues/37686">Read the GitHub issue (#37686)</a>.</p></div>
      <pre class="pp-term" data-ui data-reveal style="--i:4" aria-label="Real skillhawk agents output on an example machine"><code><span class="pr">~/dev/shop $</span> npx skillhawk agents
<span class="dim">API keys your shell exports (1)</span>
<span class="hit"> ! ~/.zshrc: ANTHROPIC_API_KEY. Agents started from this shell, including claude -p in scripts,
   bill this key per token, even when you are signed in to a subscription.</span></code></pre>
    </div>
  </div>
</section>

<section class="sec wrap pp-faq" aria-labelledby="faq-h">
  <div class="hm-grid">
    <div class="pp-faq-side"><h2 id="faq-h" data-reveal>Before you buy.</h2>
      <figure class="pp-film" data-reveal style="--i:1"><video src="${b}media/autopilot-launch.mp4" poster="${b}media/autopilot-launch.jpg" muted loop playsinline autoplay preload="metadata" aria-label="25-second film: an old API key in .zshrc, found by skillhawk agents, then the Autopilot alerts"></video><figcaption>25 seconds: what it catches, recorded on an example machine.</figcaption></figure></div>
    <dl>${faq.map(([q, a], i) => `<div data-reveal style="--i:${i % 3}"><dt>${esc(q)}</dt><dd>${a}</dd></div>`).join('')}</dl>
  </div>
</section>

<section class="band" id="pilot" aria-labelledby="band-h">
  <div class="wrap">
    <div class="band-top"><div class="say">
      <h2 id="band-h" class="h-sub">Get Autopilot, $9 a month</h2>
      <p>For the first 100 buyers, kept while you stay subscribed. Your key appears as soon as you pay. 30-day guarantee: it catches a billing problem, cuts a repeated correction or ships a skill with measured lift, or your money back.</p>
    </div></div>
    <a class="join" id="pp-join" href="${esc(f.href)}" aria-label="${esc(f.label)}"><span>Get${arrow}</span></a>
  </div>
</section>
</main>

${siteFooter(b, blocks)}
</div>
<script>
(() => {
  const f = document.getElementById('pp-rc-form'); if (!f) return;
  const C = ${CHECKS_A_MONTH};
  const set = () => {
    const r = f.querySelector('input[name=plan]:checked'); if (!r) return;
    const m = Number(r.dataset.monthly);
    document.getElementById('pp-total').textContent = '$' + m.toFixed(2);
    document.getElementById('pp-per').textContent = (m * 100 / C).toFixed(2) + '¢';
    for (const id of ['pp-buy', 'pp-join']) { const a = document.getElementById(id); a.href = r.dataset.href; a.setAttribute('aria-label', r.dataset.label); }
    const t = document.getElementById('pp-buy'); t.firstChild.textContent = r.dataset.label;
    f.querySelector('.rc-foot').textContent = r.value === 'founding' ? 'Founding price kept while you stay subscribed.' : r.value === 'yearly' ? 'Billed once a year. Cancel any time.' : 'Billed monthly. Cancel any time.';
  };
  f.addEventListener('change', set);
  f.addEventListener('submit', (e) => e.preventDefault());
  document.documentElement.classList.add('pp-js');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { document.querySelectorAll('[data-reveal],[data-load]').forEach((e) => e.classList.add('in')); return; }
  requestAnimationFrame(() => document.querySelectorAll('[data-load]').forEach((e) => e.classList.add('in')));
  const io = new IntersectionObserver((xs) => xs.forEach((x) => { if (x.isIntersecting) { x.target.classList.add('in'); io.unobserve(x.target); } }), { rootMargin: '0px 0px -8% 0px' });
  document.querySelectorAll('[data-reveal]').forEach((e) => io.observe(e));
})();
</script>
${TEAMS_CALC_SCRIPT}`;
}
