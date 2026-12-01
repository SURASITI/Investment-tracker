import { GoogleGenAI } from "@google/genai";
import { fetchManyGoogleFinanceATH } from "./server/googleFinance";
import { sendAthTelegramDirect } from "./src/lib/athAlertFormatter";

interface WorkerEnv {
  ASSETS?: {
    fetch: (request: Request) => Promise<Response>;
  };
  GEMINI_API_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  ATH_TICKERS?: string;
  ATH_THRESHOLD_PCT?: string;
  ATH_ALWAYS_NOTIFY?: string;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS" && url.pathname.startsWith("/api/")) {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === "/api/health") {
      return jsonResponse({ status: "ok", runtime: "cloudflare-worker" });
    }

    if (url.pathname === "/api/finance/ath" && (request.method === "POST" || request.method === "GET")) {
      try {
        let tickers: unknown = [];
        let forceRefresh = false;

        if (request.method === "POST") {
          const body = (await request.json().catch(() => ({}))) as {
            tickers?: unknown;
            forceRefresh?: boolean;
          };
          tickers = body.tickers;
          forceRefresh = Boolean(body.forceRefresh);
        } else {
          tickers = url.searchParams.get("tickers") || "";
          forceRefresh = url.searchParams.get("forceRefresh") === "true";
        }

        const tickerList: string[] = Array.isArray(tickers)
          ? tickers.map((t) => String(t))
          : typeof tickers === "string"
          ? tickers.split(",").map((t) => t.trim())
          : [];

        const cleaned = tickerList.filter((t) => t && t !== "—").slice(0, 80);
        if (cleaned.length === 0) {
          return jsonResponse({
            checkedAt: new Date().toISOString(),
            source: "Google Finance",
            results: [],
          });
        }

        const results = await fetchManyGoogleFinanceATH(cleaned, forceRefresh);
        return jsonResponse({
          checkedAt: new Date().toISOString(),
          source: "Google Finance",
          results,
        });
      } catch (error: any) {
        return jsonResponse(
          { error: error?.message || "Failed to fetch All-Time High data from Google Finance" },
          500
        );
      }
    }

    if (url.pathname === "/api/agent/run" && request.method === "POST") {
      try {
        const body = (await request.json().catch(() => ({}))) as { tickers?: unknown };
        if (!body.tickers) {
          return jsonResponse({ error: "Missing tickers" }, 400);
        }

        const tickerList = Array.isArray(body.tickers)
          ? body.tickers.map((t) => String(t).trim())
          : String(body.tickers)
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean);

        const athPromise = fetchManyGoogleFinanceATH(tickerList).catch(() => []);

        const apiKey = env.GEMINI_API_KEY;
        if (!apiKey) {
          return jsonResponse(
            { error: "ไม่พบ GEMINI_API_KEY ในระบบ Cloudflare Worker Secrets" },
            500
          );
        }

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              "User-Agent": "aistudio-build",
            },
          },
        });

        const athResults = await athPromise;
        const athHighlights = athResults
          .filter((r) => !r.error && r.distancePct >= -5)
          .map(
            (r) =>
              `${r.ticker}: Current $${r.currentPrice}, ATH $${r.athPrice} (${r.athDate}), Distance ${r.distancePct}% [${r.status}]`
          )
          .join("; ");

        const prompt = `You are a professional stock market agent team. 
Analyze the following stock tickers from the user's portfolio: ${tickerList.join(", ")}.
${athHighlights ? `\nGoogle Finance All-Time High (ATH) context: ${athHighlights}` : ""}

Tasks:
1. Summarize the most important latest news for these stocks (mention any stocks near or at All-Time High if applicable).
2. Identify the top 5 price gainers and bottom 5 losers from the last 24 hours.
3. Identify the 5 riskiest stocks based on today's news/events.

**CRITICAL: All textual content in the response (newsSummary, reason, etc.) MUST be in Thai language (ภาษาไทย).**

Provide the output in a structured JSON format matching this interface:
{
  "newsSummary": "สรุปข่าว...",
  "topPerformers": [{ "ticker": "AAA", "change": "+5%", "reason": "ผลประกอบการดี..." }],
  "bottomPerformers": [{ "ticker": "BBB", "change": "-3%", "reason": "ข่าวลบ..." }],
  "riskAssessment": [{ "ticker": "CCC", "riskLevel": "High", "reason": "ความผันผวนสูง..." }]
}
Only return the JSON.`;

        const response = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            tools: [{ googleSearch: {} }] as any,
          },
        });

        const rawText = (response.text || "{}")
          .replace(/^```json\s*/i, "")
          .replace(/```$/i, "")
          .trim();
        const parsed = JSON.parse(rawText);

        return jsonResponse({
          ...parsed,
          athAlerts: athResults,
        });
      } catch (error: any) {
        let errMsg = error?.message || "Failed to run agent analysis";
        if (errMsg.includes("429") || errMsg.includes("RESOURCE_EXHAUSTED")) {
          errMsg =
            "โควต้า Gemini API ของคุณหมดแล้ว (Quota Exceeded) กรุณาตรวจสอบขีดจำกัดที่ Google AI Studio หรือรอ 1 นาทีแล้วลองใหม่";
        } else if (
          errMsg.includes("API key not valid") ||
          errMsg.includes("invalid API key") ||
          errMsg.includes("API_KEY_INVALID")
        ) {
          errMsg = "API Key ไม่ถูกต้อง กรุณาตรวจสอบ Gemini API Key ของคุณ";
        }
        return jsonResponse({ error: errMsg }, 500);
      }
    }

    if (url.pathname.startsWith("/api/")) {
      return jsonResponse({ error: `API route not found: ${request.method} ${url.pathname}` }, 404);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("Not found", { status: 404 });
  },

  async scheduled(
    _event: unknown,
    env: WorkerEnv,
    ctx?: { waitUntil: (promise: Promise<unknown>) => void }
  ): Promise<void> {
    const task = (async () => {
      if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID || !env.ATH_TICKERS) {
        console.log("Skipping 11:30 TH ATH cron: missing TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, or ATH_TICKERS");
        return;
      }

      const tickers = env.ATH_TICKERS.split(",")
        .map((t) => t.trim().toUpperCase())
        .filter(Boolean);

      if (tickers.length === 0) return;

      const thresholdPct = Number(env.ATH_THRESHOLD_PCT || "5") || 5;
      const onlyWhenMatch = env.ATH_ALWAYS_NOTIFY !== "true";

      const results = await fetchManyGoogleFinanceATH(tickers, true);
      const outcome = await sendAthTelegramDirect({
        token: env.TELEGRAM_BOT_TOKEN,
        chatId: env.TELEGRAM_CHAT_ID,
        results,
        thresholdPct,
        onlyWhenMatch,
        isScheduled: true,
      });

      console.log("11:30 TH ATH Cron Result:", outcome);
    })();

    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(task);
    } else {
      await task;
    }
  },
};
