import test from 'node:test';
import assert from 'node:assert/strict';
import { price, odds, score, replay, similarDays, modelContract, weeklyExpiry } from '../src/engine.js';
import { session, et, etToMs, tradingDaysBetween } from '../src/calendar.js';

const bars = (n, drift, seed = 1) => {
  let c = 100, s = seed; const out = [];
  const rnd = () => (s = s * 16807 % 2147483647) / 2147483647 - 0.5;
  for (let i = 0; i < n; i++) {
    const open = c; c *= 1 + drift + rnd() * 0.02;
    out.push({ date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10), open, high: Math.max(open, c) * 1.004, low: Math.min(open, c) * 0.996, close: c });
  }
  return out;
};

test('pricing: parity and known value', () => {
  assert.ok(Math.abs(price(100, 100, 252, 0.2, true) - 7.9656) < 1e-3);
  assert.ok(Math.abs(price(105, 100, 5, 0.3, true) - price(105, 100, 5, 0.3, false) - 5) < 1e-4);
});

test('odds: no free money, and higher targets are less likely', () => {
  const mid = price(100, 100, 3, 0.4, true);
  const flat = odds({ S: 100, K: 100, days: 3, iv: 0.4, call: true, bid: mid, ask: mid, paths: 8000 });
  assert.ok(Math.abs(flat.ev) < 0.02, `ev ${flat.ev}`);
  const wide = odds({ S: 100, K: 100, days: 3, iv: 0.4, call: true, bid: mid * 0.95, ask: mid * 1.05 });
  assert.ok(wide.ev < flat.ev && wide.hit < flat.hit);
  flat.curve.reduce((a, b) => (assert.ok(b.p <= a.p), b));
});

test('score follows direction', () => {
  assert.ok(score(bars(120, 0.006)).score > 30);
  assert.ok(score(bars(120, -0.006)).score < -30);
});

test('replay has no look-ahead: a changed future leaves past rows alone', () => {
  const a = bars(200, 0), b = structuredClone(a); b.at(-1).close *= 2; b.at(-1).high *= 2;
  assert.deepEqual(replay({ A: a }, 100).rows.slice(0, -1), replay({ A: b }, 100).rows.slice(0, -1));
});

test('similar days: counts every match and ignores the other side', () => {
  const up = bars(300, 0.006), r = similarDays(up, 60);
  assert.ok(r.n > 50 && r.win >= r.hit);
  assert.ok(similarDays(up, -60).n < r.n / 5);
});

test('contract: weekly expiry skips holidays, strike is near the money', () => {
  assert.equal(weeklyExpiry('2026-12-23'), '2026-12-31'); // Jan 1 is a holiday
  assert.equal(weeklyExpiry('2027-01-04'), '2027-01-08');
  assert.equal(weeklyExpiry('2027-01-07'), '2027-01-15');
  const c = modelContract(183, 0.4, false, '2027-01-04');
  assert.equal(c.strike, 185);
  assert.ok(c.ask > c.bid && c.bid > 2 && c.odds.hit > 0.05 && c.odds.hit < 0.6 && c.odds.ev < 0);
});

test('calendar: holidays, early close, DST', () => {
  assert.equal(session(Date.parse('2026-12-24T18:30:00Z')).date, '2026-12-28');
  assert.equal(session(Date.parse('2026-12-24T17:00:00Z')).close, 780);
  assert.equal(session(Date.parse('2026-12-23T15:00:00Z')).phase, 'open');
  assert.equal(tradingDaysBetween('2026-12-23', '2026-12-28'), 2);
  for (const d of ['2027-01-05', '2027-07-06']) assert.deepEqual(et(etToMs(d, 570)), { date: d, min: 570 });
});
