// The contact page, in the home page's language (home.css + pricing.css, scoped .hr-home). The form posts to the
// license server's /contact route (web/config.js contactApi), which emails the support inbox with the sender as
// Reply-To. The site speaks as Skillhawk, the business: no person is named anywhere on it.
// Works without JS: the form posts normally and the server sends the browser back to #sent or #error.
import { siteNav, siteFooter } from './prerender-teams.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Same list, same order, as CONTACT_TOPICS in the license server (skillhawk-watch backend/src/handlers.mjs). */
export const CONTACT_TOPICS = [
  ['question', 'A question'],
  ['autopilot', 'Autopilot'],
  ['teams', 'Teams'],
  ['pilot', 'Start a Teams pilot'],
  ['billing', 'Billing or my license key'],
  ['other', 'Something else'],
];
export const CONTACT_LIMITS = { min: 10, max: 4000 };

export function contactBody({ b, api, blocks = '', arrow = '' }) {
  return `<div class="hr-home pp ct" data-home>
${siteNav(b, 'contact')}

<main>
<section class="hm-hero" aria-labelledby="ct-h">
  <div class="hero-field" aria-hidden="true"></div>
  <div class="hm-grid wrap">
    <div class="hero-copy">
      <p class="tm-kicker" data-load style="--d:0ms">Contact</p>
      <h1 id="ct-h" class="lines"><span class="line"><span data-load style="--d:40ms">Talk to</span></span><span class="line"><span data-load style="--d:110ms">Skillhawk.</span></span></h1>
      <p class="lead" data-load style="--d:300ms">A question, a Teams pilot, or trouble with your key: write it here. A person reads every message and answers by email.</p>
      <ul class="ct-tips" data-load style="--d:380ms">
        <li><b>Teams pilot</b> Tell us your team size and which coding agents you use.</li>
        <li><b>Lost key</b> Write from the email address you paid with.</li>
      </ul>
      <p class="cmd-note" data-load style="--d:440ms">Prefer email? <a class="link" href="mailto:help@skillhawk.ai">help@skillhawk.ai</a></p>
    </div>
    <div class="hero-receipt" data-load style="--d:200ms">
      <form class="receipt ct-form" data-ui id="ct-form" method="post" action="${esc(api)}" aria-labelledby="ct-t">
        <div class="rc-head">
          <p class="rc-title" id="ct-t">Your message</p>
          <p class="rc-sub">to Skillhawk · answered by email</p>
        </div>
        <p class="ct-ok" id="sent" role="status" tabindex="-1"><b>Sent.</b> Thank you. We will answer by email.</p>
        <p class="ct-err" id="error" role="alert">That did not go through. Check the email address and the message (${CONTACT_LIMITS.min} to ${CONTACT_LIMITS.max.toLocaleString('en-US')} characters), then try again, or write to help@skillhawk.ai.</p>
        <div class="ct-fields">
          <label for="ct-topic">What is it about?</label>
          <select id="ct-topic" name="topic">${CONTACT_TOPICS.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>
          <label for="ct-name">Your name <span>(optional)</span></label>
          <input id="ct-name" name="name" type="text" autocomplete="name" maxlength="80">
          <label for="ct-email">Your email</label>
          <input id="ct-email" name="email" type="email" required autocomplete="email" maxlength="254">
          <label for="ct-msg">Message</label>
          <textarea id="ct-msg" name="message" required minlength="${CONTACT_LIMITS.min}" maxlength="${CONTACT_LIMITS.max}" rows="6"></textarea>
          <p class="ct-trap" aria-hidden="true"><label for="ct-web">Leave this field empty</label><input id="ct-web" name="website" type="text" tabindex="-1" autocomplete="off"></p>
          <button class="hm-btn ct-send" type="submit">Send message${arrow}</button>
          <p class="ct-status" aria-live="polite"></p>
        </div>
        <p class="rc-foot">We use your details only to answer you. <a class="rc-src" href="${b}privacy/">Privacy</a></p>
      </form>
    </div>
  </div>
</section>
</main>

${siteFooter(b, blocks)}
</div>
<script>
(() => {
  document.documentElement.classList.add('pp-js');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const show = () => document.querySelectorAll('[data-load]').forEach((e) => e.classList.add('in'));
  if (still) show(); else requestAnimationFrame(show);
  // On narrow screens the red field starts just above the form, wherever the copy above it ends.
  const hero = document.querySelector('.hm-hero'); const field = hero && hero.querySelector('.hero-field'); const card = hero && hero.querySelector('.hero-receipt');
  const place = () => { if (field && card) field.style.setProperty('--field-top', Math.max(0, Math.round(card.offsetTop - 44)) + 'px'); };
  place(); addEventListener('resize', place); addEventListener('load', place); document.fonts?.ready.then(place);
  const f = document.getElementById('ct-form'); if (!f) return;
  const t0 = Date.now();
  const want = new URLSearchParams(location.search).get('topic');
  const sel = f.querySelector('select[name=topic]');
  if (want && [...sel.options].some((o) => o.value === want)) sel.value = want;
  const status = f.querySelector('.ct-status'); const btn = f.querySelector('.ct-send');
  const ERR = {
    email: 'Check the email address.',
    message: 'Write a little more: at least ${CONTACT_LIMITS.min} characters.',
    'too-long': 'That is too long. Keep it under ${CONTACT_LIMITS.max.toLocaleString('en-US')} characters.',
    rate: 'Too many messages from this network. Try again in an hour, or write to help@skillhawk.ai.',
    busy: 'We are getting a lot of messages right now. Please write to help@skillhawk.ai.',
  };
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!f.reportValidity()) return;
    btn.disabled = true; status.textContent = 'Sending…';
    try {
      const body = Object.fromEntries(new FormData(f)); body.elapsed = Date.now() - t0;
      const r = await fetch(f.action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) { f.classList.add('is-sent'); status.textContent = ''; f.querySelector('.ct-ok').focus(); return; }
      status.textContent = ERR[j.error] || 'That did not go through. Try again, or write to help@skillhawk.ai.';
    } catch { status.textContent = 'Could not reach us. Check your connection, or write to help@skillhawk.ai.'; }
    btn.disabled = false;
  });
})();
</script>`;
}
