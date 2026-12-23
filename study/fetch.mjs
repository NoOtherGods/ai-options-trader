// Downloads ten years of daily candles. Usage: node study/fetch.mjs <output.json>
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
const run = promisify(execFile), out = process.argv[2];
export const TICKERS = `SPY QQQ IWM DIA XLF XLE XLK XLV XLI XLP XLU GLD SLV TLT EEM
AAPL MSFT NVDA AMZN META GOOGL TSLA AMD AVGO INTC QCOM MU TXN AMAT LRCX ADI MRVL ON CSCO ORCL IBM CRM ADBE INTU NOW SNOW PLTR PANW CRWD NET SHOP SQ PYPL UBER ABNB DASH ROKU ZM DOCU TWLO OKTA DDOG
NFLX DIS CMCSA T VZ TMUS WBD EA SPOT PINS SNAP
JPM BAC WFC C GS MS SCHW AXP V MA COF BLK USB PNC AIG MET
UNH JNJ PFE MRK ABBV LLY BMY AMGN GILD CVS MRNA BIIB REGN VRTX MDT ABT TMO ISRG
XOM CVX COP OXY SLB HAL DVN EOG MPC VLO
WMT TGT COST HD LOW NKE SBUX MCD CMG LULU TJX DG DLTR BBY EBAY ETSY KO PEP PG CL KHC MO PM KR
BA CAT DE GE HON LMT RTX UPS FDX UNP DAL UAL AAL LUV CCL RCL MAR GM F
FCX NEM AA X CLF DOW NUE NEE DUK SO PLUG FSLR ENPH COIN RIVN LCID BABA JD NIO`.split(/\s+/);
const H = {}, failed = [], queue = [...TICKERS];
async function worker() {
  for (let s; (s = queue.shift());) {
    try {
      const { stdout } = await run('curl', ['-sS', '-m', '25', '-A', 'Mozilla/5.0 (compatible; first-bell)', `https://query1.finance.yahoo.com/v8/finance/chart/${s}?range=10y&interval=1d`], { maxBuffer: 1e8 });
      const r = JSON.parse(stdout).chart.result[0], q = r.indicators.quote[0];
      const b = r.timestamp.map((t, i) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] ?? 0 })).filter(x => x.open > 0 && x.high > 0 && x.low > 0 && x.close > 0);
      if (b.length < 500 || b.at(-1).date < '2026-12-01') throw new Error(`${b.length} bars to ${b.at(-1)?.date}`);
      H[s] = b;
    } catch (e) { failed.push(`${s}: ${e.message.slice(0, 80)}`); }
  }
}
await Promise.all(Array.from({ length: 5 }, worker));
fs.writeFileSync(out, JSON.stringify(H));
console.log(Object.keys(H).length, 'loaded;', failed.length, 'failed', failed);
