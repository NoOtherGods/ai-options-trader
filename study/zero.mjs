// Replays the SPY and QQQ same-day rule on the last 60 days of 5-minute bars, the most Yahoo gives for free.
import fs from 'node:fs';
import { et, closeMin, OPEN } from '../src/calendar.js';
import { realizedVol } from '../src/engine.js';
import { ZERO, replay } from '../src/zero.js';
const get = async (s, r, i) => { const x = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${s}?range=${r}&interval=${i}`, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; first-bell)' } }); if (!x.ok) throw Error(x.status); return (await x.json()).chart.result[0]; };
const rows = [];
for (const sym of ZERO) {
  const [m, d] = await Promise.all([get(sym, '60d', '5m'), get(sym, '1y', '1d')]), q = m.indicators.quote[0], days = {};
  m.timestamp.forEach((t, i) => { const e = et(t * 1000); if (q.close[i] && e.min >= OPEN && e.min < closeMin(e.date)) (days[e.date] ??= []).push({ min: e.min, high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] }); });
  const daily = d.timestamp.map((t, i) => [et(t * 1000).date, d.indicators.quote[0].close[i]]).filter(x => x[1]);
  for (const [date, bars] of Object.entries(days)) {
    if (bars.length < (closeMin(date) - OPEN) / 5 - 3) continue;
    const vol = realizedVol(daily.filter(x => x[0] < date).slice(-90).map(x => x[1]));
    for (const dte of [0, 1]) { const r = replay(bars, vol, closeMin(date), dte); if (r) rows.push({ date, sym, dte, ...r }); }
  }
}
const sum = r => ({ n: r.length, avg: r.reduce((a, x) => a + x.pnl, 0) / r.length, win: r.filter(x => x.pnl > 0).length / r.length, hit: r.filter(x => x.pnl >= 0.5).length / r.length, halved: r.filter(x => x.pnl <= -0.5).length / r.length });
const dates = rows.map(r => r.date).sort(), out = { from: dates[0], to: dates.at(-1), dte0: sum(rows.filter(r => !r.dte)), dte1: sum(rows.filter(r => r.dte)) };
fs.writeFileSync(new URL('../src/zerotest.js', import.meta.url), '// Made by study/zero.mjs; do not edit by hand.\nexport const ZEROTEST = ' + JSON.stringify(out) + ';\n');
console.log(out); for (const s of ZERO) for (const c of [true, false]) for (const d of [0, 1]) console.log(s, c ? 'call' : 'put', d, sum(rows.filter(r => r.sym === s && r.call === c && r.dte === d)));
