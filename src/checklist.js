// The bar for recommending anything: every check must pass. `null` means unknown, which is not a pass.
import { WEIGHT } from './patterns.js';

export const MAX_GAP = 0.06, MIN_TREND = 40;
export const CHECKS = [
  ['whale', 'Whales', 'Strong whale flag on this side'],
  ['pattern', 'Pattern', 'Confirmed chart pattern'],
  ['trend', 'Trend', 'Strong trend the same way'],
  ['clean', 'Clean', 'No pattern pointing the other way'],
  ['earnings', 'Report', 'No earnings before expiry'],
  ['price', 'Price', 'Real option price with a small bid-ask gap'],
];

/** row: { sig, patterns, flow, earn, fund }, c: the contract with `quote` { bid, ask } or null. */
export function checklist(row, side, c) {
  const lead = row.patterns.find(p => p.side === side && p.state === 'confirmed' && WEIGHT[p.id] >= 3);
  const q = c.quote, gap = q ? (q.ask - q.bid) / ((q.ask + q.bid) / 2) : null;
  const ok = {
    whale: row.flow ? row.flow.side === side && row.flow.strong : null,
    pattern: !!lead,
    trend: row.sig.score * side >= MIN_TREND,
    clean: row.patterns.every(p => p.side === side),
    earnings: row.fund ? true : row.earn ? row.earn > c.expiry : null,
    price: gap === null ? null : gap <= MAX_GAP,
  };
  const passed = Object.values(ok).filter(x => x === true).length;
  return { ok, passed, all: passed === CHECKS.length, lead: lead ?? null };
}
