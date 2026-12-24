// One visitor's own trades, plan and up-or-down calls. Pure functions; the Desk stores the result.
import { price, solveIv, assumedVol, life, INTRADAY } from './engine.js';
import { NAMES } from './names.js';
import { OPEN, isTradingDay, addDay } from './calendar.js';

export const MAX_TRADES = 200, SHOTS = 8; // a month's budget is split into this many trades

/** What each plan did on past chart signals with heavy volume (study/targets.mjs). `recent` is since May 2022. */
export const PLANS = [
  { target: 0.5, hold: 1, hit: 0.30, avg: -0.014, recent: -0.021 },
  { target: 1, hold: 1, hit: 0.10, avg: -0.018, recent: -0.020 },
  { target: 0.5, hold: 5, hit: 0.56, avg: -0.064, recent: -0.100 },
  { target: 1, hold: 5, hit: 0.38, avg: -0.051, recent: -0.116 },
];

export const blank = () => ({ plan: { target: 0.5, hold: 1, budget: 0 }, trades: [], calls: {}, sub: null });

const num = (x, lo, hi) => (typeof x === 'number' && x >= lo && x <= hi ? x : null);
const date = x => (typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x) && !Number.isNaN(Date.parse(x)) ? x : null);

export function cleanPlan(b) {
  const p = PLANS.find(q => q.target === b.target && q.hold === b.hold), budget = num(b.budget, 0, 1e7);
  if (!p || budget === null) throw new Error('Check the plan and the budget');
  return { target: p.target, hold: p.hold, budget: Math.round(budget) };
}

/** Checks what the visitor typed. `today` is the New York date. */
export function cleanTrade(b, plan, today) {
  const bought = b.date === undefined ? today : date(b.date), expiry = date(b.expiry);
  const strike = num(b.strike, 0.5, 1e5), entry = num(b.entry, 0.01, 1e4), n = num(b.n, 1, 1000);
  if (!Object.hasOwn(NAMES, b.sym)) throw new Error('Pick one of the 12 names on this site');
  if (strike === null) throw new Error('Check the strike price');
  if (entry === null) throw new Error('Check the price you paid, for example 3.65');
  if (n === null || !Number.isInteger(n)) throw new Error('Contracts must be a whole number');
  if (!bought || bought > today || bought < addDay(today, -366)) throw new Error('Check the date you bought');
  if (!expiry || expiry < bought || expiry > addDay(today, 800) || !isTradingDay(expiry)) throw new Error('Check the expiration date');
  return { sym: b.sym, call: b.call === true, strike, expiry, n, entry, date: bought, target: plan.target, hold: plan.hold, now: num(b.now, 0.01, 1e4) };
}

export function daysLeft(expiry, sess) {
  const left = sess.today && sess.min > OPEN ? Math.max(0, (sess.close - sess.min) / (sess.close - OPEN)) : 1;
  return Math.max(0, life(sess.date, expiry) - INTRADAY * (1 - left));
}

/** Volatility that explains a known option price, or the usual assumption when none fits. */
export function fitIv(t, S, vol, sess, today) {
  const known = t.now ?? (t.date === today && sess.today ? t.entry : null);
  return (known && solveIv(known, S, t.strike, daysLeft(t.expiry, sess), t.call)) || assumedVol(vol);
}

export const estimate = (t, S, sess) => Math.round(price(S, t.strike, daysLeft(t.expiry, sess), t.iv, t.call) * 100) / 100;
export const atExpiry = (t, S) => Math.round(Math.max(t.call ? S - t.strike : t.strike - S, 0) * 100) / 100;

/** Totals from finished trades, and what is left of this month's budget. Winnings do not raise the budget. */
export function stats(me, today) {
  const done = me.trades.filter(t => t.closed).sort((a, b) => a.closed.date.localeCompare(b.closed.date));
  const gain = t => (t.closed.price - t.entry) * 100 * t.n, up = t => t.closed.price / t.entry - 1;
  let streak = 0;
  for (let i = done.length - 1; i >= 0 && gain(done[i]) > 0; i--) streak++;
  const sum = a => a.reduce((x, t) => x + gain(t), 0), open = me.trades.filter(t => !t.closed).reduce((a, t) => a + t.entry * 100 * t.n, 0);
  const month = sum(done.filter(t => t.closed.date.slice(0, 7) === today.slice(0, 7))), b = me.plan.budget;
  return {
    n: done.length, wins: done.filter(t => gain(t) > 0).length, total: sum(done), streak, doubles: done.filter(t => up(t) >= 1).length,
    best: done.length ? Math.max(...done.map(up)) : null, open, left: b ? Math.max(0, Math.min(b, b + month) - open) : null, shot: b ? b / SHOTS : null,
  };
}

/** Up-or-down game: only days the visitor played count, for both sides. */
export function gameScore(calls, games) {
  const played = games.filter(g => g.result && calls[g.date]);
  return { n: played.length, you: played.filter(g => calls[g.date] === g.result).length, ai: played.filter(g => g.side === g.result).length };
}
