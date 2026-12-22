// Pure parsing of `GET /usage` from `codexbar serve` into the shape the UI
// renders. The rows are the same as `codexbar usage --format json`.
// No gi:// imports, so it unit-tests headless with gjs or node.

/**
 * Provider id (as the server spells it) to display name.
 */
export const PROVIDER_NAMES = {
  codex: "Codex",
  openai: "OpenAI",
  azureopenai: "Azure OpenAI",
  claude: "Claude",
  clinepass: "Cline Pass",
  cursor: "Cursor",
  opencode: "OpenCode",
  opencodego: "OpenCode Go",
  alibaba: "Alibaba",
  alibabatokenplan: "Alibaba Token Plan",
  qwencloud: "Qwen Cloud",
  factory: "Factory",
  fireworks: "Fireworks",
  gemini: "Gemini",
  antigravity: "Antigravity",
  copilot: "Copilot",
  devin: "Devin",
  zai: "Z.ai",
  minimax: "MiniMax",
  manus: "Manus",
  kimi: "Kimi",
  kilo: "Kilo",
  kiro: "Kiro",
  vertexai: "Vertex AI",
  augment: "Augment",
  jetbrains: "JetBrains",
  moonshot: "Moonshot",
  amp: "Amp",
  t3chat: "T3 Chat",
  langdock: "LangDock",
  ollama: "Ollama",
  synthetic: "Synthetic",
  openrouter: "OpenRouter",
  elevenlabs: "ElevenLabs",
  warp: "Warp",
  windsurf: "Windsurf",
  zed: "Zed",
  perplexity: "Perplexity",
  mimo: "MiMo",
  doubao: "Doubao",
  sakana: "Sakana",
  abacus: "Abacus",
  mistral: "Mistral",
  deepseek: "DeepSeek",
  deepinfra: "DeepInfra",
  codebuff: "Codebuff",
  venice: "Venice",
  commandcode: "CommandCode",
  qoder: "Qoder",
  stepfun: "StepFun",
  bedrock: "Bedrock",
  grok: "Grok",
  groq: "Groq",
  litellm: "LiteLLM",
  poe: "Poe",
  muse: "Muse",
  coderabbit: "CodeRabbit",
  replicate: "Replicate",
  huggingface: "HuggingFace",
  raycast: "Raycast",
  pi: "Pi",
  v0: "v0",
};

/** Positional window keys the server emits. Order is display order. */
const WINDOW_KEYS = ["primary", "secondary", "tertiary", "quaternary"];

// macOS calls the 5-hour window "Session". Everything else passes through, so
// "Weekly" and "Monthly" from the server read as the macOS app shows them.
const SESSION_LABELS = new Set(["5-hour", "5 hour", "5h", "session"]);

/**
 * @param {string} raw Label as the server sent it.
 * @returns {string}
 */
function displayLabel(raw) {
  if (!raw) return "Usage";
  return SESSION_LABELS.has(raw.toLowerCase()) ? "Session" : raw;
}

/**
 * @param {unknown} value
 * @returns {number|null} Clamped whole percent, or null if not a number.
 */
function percent(value) {
  // Number(null) is 0, which would show an unknown reading as unused.
  if (value === null || value === undefined) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(100, Math.max(0, Math.round(n)));
}

/**
 * A window is a spend meter only if the server says how long it lasts or when it
 * resets. Balance windows (DeepSeek, OpenRouter) have neither, and must not be
 * drawn as a 0% bar.
 */
function isMeterWindow(win) {
  if (!win || typeof win !== "object") return false;
  return Boolean(win.windowMinutes || win.windowSeconds || win.resetsAt);
}

function parseDetails(details) {
  if (!Array.isArray(details)) return [];
  return details.slice(0, 8).flatMap((section) => {
    if (!section || typeof section !== "object") return [];
    const rows = (Array.isArray(section.rows) ? section.rows : []).slice(0, 20).flatMap((row) => {
      if (!row || typeof row.label !== "string" || typeof row.value !== "string") return [];
      return [{ label: row.label.slice(0, 120), value: row.value.slice(0, 240),
        secondaryValue: typeof row.secondaryValue === "string" ? row.secondaryValue.slice(0, 240) : "" }];
    });
    let chart = null;
    if (section.chart?.kind === "bars" && Array.isArray(section.chart.points) && section.chart.points.length <= 120) {
      const points = section.chart.points.flatMap((point) =>
        point && typeof point.label === "string" && Number.isFinite(point.value) && point.value >= 0
          ? [{ label: point.label.slice(0, 100), value: point.value }]
          : [],
      );
      if (points.length) chart = { title: String(section.chart.title || section.title || "Usage").slice(0, 120), points };
    }
    if (!rows.length && !chart) return [];
    return [{ title: typeof section.title === "string" ? section.title.slice(0, 120) : "Details", rows, chart }];
  });
}

/**
 * @param {object} win Rate window as the server sent it.
 * @param {object} fields Key, labels and pace for this window.
 * @returns {object|null} Null when no usage reading is present.
 */
function parseWindow(win, fields) {
  if (!win || typeof win !== "object") return null;
  const usedPercent = percent(win.usedPercent ?? win.used_percent);
  if (usedPercent === null) return null;

  const meter = isMeterWindow(win);
  const windowMinutes =
    win.windowMinutes ?? win.window_minutes ??
    (win.windowSeconds ? Math.round(win.windowSeconds / 60) : null);
  return {
    ...fields,
    usedPercent,
    meter,
    value: meter ? "" : win.resetDescription || win.reset_description || "",
    resetsAt: meter ? win.resetsAt || win.resets_at || null : null,
    windowMinutes: meter ? windowMinutes ?? null : null,
  };
}

