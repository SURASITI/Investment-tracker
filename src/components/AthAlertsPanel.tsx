import React, { useState } from 'react';
import { AthStockData } from '../types';
import { cn } from '../lib/utils';
import { TickerLogo } from './TickerLogo';
import {
  Trophy,
  Flame,
  RefreshCw,
  ExternalLink,
  Bell,
  BellOff,
  Send,
  ChevronDown,
  ChevronUp,
  Plus,
  X,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface AthAlertsPanelProps {
  athResults: AthStockData[];
  loading: boolean;
  error: string | null;
  lastCheckedAt: string | null;
  thresholdPct: number;
  onThresholdChange: (val: number) => void;
  includeSold: boolean;
  onToggleIncludeSold: () => void;
  watchlist: string[];
  onAddWatchlistTicker: (ticker: string) => void;
  onRemoveWatchlistTicker: (ticker: string) => void;
  onRefresh: () => void;
  onSendTelegram: (alerts: AthStockData[]) => Promise<void>;
  telegramStatus: string | null;
  sendingTelegram: boolean;
  browserAlertsEnabled: boolean;
  onToggleBrowserAlerts: () => void;
  heldTickersSet: Set<string>;
}

export const AthAlertsPanel: React.FC<AthAlertsPanelProps> = ({
  athResults,
  loading,
  error,
  lastCheckedAt,
  thresholdPct,
  onThresholdChange,
  includeSold,
  onToggleIncludeSold,
  watchlist,
  onAddWatchlistTicker,
  onRemoveWatchlistTicker,
  onRefresh,
  onSendTelegram,
  telegramStatus,
  sendingTelegram,
  browserAlertsEnabled,
  onToggleBrowserAlerts,
  heldTickersSet,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [watchlistInput, setWatchlistInput] = useState('');

  const validResults = athResults.filter((r) => !r.error && r.athPrice > 0);
  const sortedResults = [...validResults].sort((a, b) => b.distancePct - a.distancePct);

  const atAthList = sortedResults.filter(
    (r) => r.isNewAthToday || r.distancePct >= -0.5
  );
  const matchingAlerts = sortedResults.filter(
    (r) => r.isNewAthToday || r.distancePct >= -Math.abs(thresholdPct)
  );

  const displayList = expanded ? sortedResults : matchingAlerts;

  const handleAddWatchlist = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = watchlistInput.trim().toUpperCase().replace(/^\$/, '');
    if (!cleaned) return;
    onAddWatchlistTicker(cleaned);
    setWatchlistInput('');
  };

  const formatCheckedTime = (iso: string | null) => {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleTimeString('th-TH', {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  };

  return (
    <div
      className={cn(
        'mb-8 rounded-3xl border transition-all overflow-hidden',
        atAthList.length > 0
          ? 'bg-gradient-to-br from-amber-500/10 via-slate-900 to-emerald-500/10 border-amber-500/30 shadow-lg shadow-amber-500/5'
          : matchingAlerts.length > 0
          ? 'bg-gradient-to-br from-emerald-500/10 via-slate-900 to-slate-900 border-emerald-500/30'
          : 'bg-slate-900/60 border-slate-800'
      )}
    >
      {/* Top Bar */}
      <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3">
          <div
            className={cn(
              'w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border',
              atAthList.length > 0
                ? 'bg-amber-500/20 border-amber-500/30 text-amber-400'
                : matchingAlerts.length > 0
                ? 'bg-emerald-500/20 border-emerald-500/30 text-emerald-400'
                : 'bg-slate-800 border-slate-700 text-slate-400'
            )}
          >
            <Trophy className="w-5 h-5" />
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm sm:text-base font-bold text-white">
                แจ้งเตือน Stock All-Time High
              </h2>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-slate-800 text-slate-300 border border-slate-700">
                Google Finance
              </span>

              {atAthList.length > 0 && (
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/30 flex items-center gap-1">
                  🏆 {atAthList.length} ทำจุดสูงสุดใหม่ (ATH)
                </span>
              )}

              {matchingAlerts.length > atAthList.length && (
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                  <Flame className="w-3 h-3" />
                  {matchingAlerts.length - atAthList.length} ใกล้ ATH (≤{thresholdPct}%)
                </span>
              )}
            </div>

            <p className="text-xs text-slate-400 mt-0.5">
              {loading
                ? 'กำลังดึงข้อมูลราคาสูงสุดตลอดกาล (MAX) จาก Google Finance...'
                : validResults.length === 0
                ? 'กด "เช็ค ATH" เพื่อตรวจสอบราคาหุ้นเทียบกับ All-Time High บน Google Finance'
                : matchingAlerts.length === 0
                ? `ตรวจสอบแล้ว ${validResults.length} ตัว — ยังไม่มีหุ้นที่ใกล้ ATH (ภายใน ${thresholdPct}%)${
                    lastCheckedAt ? ` · อัปเดต ${formatCheckedTime(lastCheckedAt)}` : ''
                  }`
                : `พบ ${matchingAlerts.length} หุ้นที่ทำ ATH หรือใกล้ ATH จากทั้งหมด ${validResults.length} ตัว${
                    lastCheckedAt ? ` · อัปเดต ${formatCheckedTime(lastCheckedAt)}` : ''
                  }`}
            </p>
          </div>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={thresholdPct}
            onChange={(e) => onThresholdChange(Number(e.target.value))}
            className="px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs font-bold text-slate-300 focus:outline-none focus:border-emerald-500"
            title="เงื่อนไขการแจ้งเตือน"
          >
            <option value={0.5}>ทำ ATH ใหม่ (≤0.5%)</option>
            <option value={3}>ใกล้ ATH (≤3%)</option>
            <option value={5}>ใกล้ ATH (≤5%)</option>
            <option value={10}>ใกล้ ATH (≤10%)</option>
          </select>

          <button
            type="button"
            onClick={onToggleIncludeSold}
            className={cn(
              'px-3 py-2 rounded-xl text-xs font-bold border transition-all',
              includeSold
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
            )}
            title="สลับระหว่างหุ้นที่ถืออยู่ กับหุ้นทั้งหมดที่เคยซื้อขาย"
          >
            {includeSold ? 'ทุกหุ้นในประวัติ' : 'เฉพาะหุ้นที่ถือ'}
          </button>

          <button
            type="button"
            onClick={onToggleBrowserAlerts}
            className={cn(
              'p-2 rounded-xl border transition-all',
              browserAlertsEnabled
                ? 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
            )}
            title={
              browserAlertsEnabled
                ? 'เปิดแจ้งเตือนบนเบราว์เซอร์อยู่'
                : 'เปิดแจ้งเตือนบนเบราว์เซอร์เมื่อพบหุ้นทำ ATH'
            }
          >
            {browserAlertsEnabled ? (
              <Bell className="w-4 h-4" />
            ) : (
              <BellOff className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onSendTelegram(matchingAlerts)}
            disabled={sendingTelegram || validResults.length === 0}
            className="px-3 py-2 bg-blue-500/15 hover:bg-blue-500/25 disabled:opacity-40 border border-blue-500/30 text-blue-300 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5"
            title="ส่งแจ้งเตือน ATH ไปที่ Telegram"
          >
            <Send className={cn('w-3.5 h-3.5', sendingTelegram && 'animate-pulse')} />
            <span className="hidden sm:inline">ส่ง Telegram</span>
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="px-3.5 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
            <span>{loading ? 'กำลังเช็ค...' : 'เช็ค ATH'}</span>
          </button>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold transition-all flex items-center gap-1"
          >
            <span>{expanded ? 'ย่อ' : `ดูทั้งหมด (${validResults.length})`}</span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Status Messages */}
      {(error || telegramStatus) && (
        <div className="px-5 pb-3 flex flex-wrap gap-2">
          {error && (
            <div className="text-xs px-3 py-1.5 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {telegramStatus && (
            <div
              className={cn(
                'text-xs px-3 py-1.5 rounded-xl border flex items-center gap-1.5',
                telegramStatus.startsWith('✅')
                  ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                  : 'bg-amber-500/10 text-amber-300 border-amber-500/20'
              )}
            >
              {telegramStatus.startsWith('✅') ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{telegramStatus}</span>
            </div>
          )}
        </div>
      )}

      {/* Watchlist Editor when Expanded */}
      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="px-5 pb-4 border-t border-slate-800/70 pt-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-400">Watchlist เพิ่มเติม:</span>
                {watchlist.length === 0 && (
                  <span className="text-xs text-slate-600">ยังไม่มี (เพิ่มหุ้นที่ต้องการจับตา ATH ได้)</span>
                )}
                {watchlist.map((w) => (
                  <span
                    key={w}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-xs font-mono font-bold text-emerald-400"
                  >
                    {w}
                    <button
                      type="button"
                      onClick={() => onRemoveWatchlistTicker(w)}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
              <form onSubmit={handleAddWatchlist} className="flex items-center gap-2">
                <input
                  type="text"
                  value={watchlistInput}
                  onChange={(e) => setWatchlistInput(e.target.value)}
                  placeholder="เพิ่ม Ticker (เช่น AAPL)"
                  className="px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono uppercase text-white focus:outline-none focus:border-emerald-500 w-40"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-bold flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  เพิ่ม
                </button>
              </form>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Alert Cards */}
      <AnimatePresence>
        {displayList.length > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="px-5 pb-5 pt-1"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {displayList.map((item) => {
                const isAtAth = item.isNewAthToday || item.distancePct >= -0.5;
                const isNearAth = !isAtAth && item.distancePct >= -Math.abs(thresholdPct);
                const progressPct =
                  item.athPrice > 0
                    ? Math.min(100, Math.max(0, (item.currentPrice / item.athPrice) * 100))
                    : 0;
                const isHeld = heldTickersSet.has(item.ticker);

                return (
                  <div
                    key={item.ticker}
                    className={cn(
                      'rounded-2xl p-4 border transition-all',
                      isAtAth
                        ? 'bg-amber-500/10 border-amber-500/40'
                        : isNearAth
                        ? 'bg-emerald-500/5 border-emerald-500/30'
                        : 'bg-slate-950/60 border-slate-800/80'
                    )}
                  >
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <TickerLogo ticker={item.ticker} className="w-8 h-8 text-[11px]" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-white text-sm">
                              {item.ticker}
                            </span>
                            {isHeld && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-emerald-400">
                                ถืออยู่
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {item.name} · {item.symbolWithExchange}
                          </div>
                        </div>
                      </div>

                      <span
                        className={cn(
                          'text-[10px] font-bold px-2 py-1 rounded-lg shrink-0',
                          isAtAth
                            ? 'bg-amber-500 text-slate-950'
                            : isNearAth
                            ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                            : 'bg-slate-800 text-slate-400'
                        )}
                      >
                        {isAtAth
                          ? '🏆 NEW ATH!'
                          : `${item.distancePct > 0 ? '+' : ''}${item.distancePct.toFixed(2)}%`}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs mb-3">
                      <div>
                        <div className="text-[10px] text-slate-500 uppercase font-bold">
                          ราคาล่าสุด
                        </div>
                        <div className="font-mono font-bold text-white text-sm">
                          {item.currency === 'THB' ? '฿' : '$'}
                          {item.currentPrice.toLocaleString(undefined, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                          <span
                            className={cn(
                              'ml-1.5 text-[10px]',
                              item.dayChangePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            )}
                          >
                            {item.dayChangePercent >= 0 ? '+' : ''}
                            {item.dayChangePercent.toFixed(2)}%
                          </span>
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="text-[10px] text-slate-500 uppercase font-bold">
                          ATH (Google Finance)
                        </div>
                        <div className="font-mono font-bold text-amber-400 text-sm">
                          {item.currency === 'THB' ? '฿' : '$'}
                          {item.athPrice.toLocaleString(undefined, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Progress bar toward ATH */}
                    <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden mb-2.5">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all',
                          isAtAth
                            ? 'bg-amber-400'
                            : isNearAth
                            ? 'bg-emerald-400'
                            : 'bg-slate-600'
                        )}
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>วันที่ ATH: {item.athDate || '—'}</span>
                      <a
                        href={item.googleFinanceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300 font-medium"
                      >
                        Google Finance
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
