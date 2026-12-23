// Unusual options activity from Alpaca's free data: contracts that traded far more
// than their open interest, for serious money. The feed doesn't say who was buying,
// so a flag means "big, new interest in calls (or puts)", not a known bet.

const MIN_VOLUME = 500, MIN_RATIO = 3, MIN_PREMIUM = 250_000, FLAG_TOTAL = 1_000_000, FLAG_SHARE = 0.7;
const FUND_SCALE = 5; // index funds trade so much that the money bars are five times higher

/**
 * contracts: [{ call, strike, expiry, volume, oi, price }] for one ticker and session.
 * Research finds the signal mostly in out-of-the-money calls close to expiry, so only that
 * money counts towards a strong flag, and puts need twice as much of it.
 */
export function findWhales(contracts, S, today, fund = false) {
  const k = fund ? FUND_SCALE : 1;
  const top = contracts
    .filter(c => c.volume >= MIN_VOLUME && c.volume >= MIN_RATIO * Math.max(c.oi, 1))
    .map(c => ({ ...c, premium: c.volume * c.price * 100 }))
    .filter(c => c.premium >= MIN_PREMIUM * k).sort((a, b) => b.premium - a.premium);
  const sum = call => top.filter(c => c.call === call).reduce((s, c) => s + c.premium, 0);
  const calls = sum(true), puts = sum(false), total = calls + puts;
  const side = total < FLAG_TOTAL * k ? 0 : calls / total >= FLAG_SHARE ? 1 : puts / total >= FLAG_SHARE ? -1 : 0;
  const days = c => (Date.parse(c.expiry) - Date.parse(today)) / 864e5;
  const prime = top.filter(c => c.call === side > 0 && (c.call ? c.strike > S : c.strike < S) && days(c) > 0 && days(c) <= 14).reduce((s, c) => s + c.premium, 0);
  const strong = !!side && prime >= FLAG_TOTAL * k * (side > 0 ? 1 : 2);
  return { side, strong, prime, calls, puts, count: top.length, top: top.slice(0, 5) };
}

async function pages(url, headers, field, max) {
  const out = [];
  for (let token = '', i = 0; i < max; i++) {
    const r = await fetch(url + (token && `&page_token=${encodeURIComponent(token)}`), { headers, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`Alpaca returned ${r.status}`);
    const b = await r.json(), v = b[field] ?? {};
    out.push(...(Array.isArray(v) ? v : Object.entries(v)));
    if (!(token = b.next_page_token)) break;
  }
  return out;
}

/** Reads one ticker's near-dated chain. Uses at most five requests. */
export async function readFlow(sym, S, today, key, secret, fund) {
  const headers = { 'apca-api-key-id': key, 'apca-api-secret-key': secret };
  const until = new Date(Date.parse(today + 'T12:00:00Z') + 21 * 864e5).toISOString().slice(0, 10), w = fund ? 0.04 : 0.12;
  const range = `expiration_date_gte=${today}&expiration_date_lte=${until}&strike_price_gte=${(S * (1 - w)).toFixed(0)}&strike_price_lte=${(S * (1 + w)).toFixed(0)}&limit=1000`;
  const [snaps, list] = await Promise.all([
    pages(`https://data.alpaca.markets/v1beta1/options/snapshots/${sym}?feed=indicative&${range}`, headers, 'snapshots', 3),
    pages(`https://paper-api.alpaca.markets/v2/options/contracts?underlying_symbols=${sym}&${range}`, headers, 'option_contracts', 2),
  ]);
  const info = new Map(list.map(c => [c.symbol, c]));
  // A contract's daily bar is from the last day it traded, so keep only the newest session.
  const day = snaps.reduce((m, [, s]) => (s.dailyBar?.t > m ? s.dailyBar.t : m), '').slice(0, 10);
  const contracts = snaps.filter(([id, s]) => s.dailyBar?.t?.startsWith(day) && info.get(id)?.open_interest != null).map(([id, s]) => {
    const c = info.get(id);
    return { call: c.type === 'call', strike: +c.strike_price, expiry: c.expiration_date, volume: s.dailyBar.v, oi: +c.open_interest, price: s.dailyBar.vw ?? s.dailyBar.c };
  });
  return { day, seen: contracts.length, ...findWhales(contracts, S, today, fund) };
}
