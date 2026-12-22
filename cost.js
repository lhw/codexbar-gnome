// Pure parsing of `GET /cost` from `codexbar serve` into the summary rows and
// daily history the popup shows. No gi:// imports.

/**
 * @param {number} value
 * @param {string} currency ISO code.
 * @returns {string} e.g. "$0.04"
 */
export function formatMoney(value, currency = "USD") {
  const n = Number(value);
  if (!Number.isFinite(n)) return "-";
  const symbol = { USD: "$", EUR: "€", GBP: "£", JPY: "¥" }[currency];
  const abs = Math.abs(n);
  // Whole amounts read better without decimals; everything else keeps cents.
  const body = Number.isInteger(abs) ? String(abs) : abs.toFixed(2);
  const sign = n < 0 ? "-" : "";
  return symbol ? `${sign}${symbol}${body}` : `${sign}${body} ${currency}`;
}

/**
 * @param {number} value
 * @returns {string} e.g. "15K", "1.2M"
 */
export function formatTokens(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return "0";
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}K`;
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

const amount = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

/**
 * Parse the payload into per-provider cost. Only some providers support cost,
 * so the payload can mix entries and error objects. Entries with neither spend
 * nor tokens are dropped.
 *
 * @param {unknown} payload Parsed JSON from `GET /cost`.
 * @returns {Array<object>}
 */
export function parseCostPayload(payload) {
  return (Array.isArray(payload) ? payload : []).flatMap((entry) => {
    if (!entry || typeof entry !== "object" || !entry.provider || entry.error) return [];
    const cost = amount(entry.totals?.totalCost);
    const tokens = amount(entry.totals?.totalTokens);
    if (!cost && !tokens) return [];

    const daily = (Array.isArray(entry.daily) ? entry.daily : [])
      .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day?.date))
      .map((day) => ({ date: day.date, cost: amount(day.totalCost), tokens: amount(day.totalTokens) }))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-31);
    return [{
      id: String(entry.provider),
      // The period follows the server's setting, so never assume 30 days.
      periodLabel: typeof entry.historyLabel === "string" ? entry.historyLabel.slice(0, 80) : "",
      cost,
      tokens,
      currency: entry.currencyCode || "USD",
      todayCost: amount(entry.sessionCostUSD),
      todayTokens: amount(entry.sessionTokens),
      daily,
    }];
  });
}