/** Named limits such as a per-model weekly window. */
function parseExtraWindows(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 20).flatMap((item) => {
    // usageKnown: false means the percentage is a placeholder, not a reading.
    if (!item || typeof item.title !== "string" || item.usageKnown === false) return [];
    const title = item.title.slice(0, 120);
    const win = parseWindow(item.window, {
      key: String(item.id || title), rawLabel: title, label: title, pace: null,
    });
    return win?.meter ? [win] : [];
  });
}

/** Provider-reported spend, budget or prepaid balance. */
function parseSpend(cost) {
  if (!cost || typeof cost !== "object") return null;
  const amount = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  const spend = {
    label: typeof cost.period === "string" ? cost.period.slice(0, 80) : "",
    used: amount(cost.used),
    limit: amount(cost.limit) > 0 ? cost.limit : null,
    balance: amount(cost.balance),
    currency: typeof cost.currencyCode === "string" ? cost.currencyCode : "USD",
  };
  return spend.used || spend.limit || spend.balance ? spend : null;
}

const isDay = (day) => typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day);
const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

/** Daily history Mistral reports itself; /cost does not cover it. */
function parseSpendHistory(usage) {
  const daily = (Array.isArray(usage?.daily) ? usage.daily : [])
    .filter((day) => isDay(day?.day))
    .map((day) => ({
      date: day.day,
      cost: count(day.cost),
      tokens: count(day.inputTokens) + count(day.outputTokens) + count(day.cachedTokens),
    }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-31);
  return daily.length ? { currency: usage.currency || "USD", daily } : null;
}

/**
 * Codex credit history from the server's dashboard data, in the shape the
 * browser helper also produces so both render the same way.
 * @param {object} dashboard
 * @param {Date} now
 */
function parseCreditHistory(dashboard, now) {
  const start = new Date(now.getTime() - 29 * 86400_000).toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  const events = (Array.isArray(dashboard?.creditEvents) ? dashboard.creditEvents : [])
    .filter((event) => typeof event?.date === "string" && count(event.creditsUsed))
    .map((event) => ({
      stamp: event.date,
      date: event.date.slice(0, 10),
      service: String(event.service || "Codex").slice(0, 100),
      credits: event.creditsUsed,
    }))
    .filter((event) => isDay(event.date) && event.date >= start && event.date <= today)
    .sort((a, b) => b.stamp.localeCompare(a.stamp));
  if (!events.length) return null;

  const totals = new Map();
  for (const { date, credits } of events) totals.set(date, (totals.get(date) || 0) + credits);
  const daily = Array.from({ length: 30 }, (_unused, i) => {
    const date = new Date(Date.parse(start) + i * 86400_000).toISOString().slice(0, 10);
    return { date, credits: totals.get(date) || 0 };
  });
  return {
    periodLabel: "Last 30 days",
    todayCredits: totals.get(today) || 0,
    periodCredits: events.reduce((sum, event) => sum + event.credits, 0),
    daily,
    events: events.slice(0, 10).map(({ date, service, credits }) => ({ date, service, credits })),
    eventsPartial: events.length > 10,
  };
}

/**
 * @param {object} entry One object from the server's top-level array.
 * @param {Date} now
 * @returns {object|null} Normalized provider, or null if unusable.
 */
function parseProvider(entry, now) {
  if (!entry || typeof entry !== "object" || !entry.provider) return null;

  const id = String(entry.provider);
  const base = {
    id,
    name: PROVIDER_NAMES[id] || id,
    source: entry.source || "",
    account: entry.account || entry.usage?.accountEmail || "",
  };

  if (entry.error) {
    return { ...base, kind: "error", error: entry.error.message || "Unknown error" };
  }

  const usage = entry.usage;
  if (!usage || typeof usage !== "object") {
    return { ...base, kind: "error", error: "No usage data" };
  }

  const rawLabels = entry.rateWindowLabels || usage.rateWindowLabels || {};
  // Prefer the server's pace over recomputing it; null lets the caller decide.
  const windows = WINDOW_KEYS.flatMap((key) => parseWindow(usage[key], {
    key,
    rawLabel: rawLabels[key] || "",
    label: displayLabel(rawLabels[key]),
    pace: entry.pace?.[key] || null,
  }) || []);

  const provider = {
    ...base,
    windows,
    extraWindows: parseExtraWindows(usage.extraRateWindows),
    creditsRemaining: entry.credits?.remaining ?? null,
    resetCreditsAvailable: entry.resetCredits?.available ?? null,
    plan: usage.identity?.loginMethod || usage.loginMethod || null,
    spend: parseSpend(usage.providerCost),
    details: parseDetails(usage.details),
    spendHistory: parseSpendHistory(usage.mistralUsage),
    creditHistory: parseCreditHistory(entry.openaiDashboard, now),
    updatedAt: usage.updatedAt || null,
    error: null,
  };
  if (windows.some((w) => w.meter) || provider.extraWindows.length) provider.kind = "windows";
  else if (windows.length || provider.spend || provider.details.length || provider.spendHistory ||
      provider.creditsRemaining > 0) provider.kind = "balance";
  else {
    provider.kind = "error";
    provider.error = "No usage windows reported";
  }
  return provider;
}

/**
 * Parse the full payload into providers ready to render.
 * Never throws: bad input yields fewer providers, not an exception.
 *
 * @param {unknown} payload Parsed JSON from `GET /usage`.
 * @param {Date} now
 * @returns {{providers: Array<object>}}
 */
export function parseUsagePayload(payload, now = new Date()) {
  const list = Array.isArray(payload) ? payload : [];
  return { providers: list.map((entry) => parseProvider(entry, now)).filter(Boolean) };
}
