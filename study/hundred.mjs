// Replays the live trade on the most recent 100 signals that pass every check history allows.
// Tested: confirmed pattern, strong trend, no opposing pattern, and share volume 1.5x normal
// with price moving the trade's way (a stand-in for whale flags, which have no free history).
// Not tested: real option quotes and earnings dates.
// Usage: node study/hundred.mjs <candles.json>
import fs from 'node:fs';
import { score, simulate } from '../src/engine.js';
import { detect } from '../src/patterns.js';
import { checklist } from '../src/checklist.js';

const H = JSON.parse(fs.readFileSync(process.argv[2])), rows = [], plain = [];
for (const [sym, b] of Object.entries(H)) for (let i = 210; i < b.length; i++) {
  const v = b.slice(i - 21, i).map(x => x.volume), base = v.slice(0, -1).reduce((a, x) => a + x, 0) / 20;
  const past = b.slice(i - 210, i), sig = score(past), side = sig.score >= 0 ? 1 : -1;
  if (Math.abs(sig.score) < 40) continue;
  const { ok } = checklist({ sig, patterns: detect(past), flow: null, fund: true }, side, { quote: null });
  if (!ok.pattern || !ok.trend || !ok.clean) continue;
  const row = { date: b[i].date, sym, call: side > 0, pnl: simulate([b[i]], sig.vol, side > 0), best: simulate([b[i]], sig.vol, side > 0, true) };
  plain.push(row);
  if (base && v.at(-1) >= 1.5 * base && side * (b[i - 1].close - b[i - 2].close) > 0) rows.push(row);
}
rows.sort((a, b) => a.date.localeCompare(b.date) || a.sym.localeCompare(b.sym));
const sum = r => { const n = r.length, m = f => Math.round(r.reduce((a, x) => a + f(x), 0) / n * 1e4) / 1e4; return { n, avg: m(x => x.pnl), best: m(x => x.best), win: m(x => x.pnl > 0), hit: m(x => x.pnl >= 0.3), stop: m(x => x.pnl <= -0.3) }; };
const last = rows.slice(-100), out = { stocks: Object.keys(H).length, from: last[0].date, to: last.at(-1).date, last: sum(last), all: sum(rows), withoutVolume: sum(plain), firstDate: rows[0].date, rows: last.map(r => [r.date, r.sym, r.call ? 1 : 0, r.pnl]) };
fs.writeFileSync(new URL('../src/hundred.js', import.meta.url), '// Made by study/hundred.mjs; do not edit by hand.\nexport const HUNDRED = ' + JSON.stringify(out) + ';\n');
console.log({ ...out, rows: undefined });
