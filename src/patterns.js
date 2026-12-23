// Chart pattern detection on daily candles. Every detector is written for the bullish
// shape; the bearish twin runs the same code on inverted prices (1/p). A pattern at the
// last bar uses only bars up to it, so the same code is safe to backtest.

const WINDOW = 130;

const flip = b => ({ date: b.date, open: 1 / b.open, high: 1 / b.low, low: 1 / b.high, close: 1 / b.close });

/** Alternating swing highs and lows; each needs `k` bars on both sides to count. */
function swings(b, k = 3) {
  const out = [];
  for (let i = k; i < b.length - k; i++) {
    let hi = true, lo = true;
    for (let j = i - k; j <= i + k; j++) {
      if (b[j].high > b[i].high) hi = false;
      if (b[j].low < b[i].low) lo = false;
    }
    for (const [is, t, p] of [[hi, 'H', b[i].high], [lo, 'L', b[i].low]]) {
      if (!is) continue;
      const last = out.at(-1);
      if (last?.t !== t) out.push({ t, i, p });
      else if (t === 'H' ? p > last.p : p < last.p) out[out.length - 1] = { t, i, p };
    }
  }
  return out;
}

const near = (a, b, tol) => Math.abs(a / b - 1) <= tol;

/** Confirmed when price closed through the level within the last three bars; forming when just below. */
function state(b, level, from) {
  const n = b.length - 1, c = b[n].close;
  if (c > level) {
    for (let i = n - 1; i >= Math.max(from, n - 3); i--) if (b[i].close <= level) return 'confirmed';
    return null;
  }
  return c > level * 0.94 ? 'forming' : null;
}

function doubleBottom(b, sw) {
  const lows = sw.filter(s => s.t === 'L').slice(-3);
  for (let k = lows.length - 1; k > 0; k--) {
    const r = lows[k], l = lows[k - 1], gap = r.i - l.i;
    if (gap < 8 || gap > 60 || !near(r.p, l.p, 0.03)) continue;
    const mid = sw.filter(s => s.t === 'H' && s.i > l.i && s.i < r.i).sort((x, y) => y.p - x.p)[0];
    if (!mid || mid.p / Math.min(l.p, r.p) < 1.05) continue;
    if (b.slice(r.i).some(x => x.close < Math.min(l.p, r.p))) continue;
    const st = state(b, mid.p, r.i);
    if (st) return { id: 'double', state: st, level: mid.p, floor: Math.min(l.p, r.p), points: [[l, 0], [mid, 1], [r, 2]] };
  }
}

function headShoulders(b, sw) { // inverse: three lows, the middle one deepest
  const lows = sw.filter(s => s.t === 'L').slice(-3);
  if (lows.length < 3) return;
  const [l, h, r] = lows, span = r.i - l.i;
  if (span < 12 || span > 90 || !near(l.p, r.p, 0.05) || h.p > Math.min(l.p, r.p) * 0.97) return;
  const top = (a, z) => sw.filter(s => s.t === 'H' && s.i > a && s.i < z).sort((x, y) => y.p - x.p)[0];
  const n1 = top(l.i, h.i), n2 = top(h.i, r.i);
  if (!n1 || !n2 || !near(n1.p, n2.p, 0.07)) return;
  const level = Math.max(n1.p, n2.p), st = state(b, level, r.i);
  if (st) return { id: 'hs', state: st, level, floor: h.p, points: [[l, 0], [n1, 1], [h, 2], [n2, 3], [r, 4]] };
}

function cup(b) {
  const n = b.length - 1;
  let rim = null;
  for (let i = Math.max(5, n - 115); i <= n - 30; i++) if (!rim || b[i].high > rim.p) rim = { i, p: b[i].high };
  if (!rim) return;
  // Right rim: the highest point that leaves room for a handle of 3 to 20 bars.
  let right = null;
  for (let i = Math.max(rim.i + 20, n - 20); i <= n - 3; i++) if (!right || b[i].high > right.p) right = { i, p: b[i].high };
  if (!right || !near(right.p, rim.p, 0.05)) return;
  let low = null;
  for (let i = rim.i + 1; i < right.i; i++) if (!low || b[i].low < low.p) low = { i, p: b[i].low };
  const depth = 1 - low.p / rim.p, where = (low.i - rim.i) / (right.i - rim.i);
  if (depth < 0.1 || depth > 0.45 || where < 0.25 || where > 0.75) return;
  // A cup is round: the middle half of it should sit in the lower part of the range.
  const q = (right.i - rim.i) / 4, middle = b.slice(Math.round(rim.i + q), Math.round(right.i - q));
  if (middle.filter(x => x.close < rim.p * (1 - depth * 0.4)).length < middle.length * 0.7) return;
  let hand = null;
  for (let i = right.i + 1; i <= n; i++) if (!hand || b[i].low < hand.p) hand = { i, p: b[i].low };
  const dip = 1 - hand.p / right.p;
  if (dip < 0.015 || dip > depth * 0.5) return;
  const level = Math.max(rim.p, right.p), st = state(b, level, right.i);
  if (st) return { id: 'cup', state: st, level, floor: low.p, points: [[rim, 0], [low, 1], [right, 2], [hand, 3]] };
}

