import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamsBill, teamsBody, teamsCalc, TEAM_SOURCES } from '../src/prerender-teams.js';
import { PREORDERS } from '../src/plans.js';

const T = PREORDERS.teams;

test('the Teams bill grows with the team and uses the plans.js prices', () => {
  const ten = teamsBill(10);
  assert.equal(ten.month, 10 * T.perSeatUsd);
  assert.equal(ten.year, 10 * T.perSeatUsd * 12);
  assert.ok(teamsBill(11).month > ten.month, 'one more developer costs more');
  assert.equal(teamsBill(10, true).month, 10 * T.annualPerSeatUsd);
  assert.equal(ten.yearlySaves, 10 * (T.perSeatUsd - T.annualPerSeatUsd) * 12);
  assert.equal(teamsBill(1).seats, T.minSeats, 'never below the minimum');
  assert.equal(teamsBill(10).afterPilot, ten.year - T.pilotUsd);
});

test('a team whose year costs less than the pilot is told to skip the pilot', () => {
  const small = teamsBill(T.minSeats, true);
  assert.ok(small.year < T.pilotUsd);
  assert.equal(small.pilotCovers, true);
  assert.equal(small.afterPilot, 0, 'no negative balance after the credit');
  assert.match(teamsCalc('x', T.minSeats), /costs less than the pilot/);
});

test('Teams page: calculator, honest status, every cost figure sourced, Teams in the menu', () => {
  const html = teamsBody({ b: '../', built: ['one policy'], building: ['alerts'], groups: [{ name: 'Keep', tools: [{ name: 'Audit log', cmd: 'skillhawk audit verify', what: 'hash-chained' }] }] });
  assert.match(html, /data-tc/);
  assert.match(html, /href="\.\.\/teams\/" aria-current="page">Teams/);
  assert.match(html, new RegExp(`\\$${T.pilotUsd.toLocaleString('en-US')}`));
  assert.match(html, /Self-serve checkout is a waitlist/);
  assert.match(html, /Built<\/b> one policy/);
  assert.match(html, /Building<\/b> alerts/);
  for (const s of Object.values(TEAM_SOURCES)) assert.ok(html.includes(s.url), `${s.label} is linked`);
  assert.doesNotMatch(html, /\$\d[\d,]*\s*value/i, 'no invented "value" prices');
});
