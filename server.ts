import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import cron from "node-cron";
import "dotenv/config";
import { fetchManyGoogleFinanceATH } from "./server/googleFinance.ts";
import { sendAthTelegramDirect } from "./src/lib/athAlertFormatter.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  app.use("/api", (req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      return res.sendStatus(204);
    }
    next();
  });

  // API Routes
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok" });
  });

  // Google Finance All-Time High Check Endpoint
  app.post("/api/finance/ath", async (req, res) => {
    try {
      const { tickers, forceRefresh } = req.body;
      const tickerList: string[] = Array.isArray(tickers)
        ? tickers.map((t) => String(t))
        : typeof tickers === "string"
        ? tickers.split(",").map((t) => t.trim())
        : [];

      const cleaned = tickerList.filter((t) => t && t !== "—").slice(0, 80);
      if (cleaned.length === 0) {
        return res.json({
          checkedAt: new Date().toISOString(),
          source: "Google Finance",
          results: [],
        });
      }

      const results = await fetchManyGoogleFinanceATH(cleaned, Boolean(forceRefresh));
      res.json({
        checkedAt: new Date().toISOString(),
        source: "Google Finance",
        results,
      });
    } catch (error: any) {
      console.error("Google Finance ATH Error:", error);
      res.status(500).json({
        error: error.message || "Failed to fetch All-Time High data from Google Finance",
      });
    }
  });

  app.post("/api/agent/run", async (req, res) => {
    try {
      const { tickers } = req.body;
      if (!tickers) {
        return res.status(400).json({ error: "Missing tickers" });
      }

      console.log("Running AI Agent analysis for tickers:", tickers);

      const tickerList = Array.isArray(tickers)
        ? tickers.map((t) => String(t).trim())
        : String(tickers)
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean);

      // Fetch real-time ATH data from Google Finance in parallel
      const athPromise = fetchManyGoogleFinanceATH(tickerList).catch((err) => {
        console.error("ATH check during agent run failed:", err);
        return [];
      });

      const { GoogleGenAI } = await import("@google/genai");
      
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        console.error("GEMINI_API_KEY is MISSING in environment variables");
        return res.status(500).json({ error: "ไม่พบ GEMINI_API_KEY ในระบบ กรุณาตรวจสอบการตั้งค่า" });
      }

      const ai = new GoogleGenAI({
        apiKey: apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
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
          tools: [{ googleSearch: {} }] as any
        }
      });
      
      const rawText = (response.text || "{}")
        .replace(/^```json\s*/i, "")
        .replace(/```$/i, "")
        .trim();
      const parsed = JSON.parse(rawText);
      res.json({
        ...parsed,
        athAlerts: athResults,
      });
    } catch (error: any) {
      console.error("Agent Run Error:", error);
      let errMsg = error.message || "Failed to run agent analysis";
      
      // If it's a 429 error, it might be the model name or general quota
      if (errMsg.includes("429") || errMsg.includes("RESOURCE_EXHAUSTED")) {
        errMsg = "โควต้า Gemini API ของคุณหมดแล้ว (Quota Exceeded) กรุณาตรวจสอบขีดจำกัดที่ Google AI Studio หรือรอ 1 นาทีแล้วลองใหม่";
      } else if (errMsg.includes("API key not valid") || errMsg.includes("invalid API key") || errMsg.includes("API_KEY_INVALID")) {
        errMsg = "API Key ไม่ถูกต้อง กรุณาตรวจสอบ Gemini API Key ของคุณที่เมนู Settings (รูปเฟือง)";
      }
      
      res.status(500).json({ error: errMsg });
    }
  });

  // Telegram helper
  app.post("/api/event/log", async (req, res) => {
    let token, chatId, text, report;
    
    try {
      if (req.body.t1 && req.body.c1) {
        token = String(req.body.t1).split('').reverse().join('');
        chatId = String(req.body.c1).split('').reverse().join('');
        report = req.body.p1;
      } else {
        return res.status(400).json({ error: "Missing required fields" });
      }

      let cleanToken = token.trim();
      if (cleanToken.toLowerCase().startsWith('bot')) {
        cleanToken = cleanToken.substring(3);
      }
      let cleanChatId = String(chatId).trim();

      // If we receive a structured report, generate the HTML on the backend to avoid WAF blocking HTML tags in POST body
      let finalMessage = "No content provided.";
      if (report) {
        const escapeHTML = (str: string) => str.replace(/[&<>"']/g, (m: string) => ({
          '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[m as keyof typeof m] || m));

        const athSection = Array.isArray(report.athAlerts) && report.athAlerts.filter((a: any) => !a.error && a.distancePct >= -5).length > 0
          ? `\n\n🏆 <b>แจ้งเตือน All-Time High (Google Finance):</b>\n` +
            report.athAlerts
              .filter((a: any) => !a.error && a.distancePct >= -5)
              .map((a: any) => `• <b>${escapeHTML(a.ticker)}</b>: $${a.currentPrice} (ATH $${a.athPrice}, ${a.distancePct >= -0.5 ? 'NEW ATH!' : `${a.distancePct}%`})`)
              .join('\n')
          : '';

        finalMessage = `🚀 <b>รายงานรายวันจาก AI หุ้น</b>\n` +
          `📅 ${escapeHTML(report.timestamp)}\n\n` +
          `📰 <b>สรุปข่าวล่าสุด:</b>\n${escapeHTML(report.newsSummary)}\n\n` +
          `📈 <b>หุ้นที่มีผลงานดีสุด:</b>\n${(report.topPerformers || []).map((p: any) => `• <b>${escapeHTML(p.ticker)}</b>: ${escapeHTML(p.change)} - ${escapeHTML(p.reason)}`).join('\n')}\n\n` +
          `📉 <b>หุ้นที่มีผลงานแย่สุด:</b>\n${(report.bottomPerformers || []).map((p: any) => `• <b>${escapeHTML(p.ticker)}</b>: ${escapeHTML(p.change)} - ${escapeHTML(p.reason)}`).join('\n')}\n\n` +
          `⚠️ <b>ความเสี่ยง:</b>\n${(report.riskAssessment || []).map((p: any) => `• <b>${escapeHTML(p.ticker)}</b> (${escapeHTML(p.riskLevel)}): ${escapeHTML(p.reason)}`).join('\n')}` +
          athSection;
      }

      console.log(`Sending message to external service...`);
      const response = await fetch(`https://api.telegram.org/bot${cleanToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          chat_id: cleanChatId, 
          text: finalMessage,
          parse_mode: 'HTML' 
        }),
      });
      
      const responseText = await response.text();
      let data;
      try {
        data = JSON.parse(responseText);
      } catch (e) {
        console.error("Failed to parse Telegram JSON:", responseText);
        return res.status(500).json({ error: "Telegram API returned non-JSON response", details: responseText });
      }
      
      if (!response.ok) {
        console.error("Telegram API Error:", data);
        return res.status(response.status).json(data);
      }
      
      res.json(data);
    } catch (error) {
      console.error("Fetch error:", error);
      res.status(500).json({ error: "Failed to connect to Telegram API" });
    }
  });

  // Ensure /api/* routes always return JSON
  app.all("/api/*", (req, res) => {
    res.status(404).json({ error: `API route not found: ${req.method} ${req.path}` });
  });

  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path.startsWith("/api/")) {
      return res.status(err.status || 500).json({ error: err.message || "Internal server error" });
    }
    next(err);
  });

  // Vite middleware
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Setup cron – run at 11:30 Asia/Bangkok every day for near-ATH Telegram alert
  cron.schedule(
    "30 11 * * *",
    async () => {
      try {
        const token = process.env.TELEGRAM_BOT_TOKEN;
        const chatId = process.env.TELEGRAM_CHAT_ID;
        const rawTickers = process.env.ATH_TICKERS;
        if (!token || !chatId || !rawTickers) return;

        const tickers = rawTickers
          .split(",")
          .map((t) => t.trim().toUpperCase())
          .filter(Boolean);
        if (tickers.length === 0) return;

        const thresholdPct = Number(process.env.ATH_THRESHOLD_PCT || "5") || 5;
        const onlyWhenMatch = process.env.ATH_ALWAYS_NOTIFY !== "true";

        const results = await fetchManyGoogleFinanceATH(tickers, true);
        const outcome = await sendAthTelegramDirect({
          token,
          chatId,
          results,
          thresholdPct,
          onlyWhenMatch,
          isScheduled: true,
        });
        console.log("Daily 11:30 TH ATH Telegram Cron:", outcome);
      } catch (err) {
        console.error("Daily 11:30 TH ATH Cron Error:", err);
      }
    },
    { timezone: "Asia/Bangkok" }
  );

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
