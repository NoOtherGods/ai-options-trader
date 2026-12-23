// Pure maths: no network, no storage. All option values assume zero rates and
// trading-day time (252 a year) and volatility estimated from recent share prices.
import { addDay, isTradingDay, tradingDaysBetween } from './calendar.js';

export const TARGET = 0.30, STOP = 0.30;
export const INTRADAY = 0.75; // share of a day's variance that falls between open and close
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

function cdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const p = 0.3989422804 * Math.exp(-x * x / 2) * t *
    (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - p : p;
}

/** Black-Scholes value; `days` is trading days left, `call` a boolean. */
export function price(S, K, days, iv, call) {
  const s = iv * Math.sqrt(Math.max(days, 0) / 252);
  if (s < 1e-9) return Math.max(call ? S - K : K - S, 0);
  const d1 = Math.log(S / K) / s + s / 2, d2 = d1 - s;
  return call ? S * cdf(d1) - K * cdf(d2) : K * cdf(-d2) - S * cdf(-d1);
}

function ema(v, n) { const k = 2 / (n + 1); return v.reduce((e, x) => e + k * (x - e), v[0]); }

export function realizedVol(closes, n = 20) {
  const r = closes.slice(-n - 1).map((c, i, a) => i ? Math.log(c / a[i - 1]) : 0).slice(1);
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1) * 252);
}

/** Direction score from completed daily candles: -100 (bearish) to +100 (bullish). */
export function score(bars) {
  const b = bars.slice(-90), c = b.map(x => x.close), last = c.at(-1);
  const vol = realizedVol(c), day = vol / Math.sqrt(252) || 1e-6;
  const trend = Math.tanh((ema(c, 10) / ema(c, 30) - 1) / (day * 2));
  const move5 = last / c.at(-6) - 1;
  const momentum = Math.tanh(move5 / (day * Math.sqrt(5)));
  const w = b.slice(-20), hi = Math.max(...w.map(x => x.high)), lo = Math.min(...w.map(x => x.low));
  const range = hi > lo ? (last - lo) / (hi - lo) * 2 - 1 : 0;
  let up = 0, down = 0;
  for (let i = c.length - 14; i < c.length; i++) { const d = c[i] - c[i - 1]; d > 0 ? up += d : down -= d; }
  const rsi = up + down ? 100 * up / (up + down) : 50;
  // Strength helps until it is stretched, then the RSI vote fades out.
  const strength = Math.abs(rsi - 50) > 28 ? 0 : clamp((rsi - 50) / 20, -1, 1);
  return {
    score: Math.round(100 * (0.35 * trend + 0.25 * momentum + 0.25 * range + 0.15 * strength)),
    trend, momentum, range, strength, rsi, move5, vol,
  };
}

