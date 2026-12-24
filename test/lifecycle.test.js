// Runs the real Desk through a trading day with a fake clock, price feed and storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject{}', shortCircuit: true };
    if (/\.(html|bin)$/.test(spec)) return { url: 'data:text/javascript,export default ""', shortCircuit: true };
    return next(spec, ctx);
  },
});
const { Desk, exceptional } = await import('../src/worker.js');

const DAY = 864e5, utc = s => Date.parse(s + 'Z');
let now, move, tail, blank = false, today = null;
let quote = () => { const mid = 2 * Math.max(0.1, 1 + move * 20); return { bp: mid * 0.99, ap: mid * 1.01 }; };
Date.now = () => now;
console.error = () => {};

// A quiet stretch, a climb, then a cup and handle that `tail` leaves forming or confirmed.
function closes() {
  const v = [];
  for (let i = 0; i < 210; i++) v.push(70 + Math.sin(i * 2.1) * 0.4);
  for (let i = 0; i < 60; i++) v.push(70 + i * 0.5);
  for (let i = 0; i <= 60; i++) v.push(100 - 20 * Math.sin(Math.PI * i / 60));
  return [...v, 98.5, 97, 96, 95.5, 96, 97, 98, ...tail];
}
const near = new Date(utc('2026-12-31T12:00:00')).toISOString().slice(0, 10), asked = [];
globalThis.fetch = async (u, o) => {
  if (String(u).includes('alpaca.markets')) {
    asked.push(o.headers['apca-api-key-id']);
    if (u.includes('/snapshots/')) return Response.json({ snapshots: { X: { dailyBar: { t: '2026-12-22T05:00:00Z', v: 90000, vw: 4, c: 4 } }, OLD: { dailyBar: { t: '2026-12-18T05:00:00Z', v: 9000, vw: 4 } } }, next_page_token: null });
    if (u.includes('/contracts')) return Response.json({ option_contracts: ['X', 'OLD'].map(symbol => ({ symbol, type: 'call', strike_price: '110', expiration_date: near, open_interest: '300' })), next_page_token: null });
    return Response.json({ quotes: Object.fromEntries(new URL(u).searchParams.get('symbols').split(',').map(k => [k, quote()])) });
  }
  const v = [...closes(), ...(today ? [today] : [])], q = { open: v, close: v, high: v.map(c => c * 1.002), low: v.map(c => c * 0.998) };
  if (blank) q.close = [...v.slice(0, -1), null];
  const timestamp = v.map((_, i) => (utc('2026-12-22T14:30:00') - (v.length - 1 - (today ? 1 : 0) - i) * DAY) / 1000);
  return Response.json({ chart: { result: [{ meta: { regularMarketPrice: v.at(-1) * (1 + move), regularMarketTime: now / 1000 }, timestamp, indicators: { quote: [q] } }] } });
};

function desk() {
  const m = new Map(), d = new Desk({}, {});
  d.env = { ALPACA_KEY: 'k', ALPACA_SECRET: 's' }; d.busy = null;
  d.db = {
    get: async k => structuredClone(m.get(k)), put: async (k, v) => void m.set(k, structuredClone(v)), delete: async k => m.delete(k),
    list: async ({ prefix }) => new Map([...m].filter(([k]) => k.startsWith(prefix)).reverse()),
  };
  return d;
}
const at = async (d, time, m = 0) => { now = utc(time); move = m; await d.tick(); return (await d.db.get('pick')); };

async function flows(d) { // the first look stores charts, then four runs cover all twelve names
  await at(d, '2026-12-23T02:00:00');
  for (const m of ['05', '10', '15', '20']) await at(d, `2026-12-23T11:${m}:00`);
}