function flag(b) {
  const n = b.length - 1;
  for (let len = 4; len <= 12; len++) {
    const e = n - len, s = e - 10;
    if (s < 1) return;
    let top = { i: e, p: b[e].high }, base = { i: s, p: b[s].low };
    for (let i = s; i <= e; i++) { if (b[i].high > top.p) top = { i, p: b[i].high }; if (b[i].low < base.p) base = { i, p: b[i].low }; }
    if (top.i < e - 1 || base.i > top.i - 3 || top.p / base.p < 1.1) continue;
    const pull = b.slice(top.i + 1, n), lowest = Math.min(...pull.map(x => x.low));
    if (pull.length < 3 || lowest < top.p - (top.p - base.p) * 0.5 || Math.max(...pull.map(x => x.close)) > top.p) continue;
    const st = state(b, top.p, top.i), k = pull.findIndex(x => x.low === lowest) + top.i + 1;
    if (st) return { id: 'flag', state: st, level: top.p, floor: lowest, reach: top.p - base.p, points: [[base, 0], [top, 1], [{ i: k, p: lowest }, 2]] };
  }
}

function triangle(b, sw) { // flat ceiling, rising floor
  const r = sw.filter(s => s.i > b.length - 70), hi = r.filter(s => s.t === 'H').slice(-2), lo = r.filter(s => s.t === 'L').slice(-2);
  if (hi.length < 2 || lo.length < 2 || !near(hi[0].p, hi[1].p, 0.02) || lo[1].p / lo[0].p < 1.025) return;
  if (hi[1].i - hi[0].i < 8) return;
  const level = Math.max(hi[0].p, hi[1].p), st = state(b, level, hi[1].i);
  if (st && lo[1].p < level * 0.985) return { id: 'triangle', state: st, level, floor: lo[0].p, points: [[lo[0], 0], [hi[0], 1], [lo[1], 2], [hi[1], 3]].sort((x, y) => x[0].i - y[0].i) };
}

function breakout(b) {
  const n = b.length - 1, w = b.slice(n - 55, n);
  if (w.length < 55) return;
  let top = 0;
  w.forEach((x, i) => { if (x.high > w[top].high) top = i; });
  const level = w[top].high;
  if (b[n].close > level) return { id: 'breakout', state: 'confirmed', level, floor: Math.min(...w.slice(-20).map(x => x.low)), points: [[{ i: n - 55 + top, p: level }, 0], [{ i: n, p: b[n].close }, 1]] };
}

function candle(b) {
  const n = b.length - 1, x = b[n], y = b[n - 1], size = x.high - x.low;
  if (n < 10 || !size || b[n - 1].close > b[n - 6].close * 0.985) return; // needs a slide to reverse
  const body = Math.abs(x.close - x.open), one = i => [[{ i: n, p: i }, 0]];
  if (y.close < y.open && x.close > x.open && x.close >= y.open && x.open <= y.close) return { id: 'engulf', state: 'confirmed', level: x.close, floor: Math.min(x.low, y.low), points: one(x.low) };
  if (Math.min(x.open, x.close) - x.low > size * 0.6 && body < size * 0.3) return { id: 'hammer', state: 'confirmed', level: x.close, floor: x.low, points: one(x.low) };
}

function cross(b, all) { // 50-day average crossing the 200-day; needs the full history
  const n = all.length - 1;
  if (n < 206) return;
  const avg = (i, k) => { let s = 0; for (let j = i - k + 1; j <= i; j++) s += all[j].close; return s / k; };
  if (avg(n, 50) > avg(n, 200) && avg(n - 3, 50) <= avg(n - 3, 200)) {
    return { id: 'cross', state: 'confirmed', level: all[n].close, floor: avg(n, 200), points: [[{ i: b.length - 1, p: avg(n, 50) }, 0]] };
  }
}

