// Does heavy share volume help the chart checks, and does holding for days? +50% target, no stop.
// Usage: node study/volume.mjs <candles.json>
import fs from 'node:fs';
import { score, price, assumedVol, INTRADAY, TARGET } from '../src/engine.js';
import { detect } from '../src/patterns.js';
import { checklist } from '../src/checklist.js';
const H = JSON.parse(fs.readFileSync(process.argv[2])), sigs = [];
for (const [sym, b] of Object.entries(H)) for (let i = 210; i < b.length - 3; i++) {
  const past = b.slice(i - 210, i), sig = score(past), side = sig.score >= 0 ? 1 : -1;
  if (Math.abs(sig.score) < 40) continue;
  const { ok } = checklist({ sig, patterns: detect(past), flow: null, fund: true }, side, { quote: null });
  if (!ok.pattern || !ok.clean) continue;
  const base = b.slice(i - 21, i - 1).reduce((a, x) => a + x.volume, 0) / 20;
  sigs.push({ date: b[i].date, x: b.slice(i, i + 3), vol: sig.vol, side, surge: base ? b[i - 1].volume / base : 0, with: side * (b[i - 1].close - b[i - 2].close) > 0 });
}
const run = (s, hold) => {
  const K = s.x[0].open, call = s.side > 0, iv = assumedVol(s.vol), ask = price(K, K, 5, iv, call) * 1.02, at = (x, d) => price(x, K, d, iv, call) * 0.98 / ask - 1;
  for (let i = 0; i < hold; i++) {
    if (i && at(s.x[i].open, 5 - i) >= TARGET) return at(s.x[i].open, 5 - i);
    if (at(call ? s.x[i].high : s.x[i].low, 5 - i - INTRADAY / 2) >= TARGET) return TARGET;
  }
  return at(s.x[hold - 1].close, 6 - hold - INTRADAY);
};
const avg = a => a.reduce((x, y) => x + y, 0) / a.length, split = sigs.map(s => s.date).sort()[sigs.length >> 1];
for (const [name, f] of [['all chart signals', () => true], ['volume under 1x', s => s.surge < 1], ['1 to 1.5x', s => s.surge >= 1 && s.surge < 1.5], ['1.5x+ with move', s => s.surge >= 1.5 && s.with], ['2x+ with move', s => s.surge >= 2 && s.with], ['3x+ with move', s => s.surge >= 3 && s.with], ['1.5x+ against', s => s.surge >= 1.5 && !s.with]]) {
  const g = sigs.filter(f), p = x => (x * 100).toFixed(1).padStart(6);
  console.log(name.padEnd(20), String(g.length).padStart(6), ...[1, 2, 3].map(h => { const r = g.map(s => run(s, h)); return `| ${h}d ${p(avg(r))} old ${p(avg(r.filter((_, i) => g[i].date < split)))} new ${p(avg(r.filter((_, i) => g[i].date >= split)))} hit ${p(r.filter(x => x >= TARGET).length / r.length)}`; }));
}
