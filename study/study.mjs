// Which chart patterns, on which contracts, make money? Protocol fixed before any results:
//   oldest 60% of dates: rank every setup; next 20%: choose among the top five;
//   newest 20%: one exam of the single chosen setup.
// Pass = 50+ exam trades, 90% range (resampled by week) above zero, and still positive
// with option volatility priced 15% higher. Usage: node study/study.mjs <candles.json> <result.json>
import fs from 'node:fs';
import { price, score, realizedVol } from '../src/engine.js';
import { detect } from '../src/patterns.js';

const H = JSON.parse(fs.readFileSync(process.argv[2])), COST = 0.03, STRUCT = ['cup', 'hs', 'double', 'triangle', 'flag', 'breakout'];
const dates = [...new Set(Object.values(H).flatMap(b => b.slice(210).map(x => x.date)))].sort();
const cutA = dates[Math.floor(dates.length * 0.6)], cutB = dates[Math.floor(dates.length * 0.8)];
const DAYS = [10, 20, 30], HOLDS = [5, 10, 15], EXITS = [[0.3, 0.3], [0.5, 0.5], [1, 0.5], [9, 9]];
const MAXHOLD = Math.max(...HOLDS);
// Trades still open at a boundary would leak across it, so entries stop MAXHOLD sessions earlier.
const gapA = dates[dates.indexOf(cutA) - MAXHOLD], gapB = dates[dates.indexOf(cutB) - MAXHOLD];
const period = d => (d < gapA ? 'find' : d >= cutA && d < gapB ? 'choose' : d >= cutB ? 'exam' : null);

// Blending short and long volatility stops calm spells from making options look too cheap.
const volAt = c => 1.15 * (0.5 * realizedVol(c, 20) + 0.5 * realizedVol(c, 120));

/** Buy at the next open, 3% cost each way; a day touching both exits counts as a stop. */
function trade(b, i, side, iv, days, hold, target, stop) {
  const K = b[i].open, call = side > 0, ask = price(K, K, days, iv, call) * (1 + COST);
  const at = (x, d) => Math.max(price(x, K, d, iv, call) * (1 - COST) / ask - 1, -1);
  for (let j = 0; j < hold; j++) {
    const x = b[i + j], T = days - j;
    if (j) { const g = at(x.open, T); if (g <= -stop || g >= target) return g; }
    if (at(call ? x.low : x.high, T - 0.4) <= -stop) return -stop;
    if (at(call ? x.high : x.low, T - 0.4) >= target) return target;
  }
  return at(b[i + hold - 1].close, days - hold + 0.25);
}

const events = [], anyDay = [], moves = {}, base = { n: 0, up: { 5: 0, 10: 0, 20: 0 } };
for (const [sym, b] of Object.entries(H)) {
  const last = {};
  for (let i = 210; i < b.length; i++) {
    const past = b.slice(i - 210, i), c = past.map(x => x.close);
    if (i + 20 <= b.length) { base.n++; for (const h of [5, 10, 20]) base.up[h] += b[i + h - 1].close > b[i].open; }
    const usable = i + MAXHOLD <= b.length && period(b[i].date);
    if (usable && i % 10 === 0) anyDay.push({ b, i, date: b[i].date, when: usable, iv: volAt(c) });
    let s = null;
    for (const p of detect(past)) {
      const key = p.id + (p.side > 0 ? '+' : '-');
      if (p.state !== 'confirmed' || i - (last[key] ?? -99) < 10) continue;
      last[key] = i;
      if (i + 20 <= b.length) { const m = moves[key] ??= { name: p.name, side: p.side, n: 0, 5: 0, 10: 0, 20: 0 }; m.n++; for (const h of [5, 10, 20]) m[h] += p.side * (b[i + h - 1].close - b[i].open) > 0; }
      if (usable) { s ??= { v: score(past).score, iv: volAt(c) }; events.push({ sym, b, i, date: b[i].date, when: usable, key, id: p.id, side: p.side, trend: s.v * p.side >= 40, iv: s.iv }); }
    }
  }
}

