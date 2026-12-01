import type { AthStockData } from "../src/types";

const EXCHANGE_CACHE = new Map<string, string>([
  ["AAPL", "NASDAQ"], ["MSFT", "NASDAQ"], ["GOOGL", "NASDAQ"], ["GOOG", "NASDAQ"],
  ["AMZN", "NASDAQ"], ["NVDA", "NASDAQ"], ["META", "NASDAQ"], ["TSLA", "NASDAQ"],
  ["AMD", "NASDAQ"], ["PLTR", "NASDAQ"], ["SOFI", "NASDAQ"], ["ORCL", "NYSE"],
  ["RKLB", "NASDAQ"], ["O", "NYSE"], ["VOO", "NYSEARCA"], ["JEPQ", "NASDAQ"],
  ["TQQQ", "NASDAQ"], ["INTC", "NASDAQ"], ["MELI", "NASDAQ"], ["BLK", "NYSE"],
  ["HOOD", "NASDAQ"], ["ASTS", "NASDAQ"], ["FLNC", "NASDAQ"], ["PATH", "NYSE"],
  ["UNH", "NYSE"], ["BBAI", "NYSE"], ["JMIA", "NYSE"], ["OSCR", "NYSE"],
  ["VRT", "NYSE"], ["MRK", "NYSE"], ["LRCX", "NASDAQ"], ["HIMS", "NYSE"],
  ["ELV", "NYSE"], ["NNE", "NASDAQ"], ["NOK", "NYSE"], ["VST", "NYSE"],
  ["PL", "NYSE"], ["BMNR", "NYSEAMERICAN"], ["STRL", "NASDAQ"], ["CLPT", "NASDAQ"],
  ["APLD", "NASDAQ"], ["AXON", "NASDAQ"], ["OSS", "NASDAQ"], ["TE", "NYSE"],
  ["SIDU", "NASDAQ"], ["TEM", "NASDAQ"], ["TGLS", "NYSE"], ["RDW", "NYSE"],
  ["LEU", "NYSEAMERICAN"], ["EOSE", "NASDAQ"], ["ONDS", "NASDAQ"], ["GEV", "NYSE"],
  ["RBRK", "NYSE"], ["CTM", "NYSEAMERICAN"], ["RCAT", "NASDAQ"], ["TMDX", "NASDAQ"],
  ["NVTS", "NASDAQ"], ["SPY", "NYSEARCA"], ["QQQ", "NASDAQ"],
]);
const QUOTE_CACHE = new Map<string, { data: AthStockData; expiresAt: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

const US_EXCHANGES = ["NASDAQ", "NYSE", "NYSEARCA", "NYSEAMERICAN", "BATS", "OTC"];

interface LiveQuote {
  exchange: string;
  symbolWithExchange: string;
  name: string;
  currency: string;
  currentPrice: number;
  dayChange: number;
  dayChangePercent: number;
  todayHigh: number | null;
}

async function fetchBatchExecute(rpcId: string, payload: unknown): Promise<any> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(
      `https://www.google.com/finance/_/GoogleFinanceUi/data/batchexecute?rpcids=${rpcId}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        },
        body:
          "f.req=" +
          encodeURIComponent(JSON.stringify([[[rpcId, JSON.stringify(payload), null, "generic"]]])),
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      throw new Error(`Google Finance HTTP ${res.status}`);
    }

    const text = await res.text();
    const parsed = JSON.parse(text.replace(/^\)\]\}'\n?/, ""));
    const innerStr = parsed?.[0]?.[2];
    return innerStr ? JSON.parse(innerStr) : null;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchQuoteForExchange(symbol: string, exchange: string): Promise<LiveQuote | null> {
  try {
    const inner = await fetchBatchExecute("dlNq8b", [[[null, [symbol, exchange]]], 1, 1, 1]);
    const item = inner?.[0]?.[0];
    if (!item || typeof item[6] !== "number") {
      return null;
    }

    const currentPrice = Number(item[6]);
    const dayChange = typeof item[8] === "number" ? Number(item[8]) : 0;
    const dayChangePercent = typeof item[10] === "number" ? Number(item[10]) : 0;
    const todayHigh = typeof item[5] === "number" ? Number(item[5]) : null;
    const currency = typeof item[12] === "string" ? item[12] : "USD";
    const symbolWithExchange =
      typeof item[13] === "string" ? item[13] : `${symbol}:${exchange}`;
    const name = typeof item[14] === "string" ? item[14] : symbol;

    return {
      exchange,
      symbolWithExchange,
      name,
      currency,
      currentPrice,
      dayChange,
      dayChangePercent,
      todayHigh,
    };
  } catch {
    return null;
  }
}

async function resolveQuote(cleanSymbol: string, explicitExchange?: string): Promise<LiveQuote | null> {
  if (explicitExchange) {
    const quote = await fetchQuoteForExchange(cleanSymbol, explicitExchange);
    if (quote) {
      EXCHANGE_CACHE.set(cleanSymbol, explicitExchange);
      return quote;
    }
  }

  const cachedEx = EXCHANGE_CACHE.get(cleanSymbol);
  if (cachedEx) {
    const quote = await fetchQuoteForExchange(cleanSymbol, cachedEx);
    if (quote) return quote;
  }

  const results = await Promise.all(
    US_EXCHANGES.map((ex) => fetchQuoteForExchange(cleanSymbol, ex))
  );

  const match = results.find((r): r is LiveQuote => r !== null);
  if (match) {
    EXCHANGE_CACHE.set(cleanSymbol, match.exchange);
    return match;
  }

  // Try BKK as fallback if user holds Thai stocks
  const bkkQuote = await fetchQuoteForExchange(cleanSymbol, "BKK");
  if (bkkQuote) {
    EXCHANGE_CACHE.set(cleanSymbol, "BKK");
    return bkkQuote;
  }

  return null;
}

async function fetchChartMaxAndMonth(
  symbol: string,
  exchange: string
): Promise<{ maxPrice: number; maxDate: string }> {
  // Window 8 = MAX history, Window 3 = 1M daily bars (covers recent days not yet in weekly bar)
  const [maxRes, monthRes] = await Promise.all([
    fetchBatchExecute("c2u4wc", [[[null, [symbol, exchange]]], 8, null, null, null, null, null, 1]).catch(
      () => null
    ),
    fetchBatchExecute("c2u4wc", [[[null, [symbol, exchange]]], 3, null, null, null, null, null, 1]).catch(
      () => null
    ),
  ]);

  let maxPrice = 0;
  let maxDate = "";

  const scanSeries = (inner: any) => {
    const pts = inner?.[0]?.[0]?.[3]?.[0]?.[2];
    if (!Array.isArray(pts)) return;
    for (const p of pts) {
      if (!Array.isArray(p)) continue;
      // Google Finance OHLC point format: [open, close, high, low, isoDate, volume]
      const numericVals = [p[0], p[1], p[2], p[3]].filter(
        (v): v is number => typeof v === "number" && Number.isFinite(v)
      );
      if (numericVals.length === 0) continue;
      const pointHigh = Math.max(...numericVals);
      if (pointHigh > maxPrice) {
        maxPrice = pointHigh;
        maxDate = typeof p[4] === "string" ? p[4].slice(0, 10) : "";
      }
    }
  };

  scanSeries(maxRes);
  scanSeries(monthRes);

  return { maxPrice, maxDate };
}

export async function fetchGoogleFinanceATH(
  rawTicker: string,
  forceRefresh = false
): Promise<AthStockData> {
  const normalized = rawTicker.trim().toUpperCase().replace(/^\$/, "");
  let cleanSymbol = normalized;
  let explicitExchange: string | undefined;

  if (normalized.includes(":")) {
    const [sym, ex] = normalized.split(":");
    cleanSymbol = sym;
    explicitExchange = ex;
  } else if (normalized.endsWith(".BK")) {
    cleanSymbol = normalized.replace(/\.BK$/, "");
    explicitExchange = "BKK";
  }

  const now = Date.now();
  if (!forceRefresh) {
    const cached = QUOTE_CACHE.get(normalized);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
  }

  const checkedAt = new Date().toISOString();

  try {
    const quote = await resolveQuote(cleanSymbol, explicitExchange);
    if (!quote) {
      return {
        ticker: normalized,
        symbolWithExchange: normalized,
        name: normalized,
        currency: "USD",
        currentPrice: 0,
        dayChange: 0,
        dayChangePercent: 0,
        todayHigh: null,
        athPrice: 0,
        athDate: "",
        distancePct: -100,
        status: "BELOW_ATH",
        isNewAthToday: false,
        googleFinanceUrl: `https://www.google.com/finance?q=${encodeURIComponent(cleanSymbol)}`,
        checkedAt,
        error: "ไม่พบข้อมูลหุ้นใน Google Finance",
      };
    }

    const { maxPrice: historicalAth, maxDate: historicalAthDate } =
      await fetchChartMaxAndMonth(cleanSymbol, quote.exchange);

    const todayStr = new Date().toISOString().slice(0, 10);
    const livePeak = Math.max(quote.currentPrice, quote.todayHigh ?? 0);

    let athPrice = historicalAth;
    let athDate = historicalAthDate || todayStr;
    let isNewAthToday = false;

    if (livePeak >= historicalAth || historicalAth === 0) {
      athPrice = livePeak;
      athDate = todayStr;
      isNewAthToday = true;
    }

    const distancePct =
      athPrice > 0 ? ((quote.currentPrice - athPrice) / athPrice) * 100 : 0;

    let status: AthStockData["status"] = "BELOW_ATH";
    if (isNewAthToday || distancePct >= -0.5) {
      status = "AT_ATH";
    } else if (distancePct >= -5) {
      status = "NEAR_ATH";
    }

    const result: AthStockData = {
      ticker: normalized,
      symbolWithExchange: quote.symbolWithExchange,
      name: quote.name,
      currency: quote.currency,
      currentPrice: quote.currentPrice,
      dayChange: quote.dayChange,
      dayChangePercent: quote.dayChangePercent,
      todayHigh: quote.todayHigh,
      athPrice,
      athDate,
      distancePct: Number(distancePct.toFixed(2)),
      status,
      isNewAthToday,
      googleFinanceUrl: `https://www.google.com/finance/quote/${encodeURIComponent(
        quote.symbolWithExchange
      )}?window=MAX`,
      checkedAt,
    };

    QUOTE_CACHE.set(normalized, { data: result, expiresAt: now + CACHE_TTL_MS });
    return result;
  } catch (error) {
    return {
      ticker: normalized,
      symbolWithExchange: normalized,
      name: normalized,
      currency: "USD",
      currentPrice: 0,
      dayChange: 0,
      dayChangePercent: 0,
      todayHigh: null,
      athPrice: 0,
      athDate: "",
      distancePct: -100,
      status: "BELOW_ATH",
      isNewAthToday: false,
      googleFinanceUrl: `https://www.google.com/finance?q=${encodeURIComponent(cleanSymbol)}`,
      checkedAt,
      error: error instanceof Error ? error.message : "Failed to fetch Google Finance",
    };
  }
}

export async function fetchManyGoogleFinanceATH(
  tickers: string[],
  forceRefresh = false
): Promise<AthStockData[]> {
  const uniqueTickers = Array.from(
    new Set(
      tickers
        .map((t) => t.trim().toUpperCase().replace(/^\$/, ""))
        .filter((t) => t && t !== "—")
    )
  );

  const results: AthStockData[] = [];
  const concurrency = 10;

  for (let i = 0; i < uniqueTickers.length; i += concurrency) {
    const chunk = uniqueTickers.slice(i, i + concurrency);
    const chunkResults = await Promise.all(
      chunk.map((ticker) => fetchGoogleFinanceATH(ticker, forceRefresh))
    );
    results.push(...chunkResults);
  }

  return results;
}
