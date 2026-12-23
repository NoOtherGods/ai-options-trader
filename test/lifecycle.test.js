// Runs the real Desk through a trading day with a fake clock, price feed and storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject{}', shortCircuit: true };
    if (spec.endsWith('.html')) return { url: 'data:text/javascript,export default ""', shortCircuit: true };
    return next(spec, ctx);
  },
});
const { Desk } = await import('../src/worker.js');

const DAY = 864e5, utc = s => Date.parse(s + 'Z');
let now, move;
Date.now = () => now;
console.error = () => {};

globalThis.fetch = async () => {
  const t = [], q = { open: [], high: [], low: [], close: [] };
  let c = 100;
  for (let i = 200; i >= 1; i--) {
    t.push((utc('2026-12-23T14:30:00') - i * DAY) / 1000);
    const o = c; c *= 1 + 0.004 + 0.012 * Math.sin(i * 2.1);
    q.open.push(o); q.close.push(c); q.high.push(Math.max(o, c) * 1.003); q.low.push(Math.min(o, c) * 0.997);
  }
  return Response.json({ chart: { result: [{ meta: { regularMarketPrice: c * (1 + move), regularMarketTime: now / 1000 }, timestamp: t, indicators: { quote: [q] } }] } });
};

function desk() {
  const m = new Map(), d = new Desk({}, {});
  d.env = {}; d.busy = null;
  d.db = {
    get: async k => structuredClone(m.get(k)), put: async (k, v) => void m.set(k, structuredClone(v)), delete: async k => m.delete(k),
    list: async ({ prefix }) => new Map([...m].filter(([k]) => k.startsWith(prefix)).reverse()),
  };
  return d;
}
const at = async (d, time, m = 0) => { now = utc(time); move = m; await d.tick(); return (await d.db.get('pick')); };

async function opened() {
  const d = desk();
  assert.equal((await at(d, '2026-12-23T02:00:00')).status, 'preview');
  assert.equal((await at(d, '2026-12-23T13:00:00')).status, 'planned');
  assert.equal((await at(d, '2026-12-23T14:32:00')).status, 'planned');
  const p = await at(d, '2026-12-23T14:35:00');
  assert.equal(p.status, 'open');
  assert.equal(p.entry, p.ask);
  assert.equal(p.ideas.length, 10);
  return d;
}

test('target: fills at exactly +30% and is logged once', async () => {
  const d = await opened();
  const p = await at(d, '2026-12-23T15:00:00', 0.06);
  assert.deepEqual([p.status, p.reason, p.pnl], ['closed', 'target', 0.3]);
  await at(d, '2026-12-23T15:05:00', -0.06);
  const { log } = await d.state();
  assert.equal(log.length, 1);
  assert.equal(log[0].pnl, 0.3);
});

test('stop: records the real fill, which can be worse than -30%', async () => {
  const p = await at(await opened(), '2026-12-23T15:00:00', -0.06);
  assert.equal(p.reason, 'stop');
  assert.ok(p.pnl < -0.3);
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
