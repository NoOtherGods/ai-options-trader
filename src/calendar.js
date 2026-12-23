// NYSE calendar. Extend these lists each year.
const HOLIDAYS = new Set([
  '2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31',
  '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
]);
const EARLY_CLOSE = new Set(['2026-12-24', '2027-11-26']);

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** New York date (YYYY-MM-DD) and minutes since midnight. */
export function et(ms) {
  const p = Object.fromEntries(fmt.formatToParts(ms).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
}

export const OPEN = 9 * 60 + 30;
export const closeMin = date => (EARLY_CLOSE.has(date) ? 13 : 16) * 60;

export function isTradingDay(date) {
  const d = new Date(date + 'T12:00:00Z').getUTCDay();
  return d > 0 && d < 6 && !HOLIDAYS.has(date);
}

export function addDay(date, n = 1) {
  return new Date(Date.parse(date + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
}

/** Trading days after `from`, up to and including `to`. */
export function tradingDaysBetween(from, to) {
  let n = 0;
  for (let d = addDay(from); d <= to; d = addDay(d)) if (isTradingDay(d)) n++;
  return n;
}

/** Epoch ms of a New York wall-clock minute on a date. */
export function etToMs(date, min) {
  const guess = Date.parse(date + 'T00:00:00Z') + min * 6e4;
  for (const off of [4, 5]) {
    const t = guess + off * 36e5, e = et(t);
    if (e.date === date && e.min === min) return t;
  }
  return guess + 5 * 36e5;
}

/** The session a visitor cares about now: today's until it closes, then the next one. */
export function session(ms) {
  const now = et(ms);
  let date = now.date;
  if (!isTradingDay(date) || now.min >= closeMin(date) + 10) {
    do date = addDay(date); while (!isTradingDay(date));
  }
  const close = closeMin(date);
  const today = date === now.date;
  return {
    date, today, min: today ? now.min : -1, close,
    openAt: etToMs(date, OPEN), closeAt: etToMs(date, close),
    phase: !today || now.min < OPEN ? 'before' : now.min < close ? 'open' : 'closed',
  };
}
