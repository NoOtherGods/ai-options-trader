// The bar for a buy signal: all NEED chart checks must pass. Unknown (`null`) is not a pass.
// Big money is a bonus: it ranks names higher but is never required.
import { WEIGHT } from './patterns.js';

export const MAX_GAP = 0.06, MIN_TREND = 40;
export const CHECKS = [
  ['pattern', 'Pattern', 'Confirmed chart pattern'],
  ['trend', 'Trend', 'Strong trend the same way'],
  ['clean', 'Clean', 'No pattern pointing the other way'],
  ['earnings', 'Report', 'No earnings before expiry'],
  ['big', 'Bonus', 'Bonus: heavy trading in this direction, a sign of big money'],
];
export const NEED = CHECKS.length - 1;

/** row: { sig, patterns, flow, surge, earn, fund }, c: the contract with `quote` { bid, ask } or null. */
export function checklist(row, side, c) {
  const lead = row.patterns.find(p => p.side === side && p.state === 'confirmed' && WEIGHT[p.id] >= 3);
  const q = c.quote, gap = q ? (q.ask - q.bid) / ((q.ask + q.bid) / 2) : null;
  const ok = {
    pattern: !!lead,
    trend: row.sig.score * side >= MIN_TREND,
    clean: row.patterns.every(p => p.side === side),
    earnings: row.fund ? true : row.earn ? row.earn > c.expiry : null,
    big: (row.flow?.side === side && row.flow.strong) || (row.surge >= 1.5 && row.sig.move1 * side > 0),
  };
  const passed = CHECKS.slice(0, NEED).filter(([k]) => ok[k]).length, wide = gap !== null && gap > MAX_GAP;
  return { ok, passed, wide, all: passed === NEED && !wide, lead: lead ?? null };
}