// name, plain-English meaning and point labels, bullish then bearish
export const BOOK = {
  cup: [['Cup and handle', 'A slow, rounded recovery, then a short rest. Buyers have worked through the old sellers.', ['Left rim', 'Cup', 'Right rim', 'Handle']],
    ['Inverted cup and handle', 'A slow, rounded top, then a weak bounce. Sellers are taking over.', ['Left rim', 'Dome', 'Right rim', 'Handle']]],
  hs: [['Inverse head and shoulders', 'Three dips with the deepest in the middle. Each new push lower is running out of sellers.', ['Shoulder', 'Neck', 'Head', 'Neck', 'Shoulder']],
    ['Head and shoulders', 'Three peaks with the tallest in the middle. The last rally failed to make a new high.', ['Shoulder', 'Neck', 'Head', 'Neck', 'Shoulder']]],
  double: [['Double bottom', 'Price fell to the same floor twice and held. Buyers defended it both times.', ['Low 1', 'Neck', 'Low 2']],
    ['Double top', 'Price hit the same ceiling twice and failed. Sellers defended it both times.', ['Top 1', 'Neck', 'Top 2']]],
  flag: [['Bull flag', 'A sharp climb, then a small, orderly pullback. The pause is often followed by another leg.', ['Pole', 'Top', 'Flag']],
    ['Bear flag', 'A sharp drop, then a small, orderly bounce. The pause is often followed by another leg down.', ['Pole', 'Bottom', 'Flag']]],
  triangle: [['Ascending triangle', 'A flat ceiling with rising lows. Buyers pay more on every dip.', ['Low', 'Ceiling', 'Low', 'Ceiling']],
    ['Descending triangle', 'A flat floor with falling highs. Sellers accept less on every bounce.', ['High', 'Floor', 'High', 'Floor']]],
  breakout: [['55-day breakout', 'A close above every price of the last 55 sessions.', ['Old high', 'Breakout']],
    ['55-day breakdown', 'A close below every price of the last 55 sessions.', ['Old low', 'Breakdown']]],
  engulf: [['Bullish engulfing', 'After a slide, one green candle swallowed the red one before it.', ['Engulfing']],
    ['Bearish engulfing', 'After a climb, one red candle swallowed the green one before it.', ['Engulfing']]],
  hammer: [['Hammer', 'After a slide, sellers pushed hard and buyers took it all back by the close.', ['Hammer']],
    ['Shooting star', 'After a climb, buyers pushed hard and sellers took it all back by the close.', ['Star']]],
  cross: [['Golden cross', 'The 50-day average moved above the 200-day average.', ['Cross']],
    ['Death cross', 'The 50-day average moved below the 200-day average.', ['Cross']]],
};
export const WEIGHT = { cup: 5, hs: 5, double: 4, triangle: 4, flag: 4, breakout: 3, cross: 2, engulf: 2, hammer: 2 };

/** Patterns present at the last bar, strongest first. */
export function detect(all) {
  const off = Math.max(0, all.length - WINDOW), up = all.slice(off), out = [];
  for (const side of [1, -1]) {
    const b = side > 0 ? up : up.map(flip), sw = swings(b), full = side > 0 ? all : null;
    const found = [cup(b), headShoulders(b, sw), doubleBottom(b, sw), triangle(b, sw), flag(b), breakout(b), candle(b), cross(b, full ?? all.slice(-207).map(flip))];
    for (const f of found) {
      if (!f) continue;
      const price = p => (side > 0 ? p : 1 / p), level = price(f.level), floor = price(f.floor);
      const reach = Math.abs(level - (f.reach ? price(f.level - f.reach) : floor));
      const [name, meaning, labels] = BOOK[f.id][side > 0 ? 0 : 1];
      out.push({
        id: f.id, side, name, meaning, state: f.state, level, floor,
        // Measured move: the pattern's height projected from its breakout level.
        target: Math.max(level + side * reach, level * 0.4),
        points: f.points.map(([s, k]) => ({ date: b[s.i].date, p: price(s.p), label: labels[k] })),
      });
    }
  }
  return out.sort((a, b) => (b.state === 'confirmed') - (a.state === 'confirmed') || WEIGHT[b.id] - WEIGHT[a.id]);
}

/** Nearest price shelves: swing points that at least two swings share. */
export function levels(all) {
  const b = all.slice(-WINDOW), pts = swings(b).map(s => s.p).sort((x, y) => x - y), S = b.at(-1).close, groups = [];
  for (const p of pts) {
    const g = groups.at(-1);
    if (g && p / g[0] < 1.015) g.push(p); else groups.push([p]);
  }
  const shelf = groups.filter(g => g.length > 1).map(g => ({ p: g.reduce((a, x) => a + x, 0) / g.length, n: g.length }));
  return { support: shelf.filter(g => g.p < S).at(-1) ?? null, resistance: shelf.find(g => g.p > S) ?? null };
}