async function opened() {
  tail = [101];
  const d = desk();
  await flows(d);
  assert.equal((await d.db.get('pick')).mode, 'go');
  assert.equal((await at(d, '2026-12-23T13:00:00')).status, 'planned');
  assert.ok((await d.db.get('pick')).board.every(b => b.other.side === -b.side && b.other.passed < 4 && b.other.ask > 0));
  assert.equal((await at(d, '2026-12-23T14:32:00')).status, 'planned');
  const p = await at(d, '2026-12-23T14:35:00');
  assert.equal(p.status, 'open');
  assert.equal(p.entry, p.ask);
  assert.ok(p.swings.every(s => s.expiry === (s.long ? '2027-02-19' : '2027-01-08')));
  assert.ok(p.swings.length === 4 && p.swings.every(s => s.buy));
  assert.deepEqual([p.mode, p.call, p.pattern, p.check.passed], ['go', true, 'Cup and handle', 4]);
  return d;
}

test('target: fills at exactly +50% and is logged once', async () => {
  const d = await opened();
  const p = await at(d, '2026-12-23T15:00:00', 0.06);
  assert.deepEqual([p.status, p.reason, p.pnl], ['closed', 'target', 0.5]);
  await at(d, '2026-12-23T15:05:00', -0.06);
  const { log } = await d.state();
  assert.equal(log.length, 1);
  assert.equal(log[0].pnl, 0.5);
});

test('no stop: a big dip stays open and the close records the full loss', async () => {
  const d = await opened();
  assert.equal((await at(d, '2026-12-23T15:00:00', -0.06)).status, 'open');
  const p = await at(d, '2026-12-23T21:00:00', -0.06);
  assert.equal(p.reason, 'time');
  assert.ok(p.pnl < -0.5);
});

test('time exit at the close, then the next session gets a new pick', async () => {
  const d = await opened();
  assert.equal((await at(d, '2026-12-23T20:55:00')).status, 'open');
  assert.equal((await at(d, '2026-12-23T21:00:00')).reason, 'time');
  const next = await at(d, '2026-12-23T21:15:00');
  assert.deepEqual([next.date, next.status], ['2026-12-24', 'preview']);
});

test('a trade left open by an outage is settled before it is replaced', async () => {
  const d = await opened();
  await at(d, '2026-12-23T23:00:00');
  assert.equal((await d.state()).log.length, 1);
});

test('without the data key it trades on modelled prices', async () => {
  tail = [101];
  const d = desk();
  d.env = {};
  assert.equal((await at(d, '2026-12-23T13:00:00')).status, 'planned');
  const p = await at(d, '2026-12-23T14:45:00');
  assert.deepEqual([p.status, p.real, p.entry > 0], ['open', false, true]);
  assert.equal((await at(d, '2026-12-23T15:00:00', 0.06)).reason, 'target');
});

test('no buy signal while the pattern is still forming, and no log entry', async () => {
  tail = [99];
  const d = desk();
  d.env = {};
  const p = await at(d, '2026-12-23T13:00:00');
  assert.deepEqual([p.mode, p.status, p.check.ok.pattern, p.ask], ['none', 'none', false, undefined]);
  assert.ok(p.idea.ask > 0 && p.swings.every(s => !s.buy && !s.long));
  assert.equal((await at(d, '2026-12-23T15:00:00')).status, 'none');
  await at(d, '2026-12-23T21:15:00');
  assert.equal((await d.state()).log.length, 0);
});

test('a breakout today becomes a midday signal, but not before 10:30', async () => {
  tail = [99];
  const d = desk();
  d.env = {};
  assert.equal((await at(d, '2026-12-23T13:00:00')).status, 'none');
  today = 101;
  assert.equal((await at(d, '2026-12-23T14:45:00')).status, 'none');
  const p = await at(d, '2026-12-23T15:30:00'), c = await d.chart(p.sym);
  today = null;
  assert.deepEqual([p.status, p.live, p.pattern], ['open', true, 'Cup and handle']);
  assert.equal(c.bars.at(-1)[0], '2026-12-23');
});

test('a name that starts to qualify during the day becomes a trade', async () => {
  tail = [101];
  const d = desk(), was = quote;
  await flows(d);
  quote = () => ({ bp: 1, ap: 2 }); // the gap is too wide before the open
  assert.equal((await at(d, '2026-12-23T13:00:00')).status, 'none');
  quote = was;
  assert.equal((await at(d, '2026-12-23T14:45:00')).status, 'open');
});

