import type { AthStockData } from "../types";

export function getBangkokNow(now = new Date()): {
  dateStr: string;
  hhmm: string;
  displayDate: string;
} {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || "00";
  const year = get("year");
  const month = get("month");
  const day = get("day");
  const hour = get("hour") === "24" ? "00" : get("hour");
  const minute = get("minute");

  return {
    dateStr: `${year}-${month}-${day}`,
    hhmm: `${hour}:${minute}`,
    displayDate: `${day}/${month}/${year}`,
  };
}

export function filterNearAthStocks(
  results: AthStockData[],
  thresholdPct = 5
): AthStockData[] {
  const limit = Math.abs(thresholdPct);
  return results
    .filter((r) => !r.error && r.athPrice > 0 && (r.isNewAthToday || r.distancePct >= -limit))
    .sort((a, b) => b.distancePct - a.distancePct);
}

function escapeHTML(str: string): string {
  return String(str).replace(/[&<>"']/g, (m) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m] || m)
  );
}

export function formatAthTelegramHtml(
  results: AthStockData[],
  thresholdPct = 5,
  isScheduled = true
): { html: string; matching: AthStockData[] } {
  const matching = filterNearAthStocks(results, thresholdPct);
  const valid = results
    .filter((r) => !r.error && r.athPrice > 0)
    .sort((a, b) => b.distancePct - a.distancePct);
  const { displayDate } = getBangkokNow();

  const listToRender = matching.length > 0 ? matching : valid.slice(0, 5);
  const title = isScheduled
    ? `🏆 <b>แจ้งเตือนหุ้นใกล้ All-Time High ประจำวัน (11:30 น.)</b>`
    : `🏆 <b>แจ้งเตือน Stock All-Time High</b>`;

  const subtitle =
    matching.length > 0
      ? `📅 ${displayDate} · อ้างอิง Google Finance\n🎯 เกณฑ์: ห่าง ATH ไม่เกิน ${thresholdPct}% (พบ <b>${matching.length}</b> ตัว)`
      : `📅 ${displayDate} · อ้างอิง Google Finance\n🎯 เกณฑ์: ห่าง ATH ไม่เกิน ${thresholdPct}% (ยังไม่พบหุ้นเข้าเกณฑ์ · แสดง Top 5 ใกล้สุด)`;

  const lines = listToRender.map((a) => {
    const isAtAth = a.isNewAthToday || a.distancePct >= -0.5;
    const badge = isAtAth ? "🏆 <b>NEW ATH!</b>" : `🔥 ห่าง <b>${a.distancePct.toFixed(2)}%</b>`;
    const daySign = a.dayChangePercent >= 0 ? "+" : "";
    const curPrefix = a.currency === "THB" ? "฿" : "$";
    return (
      `• <b>${escapeHTML(a.ticker)}</b> (${escapeHTML(a.symbolWithExchange)})\n` +
      `  ราคา: ${curPrefix}${a.currentPrice.toFixed(2)} (${daySign}${a.dayChangePercent.toFixed(2)}%) | ATH: ${curPrefix}${a.athPrice.toFixed(2)} (${escapeHTML(a.athDate || "-")})\n` +
      `  สถานะ: ${badge} · <a href="${a.googleFinanceUrl}">Google Finance</a>`
    );
  });

  return {
    html: `${title}\n${subtitle}\n\n${lines.join("\n\n")}`,
    matching,
  };
}

export async function sendAthTelegramDirect(params: {
  token: string;
  chatId: string;
  results: AthStockData[];
  thresholdPct?: number;
  onlyWhenMatch?: boolean;
  isScheduled?: boolean;
}): Promise<{ sent: boolean; skipped: boolean; matchCount: number }> {
  const {
    token,
    chatId,
    results,
    thresholdPct = 5,
    onlyWhenMatch = true,
    isScheduled = true,
  } = params;

  let cleanToken = String(token || "").trim();
  if (cleanToken.toLowerCase().startsWith("bot")) {
    cleanToken = cleanToken.substring(3);
  }
  const cleanChatId = String(chatId || "").trim();

  if (!cleanToken || !cleanChatId) {
    throw new Error("Missing Telegram Bot Token or Chat ID");
  }

  const { html, matching } = formatAthTelegramHtml(results, thresholdPct, isScheduled);

  if (onlyWhenMatch && matching.length === 0) {
    return { sent: false, skipped: true, matchCount: 0 };
  }

  const res = await fetch(`https://api.telegram.org/bot${cleanToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: cleanChatId,
      text: html,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.description || `Telegram HTTP ${res.status}`);
  }

  return { sent: true, skipped: false, matchCount: matching.length };
}
