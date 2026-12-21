// Plans, seats and feature gates: the single source of truth for prices (docs/plans-and-seats.md).
// The website copy (web/app.js PRICING) is checked against this file by test/plans.test.js.

export const PLAN_ORDER = ['free', 'pro', 'team', 'enterprise'];

export const PLANS = {
  free: { id: 'free', name: 'Free', monthlyUsd: 0, includedSeats: 1, extraSeatUsd: null, maxSeats: 1 },
  pro: { id: 'pro', name: 'Pro', monthlyUsd: 20, includedSeats: 1, extraSeatUsd: null, maxSeats: 1 },
  // team: the hosted-vault plan the operator sets with `org plan`; not sold yet. The public Teams price is PREORDERS.teams.
  team: { id: 'team', name: 'Team', monthlyUsd: 150, includedSeats: 5, extraSeatUsd: 30, maxSeats: 500 },
  enterprise: { id: 'enterprise', name: 'Enterprise', monthlyUsd: null, includedSeats: null, extraSeatUsd: null, maxSeats: Infinity },
};

/** Offers on pre-order: priced on the site, not sold or gated by the server yet. */
export const PREORDERS = {
  watch: { id: 'watch', name: 'Autopilot', monthlyUsd: 19, yearlyUsd: 190, foundingUsd: 9, foundingLimit: 100 },
  // Teams on the site (2026-12-21): per developer; a waitlist while payment is wired. Priced next to GitHub/Snyk/Semgrep
  // security tools (they charge $19-40 a committer), since Teams covers four agents, the skill vault and offboarding.
  // Pilot (2026-12-21): 30 days at the team's own monthly price, credited to the first year, so it never costs more
  // than a year of Teams (a flat $2,500 did for teams under about 9 developers).
  teams: { id: 'teams', name: 'Teams', perSeatUsd: 30, annualPerSeatUsd: 25, minSeats: 5, pilotDays: 30 },
};

/** The Teams pilot price: one month of the team's seats at the monthly price, at least the minimum seats. */
export function teamsPilotUsd(seats) {
  const t = PREORDERS.teams;
  return Math.max(t.minSeats, Math.round(Number(seats) || t.minSeats)) * t.perSeatUsd;
}

/**
 * Server-side features and the lowest plan that includes each. Local CLI commands are never gated, and neither is
 * anything that takes access away (revoke, token delete, holdings): offboarding works on every plan and status.
 */
export const FEATURES = {
  'private-skills': 'pro',
  stream: 'team',
};

export const PAST_DUE_GRACE_DAYS = 7;
export const BILLING_STATUSES = ['pilot', 'active', 'past_due', 'canceled'];

export const planAtLeast = (plan, min) => PLAN_ORDER.indexOf(plan) >= PLAN_ORDER.indexOf(min);

/** Monthly price for a plan and seat count, or null when the price is negotiated. */
export function monthlyPrice(planId, seats) {
  const p = PLANS[planId];
  if (!p || p.monthlyUsd === null) return null;
  const extra = Math.max(0, (seats ?? p.includedSeats) - p.includedSeats);
  return p.monthlyUsd + extra * (p.extraSeatUsd || 0);
}

export function enforcing(env = process.env) {
  return env.SKILLYARD_PLANS === 'enforce';
}

export const TOKENS_PER_MEMBER = 3;

/** The plan fields a new org starts with: a Team pilot with no end date until the operator sets one. */
export function pilotBilling(seatsInUse = 0) {
  return { plan: 'team', seats: Math.max(PLANS.team.includedSeats, seatsInUse), billing: { status: 'pilot' } };
}

/** Check an operator or checkout request against the price list. Returns the normalised {plan, seats}. */
export function validatePlan(plan, seats) {
  const p = PLANS[plan];
  if (!p) throw new Error(`plan must be one of ${PLAN_ORDER.join(', ')}`);
  const n = seats === undefined || seats === null ? (p.includedSeats ?? 1) : Number(seats);
  if (!Number.isInteger(n) || n < 1) throw new Error('seats must be a whole number of at least 1');
  if (n > p.maxSeats) throw new Error(`${p.name} has at most ${p.maxSeats} seat${p.maxSeats === 1 ? '' : 's'}`);
  if (p.includedSeats && n < p.includedSeats && plan === 'team') throw new Error(`Team starts at ${p.includedSeats} seats`);
  return { plan, seats: n };
}

/** 'full' or 'read-only' for an org's billing state at time `now`. */
export function accessLevel(org, now = Date.now()) {
  const b = org.billing || {};
  if (b.status === 'active') return 'full';
  if (b.status === 'pilot') return !b.pilotEndsAt || Date.parse(b.pilotEndsAt) > now ? 'full' : 'read-only';
  if (b.status === 'past_due') return b.periodEnd && Date.parse(b.periodEnd) + PAST_DUE_GRACE_DAYS * 864e5 > now ? 'full' : 'read-only';
  return 'read-only';
}