test('flags are logged after the open and scored at the close', async () => {
  const d = await opened();
  await at(d, '2026-12-23T14:50:00');
  await at(d, '2026-12-23T20:50:00', 0.005);
  const [one] = (await d.state()).flags, day = await d.db.get('obs:2026-12-23');
  assert.deepEqual([Object.keys(day.names).length, day.done], [12, [1]]);
  assert.equal(one.n, 0); // every fake name is flagged, so there is nothing to compare with
  assert.ok(day.names.META.out[1].S > day.names.META.S);
});

test('a blank newest close is filled from the last price', async () => {
  tail = [101];
  blank = true;
  const d = desk();
  await at(d, '2026-12-23T02:00:00');
  blank = false;
  assert.deepEqual((await d.chart('SPY')).bars.at(-1).filter((_, i) => i === 0 || i === 4), ['2026-12-22', 101]);
});

test('long-term trades need every item on the checklist', () => {
  const p = { id: 'cup', side: 1, state: 'confirmed', target: 120 };
  const r = { S: 100, sig: { score: 75, move1: 0.02 }, patterns: [p], surge: 1.8, flow: null, earn: null }, far = '2027-02-19';
  assert.ok(exceptional(r, p, far));
  for (const bad of [{ sig: { score: 40 } }, { earn: '2027-02-04' }, { S: 118 }]) assert.ok(!exceptional({ ...r, ...bad }, p, far));
  assert.ok(!exceptional(r, { ...p, state: 'forming' }, far));
});

test('own trades: log, estimate, alert once, sell, and settle at expiry', async () => {
  tail = [99];
  const d = desk(), id = 'a', b = { op: 'add', sym: 'AMZN', call: true, strike: 100, expiry: '2026-12-31', n: 8, entry: 1.5, date: '2026-12-23' };
  d.env = {};
  await at(d, '2026-12-23T15:00:00');
  await d.change(id, { op: 'plan', target: 1, hold: 1, budget: 4000 });
  let me = await d.change(id, b);
  assert.ok(Math.abs(me.trades[0].est - 1.5) < 0.02, `est ${me.trades[0].est}`);
  assert.deepEqual([me.stats.open, me.stats.left, me.stats.shot], [1200, 2800, 500]);
  await at(d, '2026-12-23T15:05:00', 0.05);
  const first = (await d.db.get('me:a')).trades[0].alerted;
  assert.ok(first);
  await at(d, '2026-12-23T15:10:00', 0.05);
  assert.equal((await d.db.get('me:a')).trades[0].alerted, first);
  me = await d.change(id, { op: 'close', trade: me.trades[0].id, price: 3 });
  assert.deepEqual([me.stats.total, me.stats.best, me.stats.doubles, me.stats.left], [1200, 1, 1, 4000]);
  me = await d.change(id, { ...b, strike: 90, expiry: '2026-12-22', date: '2026-12-21' });
  assert.deepEqual([me.trades[0].closed.how, me.trades[0].closed.price], ['expired', 9]);
  for (const bad of [{ sym: 'NOPE' }, { n: 1.5 }, { expiry: '2026-12-25' }, { date: '2026-12-24' }, { entry: 0 }]) assert.ok((await d.personal({ id, ...b, ...bad })).error);
  assert.ok((await d.personal({ id, op: 'close', trade: me.trades[0].id, price: 5 })).error);
});

test('game: the AI call is hidden until you call, locks at the open, and is scored after the close', async () => {
  tail = [99];
  const d = desk();
  d.env = {};
  await at(d, '2026-12-23T13:00:00');
  assert.equal((await d.mine('a')).game.ai, null);
  const g = (await d.change('a', { op: 'call', side: -1 })).game;
  assert.equal(g.mine, -1);
  assert.ok(g.ai);
  assert.ok((await d.personal({ id: 'a', op: 'call', side: 1 })).error);
  now = utc('2026-12-23T15:00:00');
  assert.ok((await d.personal({ id: 'b', op: 'call', side: 1 })).error);
  today = 101;
  await at(d, '2026-12-23T21:15:00');
  today = null;
  assert.deepEqual((await d.mine('a')).score, { n: 1, you: 0, ai: g.ai === 1 ? 1 : 0 });
});
