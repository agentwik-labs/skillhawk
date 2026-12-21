import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamsBill, teamsBody, teamsCalc, TEAM_SOURCES } from '../src/prerender-teams.js';
import { PREORDERS, teamsPilotUsd } from '../src/plans.js';

const T = PREORDERS.teams;

test('the Teams bill grows with the team and uses the plans.js prices', () => {
  const ten = teamsBill(10);
  assert.equal(ten.month, 10 * T.perSeatUsd);
  assert.equal(ten.year, 10 * T.perSeatUsd * 12);
  assert.ok(teamsBill(11).month > ten.month, 'one more developer costs more');
  assert.equal(teamsBill(10, true).month, 10 * T.annualPerSeatUsd);
  assert.equal(ten.yearlySaves, 10 * (T.perSeatUsd - T.annualPerSeatUsd) * 12);
  assert.equal(teamsBill(1).seats, T.minSeats, 'never below the minimum');
  assert.equal(ten.pilot, 10 * T.perSeatUsd, 'the pilot is one month of the team at the monthly price');
  assert.equal(ten.afterPilot, ten.year - ten.pilot);
});

test('the pilot never costs more than a year of Teams, at any team size or billing', () => {
  for (const n of [1, T.minSeats, 7, 9, 10, 50, 500]) for (const yearly of [false, true]) {
    const b = teamsBill(n, yearly);
    assert.ok(b.pilot <= b.year, `${n} developers, ${yearly ? 'yearly' : 'monthly'}`);
    assert.ok(b.afterPilot >= 0);
  }
  assert.equal(teamsPilotUsd(1), T.minSeats * T.perSeatUsd, 'the minimum seats apply to the pilot');
  assert.match(teamsCalc('x', 10), /data-o="pilot">\$300</);
});

test('Teams page: calculator, honest status, every cost figure sourced, Teams in the menu', () => {
  const html = teamsBody({ b: '../', built: ['one policy'], building: ['alerts'], groups: [{ name: 'Keep', tools: [{ name: 'Audit log', cmd: 'skillhawk audit verify', what: 'hash-chained' }] }] });
  assert.match(html, /data-tc/);
  assert.match(html, /href="\.\.\/teams\/" aria-current="page">Teams/);
  assert.match(html, new RegExp(`from \\$${T.minSeats * T.perSeatUsd} for ${T.minSeats} developers`));
  assert.doesNotMatch(html, /2,500/);
  assert.match(html, /Self-serve checkout is a waitlist/);
  assert.match(html, /Built<\/b> one policy/);
  assert.match(html, /Building<\/b> alerts/);
  for (const s of Object.values(TEAM_SOURCES)) assert.ok(html.includes(s.url), `${s.label} is linked`);
  assert.doesNotMatch(html, /\$\d[\d,]*\s*value/i, 'no invented "value" prices');
});

test('Teams page sells when it has Stripe links: the button follows the billing choice, and no waitlist is left', () => {
  const html = teamsBody({ b: '../', buy: { monthly: 'https://buy.stripe.com/m', yearly: 'https://buy.stripe.com/y' }, built: ['x'], building: [], groups: [] });
  assert.match(html, /data-buy data-monthly="https:\/\/buy\.stripe\.com\/m" data-yearly="https:\/\/buy\.stripe\.com\/y"/);
  assert.doesNotMatch(html, /waitlist/i);
  assert.match(html, /start with a 30-day pilot/);
});
