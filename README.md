# First Bell

Recommends a call or put only when a name passes all four chart checks, and keeps a public record of every result.
Live at https://firstbelltrades.pages.dev, a Cloudflare Pages address that forwards to the `first-bell` Worker (`pages/worker.js`): a cron every 5 minutes drives one Durable Object.

- `src/patterns.js`: chart patterns (cup and handle, head and shoulders, double tops and bottoms, flags, triangles, breakouts, crosses, candles) and support/resistance
- `src/checklist.js`: the four required chart checks, plus a bonus for heavy volume or a whale flag
- `src/flaglog.js`: compares flagged names with unflagged ones after 1, 5 and 10 closes
- `study/live.mjs`: compares morning signals with midday ones from live prices; midday did worse
- `src/me.js`: a visitor's own trades, plan, budget and up-or-down calls, stored under a random id kept in their browser
- `src/zero.js`: SPY and QQQ 0 to 1 day ideas; `study/zero.mjs` replays the rule and writes `src/zerotest.js`
- `src/lab.js`: backtests five chart rules; "agree" is the chart half of the checklist
- `src/engine.js`: trend score, option pricing, odds, contracts, trade simulation
- `src/flow.js`: unusual options activity ("whale flags")
- `src/worker.js`: data, daily pick, paper entry and exit, AI wording and chat, alerts, API
- `src/calendar.js`: NYSE sessions. **Holiday lists run through 2027.**
- `src/names.js`: tickers and expected earnings dates. **Refresh the dates every quarter.**

`npm test` runs the tests; `npm run deploy` publishes.

## Optional: real option prices and whale flags

Add two Worker secrets, `ALPACA_KEY` and `ALPACA_SECRET`, from a free Alpaca paper-trading account.
Without them option prices are modelled and heavy share volume stands in for whale flags.
The Alpaca code has only been tested against fake responses.

## The study

`study/study.mjs` tested pattern, contract and exit combinations on 169 stocks, with the newest 20% of dates held back for one exam.
Nothing passed; see `study/result.json`. Those exam dates are now used up: a new study needs dates after 2026-12-22.

## Limits

Trades sell at +50% or at the close, with no stop, so one can lose everything. 50% is the target, not an expected return: every rule in the lab lost money on average.
Free-plan caps: 80 AI chats a day, 20 push alerts a morning. Education only, not financial advice.
