// Compares buying at the open (checks on finished days) with buying midday (checks on today's price so far).
// Hourly bars, about two years, the most Yahoo gives for free. Sold at +50% or at the close; modelled prices.
// Usage: node study/live.mjs <daily candles.json> <hourly cache.json>
import fs from 'node:fs';
import { et, closeMin, OPEN } from '../src/calendar.js';
import { score, price, assumedVol, INTRADAY, TARGET } from '../src/engine.js';
import { detect } from '../src/patterns.js';
import { checklist } from '../src/checklist.js';
import { NAMES } from '../src/names.js';
const [, , dailyFile, cache] = process.argv, D = JSON.parse(fs.readFileSync(dailyFile)), site = Object.keys(NAMES);
const get = async (s, r, i) => { const x = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${s}?range=${r}&interval=${i}`, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; first-bell)' }, signal: AbortSignal.timeout(15000) }); if (!x.ok) throw Error(s + ' ' + x.status); const j = (await x.json()).chart.result[0], q = j.indicators.quote[0]; return j.timestamp.map((t, k) => ({ ...et(t * 1000), open: q.open[k], high: q.high[k], low: q.low[k], close: q.close[k], volume: q.volume[k] ?? 0 })).filter(b => b.open > 0 && b.close > 0); };
let H = {};
if (fs.existsSync(cache)) H = JSON.parse(fs.readFileSync(cache));
else {
  const list = [...new Set([...site, ...Object.keys(D).filter((_, i) => i % 3 === 0)])];
  for (let i = 0; i < list.length; i += 6) await Promise.all(list.slice(i, i + 6).map(async s => { try { H[s] = { h: await get(s, '730d', '60m'), d: D[s] ?? await get(s, '5y', '1d') }; } catch (e) { console.log('skip', e.message); } }));
  fs.writeFileSync(cache, JSON.stringify(H));
}
const pass = past => { const sig = score(past), side = sig.score >= 0 ? 1 : -1; if (Math.abs(sig.score) < 40) return null; return checklist({ sig, patterns: detect(past), flow: null, fund: true }, side, { quote: null }).all ? { side, vol: sig.vol } : null; };
function trade(bars, i, S, { side, vol }, from, close) { // buy at S at minute `from`, then walk bars i..end
  const call = side > 0, iv = assumedVol(vol), left = m => 5 - INTRADAY * Math.min(1, (m - OPEN) / (close - OPEN)), ask = price(S, S, left(from), iv, call) * 1.02;
  const pnl = (x, m) => price(x, S, left(m), iv, call) * 0.98 / ask - 1;
  for (const b of bars.slice(i)) if (pnl(call ? b.high : b.low, b.min + 30) >= TARGET) return TARGET;
  return pnl(bars.at(-1).close, close);
}
const rows = [];
for (const [sym, { h, d }] of Object.entries(H)) {
  const days = {}, at = new Map(d.map((b, i) => [b.date, i])); for (const b of h) if (b.min >= OPEN && b.min < closeMin(b.date)) (days[b.date] ??= []).push(b);
  for (const [date, bars] of Object.entries(days)) {
    const i = at.get(date), close = closeMin(date); if (!(i >= 210) || bars.length < 4 || bars[0].min !== OPEN) continue;
    const past = d.slice(i - 210, i), early = pass(past);
    if (early) { rows.push({ date, sym, kind: 'open', side: early.side, pnl: trade(bars, 0, bars[0].open, early, OPEN, close) }); continue; }
    let bar = { date, open: bars[0].open, high: 0, low: Infinity, close: 0, volume: 0 };
    for (let k = 0; k < bars.length - 1; k++) {
      const b = bars[k], m = b.min + 60; if (m > close - 60) break;
      bar = { ...bar, high: Math.max(bar.high, b.high), low: Math.min(bar.low, b.low), close: b.close, volume: bar.volume + b.volume };
      const p = pass([...past.slice(1), bar]);
      if (p) { rows.push({ date, sym, kind: 'live', side: p.side, m, pnl: trade(bars, k + 1, b.close, p, m, close) }); break; }
    }
  }
}
rows.sort((a, b) => a.date.localeCompare(b.date) || (a.m ?? 0) - (b.m ?? 0));
const dates = rows.map(r => r.date), mid = dates[dates.length >> 1], avg = r => r.reduce((a, x) => a + x.pnl, 0) / r.length, p = x => (x * 100).toFixed(1).padStart(6);
const show = (n, r) => { const by = {}; for (const x of r) (by[x.date] ??= []).push(x.pnl); const ds = Object.values(by).map(v => v.reduce((a, b) => a + b) / v.length), m = ds.reduce((a, b) => a + b, 0) / ds.length, se = Math.sqrt(ds.reduce((a, b) => a + (b - m) ** 2, 0) / (ds.length - 1) / ds.length); console.log(n.padEnd(26), String(r.length).padStart(5), 'avg', p(avg(r)), 'old', p(avg(r.filter(x => x.date < mid))), 'new', p(avg(r.filter(x => x.date >= mid))), 'win', p(r.filter(x => x.pnl > 0).length / r.length), 'hit', p(r.filter(x => x.pnl >= TARGET).length / r.length), 'halved', p(r.filter(x => x.pnl <= -0.5).length / r.length), '| by day', p(m), '+-', p(1.96 * se)); };
console.log(Object.keys(H).length, 'names', dates[0], dates.at(-1), 'split', mid);
const firsts = r => { const seen = new Set(); return r.filter(x => !seen.has(x.date) && seen.add(x.date)); };
for (const [n, f] of [['all', () => true], ['site', r => site.includes(r.sym)]]) for (const kind of ['open', 'live']) { const r = rows.filter(x => x.kind === kind && f(x)); show(`${n} ${kind}`, r); if (kind === 'live') { for (const s of [1, -1]) show(`  ${s > 0 ? 'calls' : 'puts'}`, r.filter(x => x.side === s)); for (const m of [630, 690, 750, 810, 870, 900]) { const g = r.filter(x => x.m === m); if (g.length > 5) show(`  at ${Math.floor(m / 60)}:${m % 60}`, g); } } }
show('site live, first per day', firsts(rows.filter(x => x.kind === 'live' && site.includes(x.sym))));
const own = rows.filter(x => site.includes(x.sym)), am = new Set(own.filter(x => x.kind === 'open').map(x => x.date)), extra = new Set(own.filter(x => x.kind === 'live' && !am.has(x.date)).map(x => x.date));
console.log('site days with a morning signal', am.size, 'with only a midday one', extra.size, 'of', new Set(H.SPY.h.map(b => b.date)).size);
