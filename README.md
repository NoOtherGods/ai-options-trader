# First Bell

One options trade per US market day, with its odds of gaining 30% and a public record of every result.
Runs on Cloudflare Workers: a cron every 5 minutes drives one Durable Object that scans, enters, tracks and settles the trade.

- `src/engine.js`: signal, pricing, odds, contract choice, historical replay (pure functions)
- `src/calendar.js`: NYSE sessions. **Holiday lists run through 2027; extend them yearly.**
- `src/worker.js`: share prices from Yahoo Finance, trade lifecycle, `/api/state`
- `public/index.html`: the site

`npm test` runs the engine tests; `npm run deploy` publishes.

30% is each trade's profit target, not an expected return. All option prices are modelled from real share prices; there is no option quote feed yet.
Earnings and news are not checked. Education only, not financial advice.
