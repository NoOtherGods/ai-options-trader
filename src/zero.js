// 0 and 1 day ideas for SPY and QQQ, from 5-minute bars: a break of the first 30 minutes'
// range, on the same side of the volume-weighted average price (VWAP).
import { assumedVol, price, modelQuote, life, INTRADAY } from './engine.js';
import { OPEN, addDay, isTradingDay } from './calendar.js';

export const ZERO = ['SPY', 'QQQ'];
export const RANGE_END = OPEN + 30, LAST_HOUR = 60; // no same-day ideas in the last hour

/** bars: today's completed 5-minute bars [{ min, high, low, close, volume }]. side is 0 while there is no setup. */
export function setup(bars) {
  const first = bars.filter(b => b.min < RANGE_END);
  if (!first.length || bars.at(-1).min < RANGE_END) return null;
  const high = Math.max(...first.map(b => b.high)), low = Math.min(...first.map(b => b.low));
  let pv = 0, v = 0;
  for (const b of bars) { pv += (b.high + b.low + b.close) / 3 * b.volume; v += b.volume; }
  const last = bars.at(-1).close, vwap = v ? pv / v : last;
  return { high, low, vwap, last, side: last > high && last > vwap ? 1 : last < low && last < vwap ? -1 : 0 };
}

export function nextSession(date) {
  do date = addDay(date); while (!isTradingDay(date));
  return date;
}

/** A call and a put at the nearest $1 strike, for today's expiry and the next one. */
export function contracts(S, realised, sess) {
  const left = sess.today && sess.min > OPEN ? Math.max(0, (sess.close - sess.min) / (sess.close - OPEN)) : 1, iv = assumedVol(realised), strike = Math.round(S), out = [];
  for (const [dte, expiry] of [[0, sess.date], [1, nextSession(sess.date)]]) {
    if (left * (sess.close - OPEN) < LAST_HOUR) continue;
    const days = life(sess.date, expiry) - INTRADAY * (1 - left);
    for (const call of [true, false]) {
      out.push({ dte, expiry, call, strike, ask: modelQuote(S, strike, days, iv, call).ask });
    }
  }
  return out;
}

/** Result of taking a day's first setup: sold at +50% or at the close. Prices are modelled, 2% cost each way. */
export function replay(bars, realised, close, dte, target = 0.5) {
  const iv = assumedVol(realised), left = m => Math.max(0, (close - m) / (close - OPEN)) * INTRADAY + dte;
  for (let i = 0; i < bars.length; i++) {
    const at = bars[i].min + 5; // a bar is known once it has finished
    if (at <= RANGE_END || at > close - LAST_HOUR) continue;
    const s = setup(bars.slice(0, i + 1));
    if (!s?.side) continue;
    const S = bars[i].close, K = Math.round(S), call = s.side > 0, ask = price(S, K, left(at), iv, call) * 1.02;
    const pnl = (x, m) => Math.max(-1, price(x, K, Math.max(left(m), 1e-4), iv, call) * 0.98 / ask - 1);
    for (const b of bars.slice(i + 1)) if (pnl(call ? b.high : b.low, b.min + 5) >= target) return { call, pnl: target };
    return { call, pnl: pnl(bars.at(-1).close, close) };
  }
  return null;
}
