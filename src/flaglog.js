// Did whale flags work? Every session, all names are recorded after the open with an
// at-the-money call and put. Later prices are filled in at the 1st, 5th and 10th close.
// Flagged names are compared with unflagged names from the same day and side.
export const HORIZONS = [1, 5, 10];

const mean = v => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);

/** days: [{ names: { SYM: { side, strong, S, call: { ask }, put: { ask }, out: { 1: { S, call, put } } } } }] */
export function flagStats(days) {
  return HORIZONS.map(h => {
    const rows = [];
    for (const { names } of days) {
      const list = Object.values(names).filter(n => n.out?.[h]);
      for (const f of list.filter(n => n.strong)) {
        const leg = f.side > 0 ? 'call' : 'put', stock = n => f.side * (n.out[h].S / n.S - 1);
        const option = n => (n[leg] && n.out[h][leg] != null ? n.out[h][leg] / n[leg].ask - 1 : null);
        const others = list.filter(n => !n.side), known = others.map(option).filter(x => x !== null);
        if (others.length) rows.push({ stock: stock(f), otherStock: mean(others.map(stock)), option: known.length ? option(f) : null, otherOption: mean(known) });
      }
    }
    const paired = rows.filter(r => r.option !== null);
    return { h, n: rows.length, stock: mean(rows.map(r => r.stock)), otherStock: mean(rows.map(r => r.otherStock)), options: paired.length, option: mean(paired.map(r => r.option)), otherOption: mean(paired.map(r => r.otherOption)) };
  });
}
