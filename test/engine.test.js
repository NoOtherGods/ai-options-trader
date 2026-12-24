import test from 'node:test';
import assert from 'node:assert/strict';
import { price, solveIv, occ, odds, score, simulate, modelContract, weeklyExpiry, swingExpiry, monthlyExpiry } from '../src/engine.js';
import { detect } from '../src/patterns.js';
import { runLab } from '../src/lab.js';
import { setup, contracts, replay } from '../src/zero.js';
import { findWhales } from '../src/flow.js';
import { checklist } from '../src/checklist.js';
import { flagStats } from '../src/flaglog.js';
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

test('simulate: sells at the target or the close, with no stop', () => {
  const day = (open, high, low, close) => ({ open, high, low, close });
  assert.equal(simulate(day(100, 107, 100, 103), 0.3, true), 0.5);
  assert.equal(simulate(day(100, 100, 93, 97), 0.3, false), 0.5);
  assert.equal(simulate(day(100, 107, 93, 100), 0.3, true), 0.5);
  assert.ok(simulate(day(100, 100, 93, 93), 0.3, true) < -0.6);
  assert.ok(simulate(day(100, 101, 93, 100), 0.3, true) > -0.3); // dipped, then recovered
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

test('whales: strong flags need near-dated, out-of-the-money money', () => {
  const c = x => ({ call: true, strike: 280, expiry: '2026-12-31', volume: 5000, oi: 400, price: 3, ...x }), find = (l, fund) => findWhales(l, 270, '2026-12-23', fund);
  const w = find([c(), c({ strike: 285, oi: 9000 }), c({ strike: 290, price: 0.05 })]);
  assert.deepEqual([w.side, w.strong, w.count, w.calls], [1, true, 1, 1_500_000]);
  assert.deepEqual([find([c({ strike: 260 })]).side, find([c({ strike: 260 })]).strong], [1, false]);
  assert.equal(find([c({ expiry: '2027-01-12' })]).strong, false);
  const put = c({ call: false, strike: 260 });
  assert.deepEqual([find([put]).side, find([put]).strong, find([{ ...put, price: 5 }]).strong], [-1, false, true]);
  assert.equal(find([c(), put]).side, 0);
  assert.equal(find([c()], true).side, 0);
});

test('checklist: the four chart checks are required, big money is a bonus', () => {
  const p = { id: 'cup', side: 1, state: 'confirmed' }, c = { expiry: '2026-12-31', quote: { bid: 1.95, ask: 2 } };
  const r = { sig: { score: 60 }, patterns: [p], flow: { side: 1, strong: true }, earn: '2027-02-04', fund: false };
  assert.ok(checklist(r, 1, c).all);
  for (const bad of [{ sig: { score: 30 } }, { patterns: [p, { side: -1 }] }, { patterns: [{ ...p, state: 'forming' }] }, { earn: '2026-12-30' }, { earn: null }]) assert.equal(checklist({ ...r, ...bad }, 1, c).all, false);
  const big = x => { const c2 = checklist({ ...r, flow: null, ...x }, 1, { ...c, quote: null }); return [c2.all, c2.ok.big]; };
  assert.deepEqual([big({}), big({ surge: 2, sig: { score: 60, move1: 0.01 } }), big({ surge: 2, sig: { score: 60, move1: -0.01 } })], [[true, false], [true, true], [true, false]]);
  assert.equal(checklist(r, 1, { ...c, quote: { bid: 1.8, ask: 2 } }).all, false);
});

test('flag log: compares flagged names with unflagged ones from the same day', () => {
  const n = (side, strong, S1, call) => ({ side, strong, S: 100, call: { ask: 2 }, put: null, out: { 1: { S: S1, call, put: null } } });
  const [one, five] = flagStats([{ names: { A: n(1, true, 103, 3), B: n(0, false, 101, 2), C: n(0, false, 99, 1) } }]);
  assert.deepEqual([one.n, +one.stock.toFixed(4), one.otherStock, one.option, one.otherOption], [1, 0.03, 0, 0.5, -0.25]);
  assert.equal(five.n, 0);
});

test('push: only real push services are accepted', () => {
  assert.ok(validEndpoint('https://web.push.apple.com/abc'));
  for (const u of ['http://fcm.googleapis.com/x', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/', 'nope', null]) assert.ok(!validEndpoint(u));
});

test('0DTE: both sides fire only after the first half hour, and the last hour is skipped', () => {
  const bars = (...v) => v.map((c, i) => ({ min: 570 + i * 5, high: c + 0.1, low: c - 0.1, close: c, volume: 100 })), base = [100, 100.2, 99.9, 100.1, 100, 100];
  assert.equal(setup(bars(...base)), null);
  assert.deepEqual([101, 99, 100].map(x => setup(bars(...base, x)).side), [1, -1, 0]);
  const s = { date: '2026-12-24', today: true, min: 600, close: 780 }, c = contracts(100, 0.2, s);
  assert.deepEqual(c.map(o => [o.dte, o.expiry, o.call]), [[0, '2026-12-24', true], [0, '2026-12-24', false], [1, '2026-12-28', true], [1, '2026-12-28', false]]);
  assert.ok(c[0].ask < c[2].ask);
  assert.equal(contracts(100, 0.2, { ...s, min: 730 }).length, 0);
  assert.deepEqual(replay(bars(...base, 99, 95), 0.2, 960, 0), { call: false, pnl: 0.5 });
  assert.equal(replay(bars(...base, 100), 0.2, 960, 0), null);
});