const mean = v => v.reduce((a, x) => a + x, 0) / v.length;
const signals = { ...Object.fromEntries(Object.keys(moves).map(k => [k, e => e.key === k])),
  'all bullish shapes': e => e.side > 0 && STRUCT.includes(e.id), 'all bearish shapes': e => e.side < 0 && STRUCT.includes(e.id), 'all shapes': e => STRUCT.includes(e.id) };
const setups = [];
for (const days of DAYS) for (const hold of HOLDS) if (hold < days) for (const [target, stop] of EXITS) {
  const res = events.map(e => (e.when === 'exam' ? null : trade(e.b, e.i, e.side, e.iv, days, hold, target, stop)));
  for (const [signal, f] of Object.entries(signals)) for (const trend of [false, true]) {
    const get = w => res.filter((_, k) => events[k].when === w && f(events[k]) && (!trend || events[k].trend)), find = get('find');
    if (find.length < 100) continue;
    const choose = get('choose');
    setups.push({ signal, trend, days, hold, target, stop, find: { n: find.length, avg: mean(find) }, choose: { n: choose.length, avg: choose.length ? mean(choose) : -1 } });
  }
}
setups.sort((a, b) => b.find.avg - a.find.avg);
const top = setups.slice(0, 5), pick = [...top].sort((a, b) => b.choose.avg - a.choose.avg)[0];

function exam(s, bump = 1) {
  const f = signals[s.signal], rows = events.filter(e => e.when === 'exam' && f(e) && (!s.trend || e.trend)).map(e => ({ date: e.date, pnl: trade(e.b, e.i, e.side, e.iv * bump, s.days, s.hold, s.target, s.stop) }));
  const weeks = {};
  for (const r of rows) (weeks[Math.floor((Date.parse(r.date) / 864e5 + 3) / 7)] ??= []).push(r.pnl);
  const w = Object.values(weeks), boots = [];
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let k = 0; k < 4000; k++) { let t = 0, n = 0; for (let j = 0; j < w.length; j++) { const g = w[Math.floor(rnd() * w.length)]; for (const x of g) t += x; n += g.length; } boots.push(t / n); }
  boots.sort((a, b) => a - b);
  return { n: rows.length, avg: mean(rows.map(r => r.pnl)), win: rows.filter(r => r.pnl > 0).length / rows.length, low: boots[200], high: boots[3800] };
}
// The same contract bought on ordinary days shows how much is the pattern and how much is the market or the pricing model.
const ordinary = (s, w) => mean(anyDay.filter(e => e.when === w).map(e => trade(e.b, e.i, pick.signal.endsWith('-') || pick.signal.includes('bear') ? -1 : 1, e.iv, s.days, s.hold, s.target, s.stop)));
const result = exam(pick), stress = exam(pick, 1.15);
const passed = result.n >= 50 && result.low > 0 && stress.avg > 0;
const report = {
  stocks: Object.keys(H).length, from: dates[0], to: dates.at(-1), cutA, cutB, events: events.length, tested: setups.length,
  positive: setups.filter(s => s.find.avg > 0).length, top, pick, exam: result, stress, ordinary: { find: ordinary(pick, 'find'), choose: ordinary(pick, 'choose'), exam: ordinary(pick, 'exam') }, passed,
  base: Object.fromEntries([5, 10, 20].map(h => [h, base.up[h] / base.n])),
  patterns: Object.entries(moves).map(([key, m]) => ({ key, name: m.name, side: m.side, n: m.n, 5: m[5] / m.n, 10: m[10] / m.n, 20: m[20] / m.n })).sort((a, b) => b.n - a.n),
};
fs.writeFileSync(process.argv[3], JSON.stringify(report, null, 1));
const pc = x => (x * 100).toFixed(1) + '%';
console.log(`${report.stocks} stocks, ${report.from} to ${report.to}, cuts ${cutA} ${cutB}, ${events.length} signals, ${setups.length} setups, ${report.positive} positive in find`);
for (const s of top) console.log(JSON.stringify(s));
console.log('PICK', pick.signal, pick.days, pick.hold, pick.target, 'exam', result, 'stress', stress.avg, 'ordinary', report.ordinary, 'PASSED', passed);
console.log('any-day up', report.base);
for (const p of report.patterns) console.log(p.name.padEnd(28), String(p.n).padStart(6), pc(p[5]), pc(p[10]), pc(p[20]));
