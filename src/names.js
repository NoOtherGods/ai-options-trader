export const NAMES = {
  SPY: 'S&P 500 fund', QQQ: 'Nasdaq 100 fund', IWM: 'Russell 2000 fund', NVDA: 'Nvidia', TSLA: 'Tesla', AAPL: 'Apple',
  AMD: 'AMD', META: 'Meta', AMZN: 'Amazon', MSFT: 'Microsoft', GOOGL: 'Alphabet', PLTR: 'Palantir',
};
export const FUNDS = new Set(['SPY', 'QQQ', 'IWM']);

// Expected report dates from Financial Modeling Prep, checked 2026-12-23. Companies can
// move them. Refresh this list every quarter; a past date shows as unknown on the site.
export const EARNINGS = {
  META: '2027-01-27', TSLA: '2027-01-27', MSFT: '2027-01-27', PLTR: '2027-02-01', AMD: '2027-02-02',
  GOOGL: '2027-02-03', AAPL: '2027-02-04', AMZN: '2027-02-04', NVDA: '2027-02-24',
};
