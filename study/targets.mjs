// Same signals as hundred.mjs, different profit targets. Shows older and newer halves separately.
// Usage: node study/targets.mjs <candles.json>
import fs from 'node:fs';
import { score, price, assumedVol, INTRADAY } from '../src/engine.js';
import { detect } from '../src/patterns.js';
import { checklist } from '../src/checklist.js';
const H = JSON.parse(fs.readFileSync(process.argv[2])), sigs = [];
for (const [sym, b] of Object.entries(H)) for (let i = 210; i < b.length - 5; i++) {
  const v = b.slice(i - 21, i).map(x => x.volume), base = v.slice(0, -1).reduce((a, x) => a + x, 0) / 20;
  if (!base || v.at(-1) < 1.5 * base) continue;
  const past = b.slice(i - 210, i), sig = score(past), side = sig.score >= 0 ? 1 : -1;
  if (Math.abs(sig.score) < 40 || side * (b[i - 1].close - b[i - 2].close) <= 0) continue;
  const { ok } = checklist({ sig, patterns: detect(past), flow: null, fund: true }, side, { quote: null });
  if (ok.pattern && ok.clean) sigs.push({ date: b[i].date, bars: b.slice(i, i + 5), vol: sig.vol, call: side > 0 });
}
sigs.sort((a, b) => a.date.localeCompare(b.date));
function run({ bars, vol, call }, target, stop, hold, bestCase) {
  const K = bars[0].open, iv = assumedVol(vol), ask = price(K, K, 5, iv, call) * 1.02, at = (x, d) => Math.max(-1, price(x, K, d, iv, call) * 0.98 / ask - 1);
  let last;
  for (let i = 0; i < hold; i++) {
    const { open, high, low, close } = bars[i], T = 5 - i;
    if (i) { const g = at(open, T); if (g >= target || g <= -stop) return g; }
    const hit = at(call ? high : low, T - INTRADAY / 2) >= target, out = at(call ? low : high, T - INTRADAY / 2) <= -stop;
    if (out && !(hit && bestCase)) return -stop;
    if (hit) return target;
    last = at(close, T - INTRADAY);
  }
  return last;
}
const half = sigs.length >> 1, pc = x => (x * 100).toFixed(1).padStart(6);
console.log(sigs.length, 'signals; split', sigs[half].date);
for (const [name, stop, hold] of [['same day, -30% stop', 0.3, 1], ['same day, no stop', 9, 1], ['up to 5 days, no stop', 9, 5], ['up to 5 days, -50% stop', 0.5, 5]]) {
  console.log('\n' + name + '\ntarget  hit%  older  newer   all  best-case');
  for (const t of [0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 99]) {
    const r = sigs.map(s => run(s, t, stop, hold)), avg = a => a.reduce((x, y) => x + y, 0) / a.length;
    console.log(String(t * 100).padStart(5), pc(r.filter(x => x >= t).length / r.length), pc(avg(r.slice(0, half))), pc(avg(r.slice(half))), pc(avg(r)), pc(avg(sigs.map(s => run(s, t, stop, hold, true)))));
  }
}