function rng(seed) { // mulberry32, so the same quote always gives the same odds
  return () => {
    seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/**
 * Odds for one session: buy at the ask, sell at the bid. The share price follows a
 * driftless walk at the option's assumed volatility, i.e. the signal gets no credit.
 */
export function odds({ S, K, days, iv, call, bid, ask, sessionLeft = 1, paths = 2500, stop = STOP }) {
  const steps = 78, dt = INTRADAY * sessionLeft / steps, sd = iv * Math.sqrt(dt / 252);
  const half = (ask - bid) / 2, r = rng(12345), best = [], ends = [];
  let ev = 0;
  for (let p = 0; p < paths; p++) {
    let x = S, top = -1, out = null, pnl = 0;
    for (let i = 1; i <= steps; i++) {
      const z = Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
      x *= Math.exp(sd * z - sd * sd / 2);
      pnl = Math.max(price(x, K, days - dt * i, iv, call) - half, 0) / ask - 1;
      if (pnl > top) top = pnl;
      if (out === null && pnl >= TARGET) out = TARGET;
      if (pnl <= -stop) { out ??= -stop; break; }
    }
    best.push(top); ends.push(out ?? pnl); ev += out ?? pnl;
  }
  const share = f => f.length / paths;
  return {
    hit: share(best.filter(b => b >= TARGET)),
    stopped: share(ends.filter(e => e <= -stop)),
    ev: ev / paths,
    curve: Array.from({ length: 20 }, (_, i) => (i + 1) * 5)
      .map(t => ({ t, p: share(best.filter(b => b >= t / 100)) })),
  };
}

/** Trading days of option life from the open of `date` (expiry day itself counts). */
export const life = (date, expiry) => tradingDaysBetween(date, expiry) + INTRADAY;

const friday = d => new Date(d + 'T12:00:00Z').getUTCDay() === 5;
const tradable = d => { while (!isTradingDay(d)) d = addDay(d, -1); return d; };

/** Last trading day of the first week that leaves at least two trading days: under a week, holidays aside. */
export function weeklyExpiry(date) {
  for (let d = addDay(date); ; d = addDay(d)) {
    if (friday(d) && tradingDaysBetween(date, d) >= 2) return tradable(d);
  }
}

/** The last weekly expiry within three weeks. */
export function swingExpiry(date) {
  let d = addDay(date, 21);
  while (!friday(d)) d = addDay(d, -1);
  return tradable(d);
}

/** Monthly expiry (third Friday) at least four weeks out, only for exceptional setups. */
export function monthlyExpiry(date) {
  for (let d = addDay(date, 28); ; d = addDay(d)) {
    if (friday(d) && +d.slice(8) > 14 && +d.slice(8) < 22) return tradable(d);
  }
}

/** Assumed option volatility: recent realised volatility plus the usual premium. */
export const assumedVol = realised => clamp(realised * 1.15, 0.08, 2);

/** Modelled quote for a contract, 2% either side of its theoretical value. */
export function modelQuote(S, K, days, iv, call) {
  const mid = price(S, K, days, iv, call);
  return { bid: Math.max(0, Math.round(mid * 98) / 100), ask: Math.max(0.01, Math.round(mid * 102) / 100) };
}

export function solveIv(mid, S, K, days, call) {
  let lo = 0.01, hi = 5;
  if (mid <= price(S, K, days, lo, call) || mid >= price(S, K, days, hi, call)) return null;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (price(S, K, days, m, call) < mid) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

const strikeNear = S => { const step = S >= 100 ? 5 : 1; return Math.round(S / step) * step; };

/** Exchange symbol for a contract, e.g. AMZN261231C00275000. */
export const occ = (sym, expiry, call, strike) => sym + expiry.slice(2).replaceAll('-', '') + (call ? 'C' : 'P') + String(Math.round(strike * 1000)).padStart(8, '0');

/** The nearest round strike in a weekly expiry, priced by the model, with odds for one session. */
export function modelContract(S, realised, call, date, sessionLeft = 1) {
  const strike = strikeNear(S), expiry = weeklyExpiry(date), iv = assumedVol(realised);
  const days = life(date, expiry) - INTRADAY * (1 - sessionLeft), q = modelQuote(S, strike, days, iv, call);
  return { strike, expiry, iv, days, ...q, odds: odds({ S, K: strike, days, iv, call, ...q, sessionLeft }) };
}

/** A call or put on a large pattern: what it pays if price reaches the pattern's target halfway to expiry. */
export function bigSwing(S, realised, p, date, expiry) {
  const call = p.side > 0, strike = strikeNear(S), iv = assumedVol(realised), days = life(date, expiry);
  const { ask } = modelQuote(S, strike, days, iv, call);
  return {
    call, strike, expiry, ask, move: p.target / S - 1,
    pays: modelQuote(p.target, strike, days / 2, iv, call).bid / ask - 1,
    // Chance a driftless price touches the target before expiry (reflection principle).
    reach: Math.min(1, 2 * cdf(-Math.abs(Math.log(p.target / S)) / (iv * Math.sqrt(days / 252)))),
  };
}

/**
 * Modelled result of buying at the first bar's open and holding through the last bar.
 * Option prices are modelled: at the money, 5 trading days left at entry, 2% cost each
 * way. Leaves at +30%, at -30% (or the open, if it gaps past the stop), or at the final
 * close. If one day touches both exits it counts as a stop, or as a win when `kind` is set.
 */
export function simulate(bars, realised, call, kind = false) {
  const K = bars[0].open, iv = assumedVol(realised), ask = price(K, K, 5, iv, call) * 1.02;
  const at = (x, d) => price(x, K, d, iv, call) * 0.98 / ask - 1, done = x => Math.round(Math.max(x, -1) * 1000) / 1000;
  let last = 0;
  for (let i = 0; i < bars.length; i++) {
    const { open, high, low, close } = bars[i], T = 5 - i;
    if (i) { const gap = at(open, T); if (gap <= -STOP) return done(gap); if (gap >= TARGET) return done(gap); }
    const hit = at(call ? high : low, T - INTRADAY / 2) >= TARGET;
    if (at(call ? low : high, T - INTRADAY / 2) <= -STOP) return hit && kind ? TARGET : -STOP;
    if (hit) return TARGET;
    last = at(close, T - INTRADAY);
  }
  return done(last);
}

/**
 * How one ticker's trade did on every day of the past year with a similar trend score:
 * same side, at least 60% as strong. All matches count, winners and losers alike.
 */
export function similarDays(bars, now, days = 250) {
  const rows = [];
  for (let i = Math.max(90, bars.length - days); i < bars.length; i++) {
    const s = score(bars.slice(i - 90, i));
    if (s.score * now > 0 && Math.abs(s.score) >= Math.abs(now) * 0.6) rows.push(simulate([bars[i]], s.vol, now > 0));
  }
  const n = rows.length;
  return { n, win: n ? rows.filter(p => p > 0).length / n : 0, avg: n ? rows.reduce((a, b) => a + b, 0) / n : 0 };
}
