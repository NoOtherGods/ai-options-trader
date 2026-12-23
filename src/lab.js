// Strategy comparison. Rules are ranked on the older 60% of five years and then
// reported on the newer 40%, which plays no part in the choice.
import { score, simulate } from './engine.js';
import { detect, WEIGHT } from './patterns.js';

const net = (pats, ids) => pats.reduce((s, p) => s + (p.state === 'confirmed' && (!ids || ids.includes(p.id)) ? p.side * WEIGHT[p.id] : 0), 0);

/** Each rule returns a signed strength (+ call, - put); 0 means no trade. */
export const RULES = {
  momentum: { name: 'Ride the trend', how: 'Follow the strongest trend and momentum score.', f: s => (Math.abs(s.score) >= 50 ? s.score : 0) },
  patterns: { name: 'Trade the pattern', how: 'Follow freshly confirmed chart patterns.', f: (s, p) => (Math.abs(net(p)) >= 4 ? net(p) * 10 + s.score / 100 : 0) },
  agree: { name: 'Pattern plus trend', how: 'Trade only when a confirmed pattern and the trend agree.', f: (s, p) => { const n = net(p); return n * s.score > 0 && Math.abs(s.score) >= 40 && Math.abs(n) >= 3 ? n * Math.abs(s.score) / 10 : 0; } },
  breakout: { name: 'Buy the breakout', how: 'Follow closes beyond the 55-day range.', f: (s, p) => { const n = net(p, ['breakout']); return n && n * (1 + Math.abs(s.score)); } },
  fade: { name: 'Fade the stretch', how: 'Bet on a snap back when RSI is above 72 or below 28.', f: s => (Math.abs(s.rsi - 50) >= 22 ? 50 - s.rsi : 0) },
};

/** Readings known before each day's open, for one ticker. */
export function readings(bars, from) {
  const out = [];
  for (let i = from; i < bars.length; i++) {
    const past = bars.slice(Math.max(0, i - 210), i);
    out[i] = { s: score(past), p: detect(past) };
  }
  return out;
}

export function summary(rows) {
  const n = rows.length, share = f => (n ? rows.filter(f).length / n : 0);
  let run = 0, streak = 0;
  for (const r of rows) { run = r.pnl < 0 ? run + 1 : 0; streak = Math.max(streak, run); }
  return { n, streak, hit: share(r => r.pnl >= 0.3), win: share(r => r.pnl > 0), avg: n ? rows.reduce((a, r) => a + r.pnl, 0) / n : 0, best: n ? rows.reduce((a, r) => a + r.best, 0) / n : 0 };
}

export function runLab(history, holds = [1]) {
  const names = Object.keys(history), read = {}, at = {}, dates = new Set();
  for (const sym of names) {
    read[sym] = readings(history[sym], 210);
    at[sym] = new Map(history[sym].map((b, i) => [b.date, i]));
    history[sym].slice(210).forEach(b => dates.add(b.date));
  }
  const days = [...dates].sort(), split = days[Math.floor(days.length * 0.6)], rules = [];
  for (const hold of holds) for (const [id, r] of Object.entries(RULES)) {
    const rows = [];
    for (const date of days) {
      let top = null;
      for (const sym of names) {
        const i = at[sym].get(date);
        if (i === undefined || !read[sym][i] || i + hold > history[sym].length) continue;
        const v = r.f(read[sym][i].s, read[sym][i].p);
        if (v && (!top || Math.abs(v) > Math.abs(top.v))) top = { sym, i, v };
      }
      if (!top) continue;
      const args = [history[top.sym].slice(top.i, top.i + hold), read[top.sym][top.i].s.vol, top.v > 0];
      rows.push({ date, sym: top.sym, call: args[2], pnl: simulate(...args), best: simulate(...args, true) });
    }
    rules.push({ id, hold, name: r.name, how: r.how, old: summary(rows.filter(x => x.date < split)), fresh: summary(rows.filter(x => x.date >= split)), rows: rows.filter(x => x.date >= split) });
  }
  // How often price moved the pattern's way over the next five sessions, on first confirmation.
  const stats = {}, base = { up: 0, n: 0 };
  for (const sym of names) {
    const b = history[sym], seen = {};
    for (let i = 210; i + 5 <= b.length; i++) { base.n++; base.up += b[i + 4].close > b[i].open; }
    for (let i = 210; i + 5 <= b.length; i++) for (const p of read[sym][i].p) {
      const key = p.id + p.side;
      if (p.state !== 'confirmed' || i - (seen[key] ?? -99) < 10) continue;
      seen[key] = i;
      const t = stats[key] ??= { id: p.id, side: p.side, name: p.name, n: 0, right: 0, move: 0 }, m = p.side * (b[i + 4].close / b[i].open - 1);
      t.n++; t.right += m > 0; t.move += m;
    }
  }
  return {
    split, from: days[0], to: days.at(-1), total: days.length, up: base.up / base.n, rules,
    patterns: Object.values(stats).map(t => ({ ...t, right: t.right / t.n, move: t.move / t.n })).sort((a, b) => b.n - a.n),
  };
}
