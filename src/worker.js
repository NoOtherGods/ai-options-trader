import { DurableObject } from 'cloudflare:workers';
import page from '../public/index.html';
import { session, et, OPEN } from './calendar.js';
import { score, modelContract, modelQuote, replay, similarDays, odds, life, TARGET, STOP, INTRADAY } from './engine.js';

const UNIVERSE = ['SPY', 'QQQ', 'IWM', 'NVDA', 'TSLA', 'AAPL', 'AMD', 'META', 'AMZN', 'MSFT', 'GOOGL', 'PLTR'];
const IDEAS = 10;
const VERSION = 2;       // bump to rebuild an early look after changing how picks are made
const LOCK = 8 * 60;      // 8:00 ET: the morning pick is fixed
const ENTER = OPEN + 5;   // 9:35 ET: enter once the opening rush settles
const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

/** Latest share price and two years of daily candles. */
async function market(sym) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=2y&interval=1d`, {
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; first-bell)', accept: 'application/json' }, signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`Price feed returned ${r.status}`);
  const { meta, timestamp, indicators } = (await r.json()).chart.result[0], q = indicators.quote[0];
  const bars = timestamp.map((t, i) => ({ date: et(t * 1000).date, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i] }))
    .filter(b => b.open > 0 && b.high > 0 && b.low > 0 && b.close > 0).slice(-420);
  return { S: meta.regularMarketPrice, at: meta.regularMarketTime * 1000, bars };
}

const pct = x => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;
function plainThesis(p) {
  const s = p.signal, side = p.call ? 'upward' : 'downward';
  return `${p.sym} has the strongest ${side} reading of the ${UNIVERSE.length} names scanned, at ${s.score} on a scale of -100 to 100. ` +
    `It moved ${pct(s.move5)} over the last five sessions and its 14-day RSI is ${Math.round(s.rsi)}. ` +
    `The trade fails if that move stalls or reverses before the close.`;
}

export class Desk extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.db = ctx.storage; this.busy = null; }

  /** Runs at most one update at a time; concurrent callers share it. */
  tick() { return this.busy ??= this.update().finally(() => { this.busy = null; }); }

  async state() {
    const sess = session(Date.now());
    let pick = await this.db.get('pick');
    const failed = await this.db.get('failed');
    const outdated = pick?.date !== sess.date || (pick.status === 'preview' && pick.version !== VERSION);
    if (outdated && !(failed && Date.now() - failed.at < 120000)) {
      // A closing trade must be settled by the schedule before it is replaced.
      await this.tick().catch(() => {});
      pick = await this.db.get('pick');
    }
    const log = [...(await this.db.list({ prefix: 'log:', reverse: true, limit: 60 })).values()];
    return { now: Date.now(), session: sess, pick: pick ?? null, replay: await this.db.get('replay') ?? null, log, error: (await this.db.get('failed'))?.message ?? null };
  }

  async update() {
    try {
      const now = Date.now(), sess = session(now);
      let pick = await this.db.get('pick');
      if (pick?.status === 'open' && pick.date !== sess.date) await this.settleStale(pick);
      if (pick?.date !== sess.date) pick = await this.scan(sess, now);
      else if (pick.status === 'preview' && (pick.version !== VERSION || (sess.today && sess.min >= LOCK))) pick = await this.scan(sess, now);
      if (pick.status === 'planned' && sess.today && sess.min >= ENTER) await this.enter(pick, sess, now);
      else if (pick.status === 'open') await this.mark(pick, sess, now);
      await this.db.delete('failed');
    } catch (e) {
      console.error(e.stack);
      await this.db.put('failed', { at: Date.now(), message: e.message });
      throw e;
    }
  }

  async scan(sess, now) {
    const board = [], history = {}, errors = [];
    for (const sym of UNIVERSE) {
      try {
        const { S, at, bars } = await market(sym), done = bars.filter(b => b.date < sess.date);
        history[sym] = done;
        board.push({ sym, S, at, ...score(done) });
      } catch (e) { errors.push(`${sym}: ${e.message}`); }
    }
    if (board.length < IDEAS) throw new Error(`Market data unavailable (${errors[0]})`);
    board.sort((a, b) => Math.abs(b.score) - Math.abs(a.score));

    const sessionLeft = sess.today && sess.min > OPEN ? Math.max(0.1, (sess.close - sess.min) / (sess.close - OPEN)) : 1;
    const ideas = board.slice(0, IDEAS).map(row => {
      const call = row.score >= 0;
      return { sym: row.sym, call, ...modelContract(row.S, row.vol, call, sess.date, sessionLeft), past: similarDays(history[row.sym], row.score) };
    });
    const top = board[0];
    const pick = {
      ...ideas[0], version: VERSION, date: sess.date, made: now, quoteAt: top.at, spot: top.S, signal: top,
      status: sess.today && sess.min >= LOCK ? 'planned' : 'preview', marks: [],
    };
    pick.ideas = ideas;
    pick.board = board.map(({ sym, score, move5 }) => ({ sym, score, move5 }));
    Object.assign(pick, await this.write(pick));
    await this.db.put('replay', replay(history));
    await this.db.put('pick', pick);
    return pick;
  }

  /** The language model explains the pick; it never chooses it or supplies numbers. */
  async write(p) {
    const fallback = { thesis: plainThesis(p), author: 'rules' };
    if (!this.env.AI) return fallback;
    try {
      const facts = {
        why: `${p.sym} has the strongest ${p.call ? 'bullish' : 'bearish'} score of ${UNIVERSE.length} names, ${p.signal.score} on a scale from -100 to 100. Its shares moved ${pct(p.signal.move5)} in five sessions and its RSI is ${Math.round(p.signal.rsi)}.`,
        needs: `${p.sym} shares must ${p.call ? 'rise' : 'fall'} quickly during the session. The estimated chance of a 30% option gain is ${Math.round(p.odds.hit * 100)}%.`,
        breaks: `If the shares ${p.call ? 'fall or go nowhere' : 'rise or go nowhere'}, the option loses value, and the trade exits at a 30% loss or at the close.`,
      };
      const r = await this.env.AI.run(MODEL, {
        max_tokens: 220, temperature: 0.4,
        messages: [
          { role: 'system', content: 'Rewrite the three facts as exactly 3 short, lively, plain sentences for a beginner, in the order why, needs, breaks. Keep every meaning unchanged and add nothing: no news, no strike price, no expiry, no advice, no promises. Start with the ticker. No markdown.' },
          { role: 'user', content: JSON.stringify(facts) },
        ],
      });
      const text = String(r.response ?? r.choices?.[0]?.message?.content ?? '').trim();
      const known = new Set((JSON.stringify(facts) + ' 5').match(/\d+(\.\d+)?/g).map(Number));
      const invented = (text.match(/\d+(\.\d+)?/g) ?? []).some(n => !known.has(+n));
      return text.length > 60 && text.length < 900 && !invented ? { thesis: text, author: 'ai' } : fallback;
    } catch (e) { console.warn('ai', e.message); return fallback; }
  }

  /** Real share price, modelled option quote at the volatility fixed when the trade was picked. */
  async quote(p, sess) {
    const { S, at } = await market(p.sym);
    const left = Math.max(0, (sess.close - sess.min) / (sess.close - OPEN));
    const days = life(p.date, p.expiry) - INTRADAY * (1 - left);
    return { S, at, left, days, ...modelQuote(S, p.strike, days, p.iv, p.call) };
  }

  async enter(p, sess, now) {
    if (sess.min > sess.close - 60) { p.status = 'missed'; return this.close(p, null, now); }
    const { S, at, left, days, bid, ask } = await this.quote(p, sess);
    if (at < sess.openAt) return; // no trade yet today
    p.odds = odds({ S, K: p.strike, days, iv: p.iv, call: p.call, bid, ask, sessionLeft: left, paths: 4000 });
    Object.assign(p, { status: 'open', bid, ask, spot: S, quoteAt: at, entry: ask, entered: now });
    p.marks.push({ at, bid, pnl: bid / ask - 1 });
    await this.db.put('pick', p);
  }

  async mark(p, sess, now) {
    const { S, at, bid, ask } = await this.quote(p, sess), pnl = bid / p.entry - 1;
    if (at > p.marks.at(-1).at) p.marks.push({ at, bid, pnl });
    Object.assign(p, { bid, ask, spot: S, quoteAt: at });
    // A target is a resting limit order, so it fills at the limit; a stop fills at whatever is bid.
    if (pnl >= TARGET) return this.close(p, TARGET, now, 'target');
    if (pnl <= -STOP) return this.close(p, pnl, now, 'stop');
    if (sess.min >= sess.close) return this.close(p, pnl, now, 'time');
    await this.db.put('pick', p);
  }

  settleStale(p) { return this.close(p, p.marks.at(-1).pnl, Date.now(), 'time'); }

  async close(p, pnl, now, reason) {
    if (pnl !== null) p.status = 'closed';
    Object.assign(p, { pnl, reason, closed: now });
    await this.db.put('pick', p);
    if (pnl !== null) await this.db.put(`log:${p.date}`, { date: p.date, sym: p.sym, call: p.call, strike: p.strike, expiry: p.expiry, entry: p.entry, pnl, reason, odds: p.odds.hit });
  }
}

const desk = env => env.DESK.get(env.DESK.idFromName('main'));

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname === '/api/state' && req.method === 'GET') {
      return Response.json(await desk(env).state(), { headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
    }
    if (pathname === '/') return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' } });
    return new Response('Not found', { status: 404 });
  },
  async scheduled(_event, env) { await desk(env).tick(); },
};
