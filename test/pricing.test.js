// The public pricing (web/app.js PRICING) must say what src/plans.js charges. Teams are by inquiry: no listed price.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadJourney } from '../src/prerender.js';
import { PLANS, PREORDERS } from '../src/plans.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { PRICING } = loadJourney(path.join(ROOT, 'web'), { preorder: {} }); // before the Teams Stripe links are set
const SALE = loadJourney(path.join(ROOT, 'web'), { preorder: { teamsMonthly: 'https://buy.stripe.com/x' } });

test('site shows Free, Autopilot and a Teams inquiry card, in that order', () => {
  assert.deepEqual(PRICING.plans.map((p) => p.id), ['free', 'watch', 'team']);
});

test('waitlist cards say so, Autopilot is on sale, and it matches src/plans.js PREORDERS', () => {
  const w = PRICING.plans.find((p) => p.id === 'watch');
  assert.equal(w.monthlyUsd, PREORDERS.watch.monthlyUsd);
  assert.equal(w.yearlyUsd, PREORDERS.watch.yearlyUsd);
  // The card leads with what a buyer pays today (the founding price) and states the regular price after it.
  assert.equal(w.price, `$${PREORDERS.watch.foundingUsd}`);
  assert.match(w.per, new RegExp(`\\$${PREORDERS.watch.monthlyUsd} a month or \\$${PREORDERS.watch.yearlyUsd} a year`));
  for (const p of PRICING.plans.filter((x) => x.preorder)) assert.match(p.blurb, /^Waitlist\./, `${p.id} says waitlist`);
  assert.match(PRICING.note, /Teams is not on sale yet/);
  assert.equal(w.onSale, true);
  assert.doesNotMatch(w.blurb + w.cta.label, /waitlist|not on sale/i, 'Autopilot can be bought, so it must not say waitlist');
  assert.equal(PRICING.audit, undefined, 'no paid audit offer until buyers ask for one');
});

test('listed prices match src/plans.js', () => {
  for (const p of PRICING.plans.filter((x) => !x.inquiry && !x.perSeatUsd && PLANS[x.id])) { // per-seat Teams is checked against PREORDERS.teams below
    const src = PLANS[p.id];
    assert.ok(src, `unknown plan ${p.id}`);
    assert.equal(p.name, src.name, p.id);
    assert.equal(p.monthlyUsd, src.monthlyUsd, `${p.id} monthlyUsd`);
    assert.equal(p.price, `$${src.monthlyUsd}`, `${p.id} displayed price`);
  }
});

test('Teams card matches src/plans.js PREORDERS.teams and says what is built and what is not', () => {
  const t = PRICING.plans.find((p) => p.id === 'team'), P = PREORDERS.teams;
  assert.equal(t.price, `$${P.perSeatUsd}`);
  assert.match(t.per, new RegExp(`\\$${P.annualPerSeatUsd} billed yearly`));
  assert.match(t.per, new RegExp(`${P.minSeats} seats minimum`));
  assert.match(PRICING.note, new RegExp(`${P.pilotDays}-day pilot at your team's monthly price \\(from \\$${P.minSeats * P.perSeatUsd} for ${P.minSeats} developers\\)`), 'the pilot is stated, at the plans.js price');
  assert.doesNotMatch(JSON.stringify(PRICING), /2,500/, 'the old flat pilot price is gone');
  assert.ok(t.items.every((i) => /^(Built|Building): /.test(i)), 'every Teams item says Built or Building');
  assert.match(t.cta.href, /^mailto:hello@skillhawk\.ai\?subject=Skillhawk%20Teams%20waitlist/);
});

test('heading states the Watch price', () => {
  assert.equal(PRICING.heading, `Free now. Autopilot $${PREORDERS.watch.foundingUsd}, Teams $${PREORDERS.teams.perSeatUsd}.`);
  const w = PRICING.plans.find((p) => p.id === 'watch');
  assert.match(w.per, new RegExp(`first ${PREORDERS.watch.foundingLimit}`), 'the founding limit is stated on the card');
});

test('web/app.js parses (the tests above only read its data block)', async () => {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, ['--check', path.join(ROOT, 'web', 'app.js')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('once the Teams Stripe link is set, nothing on the site calls Teams a waitlist', () => {
  const t = SALE.PRICING.plans.find((p) => p.id === 'team');
  assert.equal(t.onSale, true); assert.equal(t.cta.href, 'teams/');
  assert.doesNotMatch(JSON.stringify(SALE.PRICING) + JSON.stringify(SALE.PROTECT), /waitlist|not on sale/i);
});

test('Autopilot copy does not promise what is off until setup', () => {
  assert.doesNotMatch(JSON.stringify(PRICING), /snapshotted every night'|pushed to your phone|can be undone/);
});
