import test from 'node:test';
import assert from 'node:assert/strict';
import { price, solveIv, occ, odds, score, simulate, similarDays, modelContract, weeklyExpiry, swingExpiry, monthlyExpiry } from '../src/engine.js';
import { detect } from '../src/patterns.js';
import { runLab } from '../src/lab.js';
import { findWhales } from '../src/flow.js';
import { validEndpoint } from '../src/push.js';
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

test('lab: strategies never see the day they trade', () => {
  const a = { A: bars(500, 0, 5), B: bars(500, 0.001, 9) }, b = structuredClone(a);
  for (const x of Object.values(b)) { x.at(-1).close *= 2; x.at(-1).high *= 2; }
  const last = a.A.at(-1).date, rows = h => runLab(h).rules.map(r => r.rows.filter(x => x.date < last));
  assert.deepEqual(rows(a), rows(b));
});

test('simulate: target, stop, both in one day, and an overnight gap', () => {
  const day = (open, high, low, close) => ({ open, high, low, close });
  assert.equal(simulate([day(100, 104, 100, 103)], 0.3, true), 0.3);
  assert.equal(simulate([day(100, 100, 96, 97)], 0.3, true), -0.3);
  assert.equal(simulate([day(100, 104, 96, 100)], 0.3, true), -0.3);
  assert.equal(simulate([day(100, 104, 96, 100)], 0.3, true, true), 0.3);
  assert.equal(simulate([day(100, 100, 96, 97)], 0.3, false), 0.3);
  assert.ok(simulate([day(100, 100.2, 99.9, 100), day(94, 95, 93, 94)], 0.3, true) < -0.5);
});

test('patterns: finds a drawn cup and handle, and its mirror image', () => {
  const path = [];
  for (let i = 0; i < 60; i++) path.push(70 + i * 0.5);
  for (let i = 0; i <= 60; i++) path.push(100 - 20 * Math.sin(Math.PI * i / 60));
  path.push(98.5, 97, 96, 95.5, 96, 97, 98);
  const make = (v, x) => v.map((c, i) => ({ date: String(i).padStart(4, '0'), open: c, high: c * 1.002, low: c * 0.998, close: c, ...x }));
  const cup = detect(make(path)).find(p => p.id === 'cup');
  assert.deepEqual([cup.side, cup.state, cup.points.length], [1, 'forming', 4]);
  assert.ok(cup.target > cup.level && cup.level > 99);
  const down = detect(make(path.map(p => 10000 / p))).find(p => p.id === 'cup');
  assert.deepEqual([down.side, down.name], [-1, 'Inverted cup and handle']);
  assert.ok(down.target < down.level);
  assert.equal(detect(make([...path, 101])).find(p => p.id === 'cup').state, 'confirmed');
});

test('similar days: counts every match and ignores the other side', () => {
  const up = bars(300, 0.006), r = similarDays(up, 60);
  assert.ok(r.n > 50 && r.win >= 0 && r.win <= 1);
  assert.ok(similarDays(up, -60).n < r.n / 5);
});

test('contract: weekly expiry skips holidays, strike is near the money', () => {
  assert.equal(weeklyExpiry('2026-12-23'), '2026-12-31'); // Jan 1 is a holiday
  assert.equal(weeklyExpiry('2027-01-04'), '2027-01-08');
  assert.equal(weeklyExpiry('2027-01-07'), '2027-01-15');
  assert.equal(monthlyExpiry('2026-12-23'), '2027-02-19');
  assert.equal(swingExpiry('2026-12-23'), '2027-01-08');
  assert.equal(swingExpiry('2027-03-05'), '2027-03-25'); // Good Friday
  assert.equal(occ('AMZN', '2026-12-31', true, 275), 'AMZN261231C00275000');
  assert.ok(Math.abs(solveIv(price(100, 102, 4, 0.45, true), 100, 102, 4, true) - 0.45) < 1e-4);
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

test('whales: needs new interest, real money and a clear side', () => {
  const c = x => ({ call: true, strike: 280, expiry: '2027-01-08', volume: 5000, oi: 400, price: 3, ...x });
  const w = findWhales([c(), c({ strike: 285, oi: 9000 }), c({ strike: 290, price: 0.05 })]);
  assert.deepEqual([w.side, w.count, w.calls], [1, 1, 1_500_000]);
  assert.equal(findWhales([c({ call: false })]).side, -1);
  assert.equal(findWhales([c(), c({ call: false })]).side, 0);
  assert.equal(findWhales([c()], true).side, 0);
});

test('push: only real push services are accepted', () => {
  assert.ok(validEndpoint('https://web.push.apple.com/abc'));
  for (const u of ['http://fcm.googleapis.com/x', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/', 'nope', null]) assert.ok(!validEndpoint(u));
});
