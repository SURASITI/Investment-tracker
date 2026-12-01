import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { 
  collection, 
  getDocs, 
  getDoc,
  setDoc,
  query, 
  where, 
  orderBy, 
  addDoc, 
  updateDoc, 
  deleteDoc, 
  doc, 
  serverTimestamp,
  writeBatch,
  Timestamp,
  getDocFromServer
} from 'firebase/firestore';
import { onAuthStateChanged, User } from 'firebase/auth';
import { db, auth, signIn, logOut } from './firebase';
import { AgentView } from './components/AgentView';
import { TickerLogo } from './components/TickerLogo';
import { AthAlertsPanel } from './components/AthAlertsPanel';
import { Transaction, TransactionType, Currency, PortfolioItem, AthStockData } from './types';
import { cn } from './lib/utils';
import { getBangkokNow, sendAthTelegramDirect } from './lib/athAlertFormatter';
import { 
  Plus, 
  Search, 
  LogOut, 
  TrendingUp, 
  Filter, 
  Trash2, 
  Edit2, 
  ChevronDown, 
  DollarSign, 
  PieChart, 
  History,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  X,
  FileJson,
  Download,
  Bot,
  Trophy,
  ExternalLink
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { format } from 'date-fns';
import { ErrorBoundary } from './components/ErrorBoundary';
import { INITIAL_DATA } from './constants/initialData';

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<{ type: 'success' | 'error' | null, message: string }>({ type: null, message: '' });
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [activeTab, setActiveTab] = useState<'transactions' | 'portfolio' | 'agent'>('transactions');
  const [searchQuery, setSearchQuery] = useState('');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<TransactionType | 'All'>('All');
  const [yearFilter, setYearFilter] = useState<string>('All');
  const [thbRate, setThbRate] = useState(33.5);
  const [showThbConverted, setShowThbConverted] = useState(false);

  // All-Time High (Google Finance) Alerts State
  const [athResults, setAthResults] = useState<AthStockData[]>([]);
  const [athLoading, setAthLoading] = useState(false);
  const [athError, setAthError] = useState<string | null>(null);
  const [athLastCheckedAt, setAthLastCheckedAt] = useState<string | null>(null);
  const [athThresholdPct, setAthThresholdPct] = useState<number>(() => {
    const saved = localStorage.getItem('ath_threshold_pct');
    return saved ? Number(saved) : 5;
  });
  const [athIncludeSold, setAthIncludeSold] = useState<boolean>(() => {
    return localStorage.getItem('ath_include_sold') === 'true';
  });
  const [athWatchlist, setAthWatchlist] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('ath_watchlist');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [browserAlertsEnabled, setBrowserAlertsEnabled] = useState<boolean>(() => {
    return localStorage.getItem('ath_browser_alerts') === 'true';
  });
  const [athTelegramStatus, setAthTelegramStatus] = useState<string | null>(null);
  const [athSendingTelegram, setAthSendingTelegram] = useState(false);
  const [portfolioAthOnly, setPortfolioAthOnly] = useState(false);
  const [telegramConfig, setTelegramConfig] = useState<{ token: string; chatId: string }>({
    token: '',
    chatId: '',
  });
  const [autoTelegramEnabled, setAutoTelegramEnabled] = useState<boolean>(() => {
    return localStorage.getItem('ath_auto_tg_enabled') === 'true';
  });
  const [autoOnlyWhenMatch, setAutoOnlyWhenMatch] = useState<boolean>(() => {
    return localStorage.getItem('ath_auto_tg_only_match') !== 'false';
  });
  const [autoLastSentDate, setAutoLastSentDate] = useState<string | null>(() => {
    return localStorage.getItem('ath_auto_tg_last_date');
  });
  const autoTriggerLockRef = useRef<string | null>(null);

  // Auth Listener
  useEffect(() => {
    const testConnection = async () => {
      try {
        // Try to fetch a non-existent doc from server to verify connection
        await getDocFromServer(doc(db, '_connection_test_', 'dummy'));
        setConnectionError(null);
      } catch (error) {
        if (error instanceof Error && (error.message.includes('the client is offline') || error.message.includes('Internet connection'))) {
          setConnectionError("Could not reach Cloud Firestore. The app is running in offline mode. If this persists, please check your internet connection or try refreshing.");
        }
      }
    };
    testConnection();

    const unsubscribe = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  // Fetch Transactions Data (On Initial Load & After Mutations)
  const fetchTransactions = useCallback(async () => {
    if (!user) {
      setTransactions([]);
      return;
    }

    try {
      const q = query(
        collection(db, 'transactions'),
        where('userId', '==', user.uid)
      );

      const snapshot = await getDocs(q);
      console.log(`Fetched ${snapshot.docs.length} documents`);
      const data = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as Transaction[];
      
      // Sort client-side to avoid needing a composite index
      data.sort((a, b) => {
        const dateA = new Date(a.date.replace(' ', 'T')).getTime();
        const dateB = new Date(b.date.replace(' ', 'T')).getTime();
        return (isNaN(dateB) ? 0 : dateB) - (isNaN(dateA) ? 0 : dateA);
      });
      
      setTransactions(data);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'transactions');
    }
  }, [user]);

  // Initial Data Fetch on App Open or User Change
  useEffect(() => {
    fetchTransactions();
  }, [fetchTransactions]);

  // Load Telegram & Auto 11:30 ATH Alert Settings from Firestore once on sign-in
  useEffect(() => {
    if (!user) {
      setTelegramConfig({ token: '', chatId: '' });
      return;
    }

    let cancelled = false;
    const loadUserSettings = async () => {
      try {
        const userSnap = await getDoc(doc(db, 'users', user.uid));
        if (cancelled || !userSnap.exists()) return;
        const data = userSnap.data();
        if (data?.telegram) {
          setTelegramConfig({
            token: String(data.telegram.token || ''),
            chatId: String(data.telegram.chatId || ''),
          });
        }
        if (data?.athAlertSettings) {
          const s = data.athAlertSettings;
          if (typeof s.enabled === 'boolean') {
            setAutoTelegramEnabled(s.enabled);
            localStorage.setItem('ath_auto_tg_enabled', String(s.enabled));
          }
          if (typeof s.thresholdPct === 'number') {
            setAthThresholdPct(s.thresholdPct);
            localStorage.setItem('ath_threshold_pct', String(s.thresholdPct));
          }
          if (typeof s.onlyWhenMatch === 'boolean') {
            setAutoOnlyWhenMatch(s.onlyWhenMatch);
            localStorage.setItem('ath_auto_tg_only_match', String(s.onlyWhenMatch));
          }
          if (typeof s.lastSentDate === 'string' && s.lastSentDate) {
            const todayBkk = getBangkokNow().dateStr;
            const localSent = localStorage.getItem('ath_auto_tg_last_date');
            const resolvedDate = localSent === todayBkk ? localSent : s.lastSentDate;
            setAutoLastSentDate(resolvedDate);
            localStorage.setItem('ath_auto_tg_last_date', resolvedDate);
          }
        }
      } catch (err) {
        console.error('Failed to load user ATH settings:', err);
      }
    };

    loadUserSettings();
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Portfolio Logic
  const portfolio = useMemo(() => {
    const map = new Map<string, PortfolioItem>();
    
    // Portfolio should always be all-time to show current holdings correctly
    transactions.forEach(r => {
      if (!r.ticker) return;
      
      const normalizedTicker = r.ticker.trim().toUpperCase();
      const normalizedType = r.type?.trim().toLowerCase() || '';
      
      if (!map.has(normalizedTicker)) {
        map.set(normalizedTicker, {
          ticker: normalizedTicker,
          totalCostUSD: 0,
          totalSharesBought: 0,
          totalSellUSD: 0,
          totalSharesSold: 0,
          sharesHeld: 0,
          avgCostPerShare: 0,
          avgSellPerShare: 0,
          realizedPL: 0,
          divNet: 0
        });
      }
      
      const item = map.get(normalizedTicker)!;
      const amount = r.amount || 0;
      const shares = r.shares || 0;
      const usdAmount = r.currency === 'THB' ? amount / thbRate : amount;

      if (normalizedType === 'buy') {
        item.totalCostUSD += usdAmount;
        item.totalSharesBought += shares;
      } else if (normalizedType === 'sell') {
        const sellProceeds = r.amount || (r.price && r.shares ? r.price * r.shares : 0);
        const sellUSD = r.currency === 'THB' ? sellProceeds / thbRate : sellProceeds;
        item.totalSellUSD += sellUSD;
        item.totalSharesSold += shares;
      } else if (normalizedType === 'dividend') {
        item.divNet += usdAmount;
      } else if (normalizedType === 'tax' || normalizedType === 'fee') {
        item.divNet -= Math.abs(usdAmount); // Subtract tax/fee from net dividends
      }
    });

    const results: PortfolioItem[] = [];
    map.forEach(item => {
      item.sharesHeld = item.totalSharesBought - item.totalSharesSold;
      item.avgCostPerShare = item.totalSharesBought > 0 ? item.totalCostUSD / item.totalSharesBought : 0;
      item.avgSellPerShare = item.totalSharesSold > 0 ? item.totalSellUSD / item.totalSharesSold : 0;
      item.realizedPL = item.totalSellUSD - (item.avgCostPerShare * item.totalSharesSold);
      results.push(item);
    });

    // Show any ticker that has had any activity
    return results.filter(r => r.totalCostUSD > 0 || r.totalSellUSD > 0 || r.divNet !== 0);
  }, [transactions, thbRate]);

  const heldTickersSet = useMemo(() => {
    return new Set(
      portfolio.filter(p => p.sharesHeld > 0.0001).map(p => p.ticker)
    );
  }, [portfolio]);

  const targetAthTickers = useMemo(() => {
    const base = athIncludeSold
      ? portfolio.map(p => p.ticker)
      : portfolio.filter(p => p.sharesHeld > 0.0001).map(p => p.ticker);
    return Array.from(new Set([...base, ...athWatchlist])).sort();
  }, [portfolio, athIncludeSold, athWatchlist]);

  const athMap = useMemo(() => {
    const map = new Map<string, AthStockData>();
    athResults.forEach(item => {
      map.set(item.ticker, item);
    });
    return map;
  }, [athResults]);

  const checkAllTimeHigh = useCallback(async (tickersToCheck: string[], forceRefresh = false): Promise<AthStockData[]> => {
    if (tickersToCheck.length === 0) {
      setAthResults([]);
      return [];
    }

    const cacheKey = 'ath_google_finance_cache_v1';
    const cacheMaxAgeMs = 15 * 60 * 1000; // 15 mins

    if (!forceRefresh) {
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          const age = Date.now() - new Date(parsed.checkedAt).getTime();
          const cachedSet = new Set((parsed.results || []).map((r: AthStockData) => r.ticker));
          const coversAll = tickersToCheck.every(t => cachedSet.has(t));
          if (age < cacheMaxAgeMs && coversAll) {
            const filtered = (parsed.results as AthStockData[]).filter(r =>
              tickersToCheck.includes(r.ticker)
            );
            setAthResults(filtered);
            setAthLastCheckedAt(parsed.checkedAt);
            return filtered;
          }
        }
      } catch {
        // Ignore cache parse error
      }
    }

    setAthLoading(true);
    setAthError(null);

    try {
      const batchSize = 8;
      const allResults: AthStockData[] = [];
      let latestCheckedAt = new Date().toISOString();

      for (let i = 0; i < tickersToCheck.length; i += batchSize) {
        const chunk = tickersToCheck.slice(i, i + batchSize);
        const response = await fetch('/api/finance/ath', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tickers: chunk, forceRefresh }),
        });

        const rawText = await response.text();
        let data: any = null;
        if (rawText.trim()) {
          try {
            data = JSON.parse(rawText);
          } catch {
            throw new Error(
              `เซิร์ฟเวอร์ตอบกลับผิดพลาด (${response.status}) กรุณารีเฟรชหน้าเว็บหรืออัปเดต Shared Link`
            );
          }
        }

        if (!response.ok) {
          if (response.status === 405 || response.status === 404) {
            throw new Error(
              `โฮสต์นี้ยังไม่ได้รัน API Worker (HTTP ${response.status}) — กรุณา Deploy โปรเจกต์พร้อมไฟล์ wrangler.jsonc และ worker.ts ขึ้น Cloudflare Workers แล้วลองใหม่อีกครั้ง`
            );
          }
          throw new Error(
            data?.error ||
              `ไม่สามารถเชื่อมต่อ API ได้ (HTTP ${response.status}) กรุณารอสักครู่แล้วกด "เช็ค ATH" ใหม่อีกครั้ง`
          );
        }

        if (!data || !Array.isArray(data.results)) {
          throw new Error(
            'ไม่ได้รับข้อมูลจากเซิร์ฟเวอร์ (Empty response) — หากใช้ Shared Link กรุณากด Share > Update link ก่อนใช้งาน'
          );
        }

        allResults.push(...data.results);
        if (data.checkedAt) latestCheckedAt = data.checkedAt;
        setAthResults([...allResults]);
      }

      const results = allResults;
      setAthResults(results);
      setAthLastCheckedAt(latestCheckedAt);

      try {
        localStorage.setItem(
          cacheKey,
          JSON.stringify({ checkedAt: latestCheckedAt, results })
        );
      } catch {
        // Ignore storage errors
      }

      // Trigger browser notification once per day per stock hitting ATH or within threshold
      if (
        browserAlertsEnabled &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        const todayKey = `ath_notified_${new Date().toDateString()}`;
        let notified: string[] = [];
        try {
          notified = JSON.parse(localStorage.getItem(todayKey) || '[]');
        } catch {
          notified = [];
        }

        const hits = results.filter(
          r =>
            !r.error &&
            r.athPrice > 0 &&
            (r.isNewAthToday || r.distancePct >= -Math.abs(athThresholdPct)) &&
            !notified.includes(r.ticker)
        );

        if (hits.length > 0) {
          const summary = hits
            .slice(0, 4)
            .map(h => `${h.ticker} $${h.currentPrice.toFixed(2)} (${h.isNewAthToday || h.distancePct >= -0.5 ? 'NEW ATH!' : `${h.distancePct}%`})`)
            .join(', ');
          new Notification('🏆 แจ้งเตือน Stock All-Time High (Google Finance)', {
            body: hits.length > 4 ? `${summary} และอีก ${hits.length - 4} ตัว` : summary,
          });
          localStorage.setItem(
            todayKey,
            JSON.stringify([...notified, ...hits.map(h => h.ticker)])
          );
        }
      }
      return results;
    } catch (err) {
      setAthError(err instanceof Error ? err.message : 'ไม่สามารถดึงข้อมูลจาก Google Finance ได้');
      return [];
    } finally {
      setAthLoading(false);
    }
  }, [browserAlertsEnabled, athThresholdPct]);

  // Initial / on-change ATH check (uses 15-min cache, no continuous polling)
  useEffect(() => {
    if (!user || targetAthTickers.length === 0) return;
    checkAllTimeHigh(targetAthTickers, false);
  }, [user, targetAthTickers, checkAllTimeHigh]);

  const handleThresholdChange = (val: number) => {
    setAthThresholdPct(val);
    localStorage.setItem('ath_threshold_pct', String(val));
  };

  const handleToggleIncludeSold = () => {
    setAthIncludeSold(prev => {
      const next = !prev;
      localStorage.setItem('ath_include_sold', String(next));
      return next;
    });
  };

  const handleAddWatchlistTicker = (ticker: string) => {
    setAthWatchlist(prev => {
      if (prev.includes(ticker)) return prev;
      const next = [...prev, ticker];
      localStorage.setItem('ath_watchlist', JSON.stringify(next));
      return next;
    });
  };

  const handleRemoveWatchlistTicker = (ticker: string) => {
    setAthWatchlist(prev => {
      const next = prev.filter(t => t !== ticker);
      localStorage.setItem('ath_watchlist', JSON.stringify(next));
      return next;
    });
  };

  const handleToggleBrowserAlerts = async () => {
    if (!('Notification' in window)) {
      setAthError('เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน');
      return;
    }

    if (!browserAlertsEnabled) {
      const perm =
        Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission();
      if (perm === 'granted') {
        setBrowserAlertsEnabled(true);
        localStorage.setItem('ath_browser_alerts', 'true');
        setAthError(null);
      } else {
        setAthError('กรุณาอนุญาตการแจ้งเตือนในเบราว์เซอร์ก่อนเปิดใช้งาน');
      }
    } else {
      setBrowserAlertsEnabled(false);
      localStorage.setItem('ath_browser_alerts', 'false');
    }
  };

  const handleSaveAutoAthSettings = async (settings: {
    enabled: boolean;
    thresholdPct: number;
    onlyWhenMatch: boolean;
    telegramToken: string;
    telegramChatId: string;
  }) => {
    if (!user) return;
    const nextTelegram = {
      token: settings.telegramToken.trim(),
      chatId: settings.telegramChatId.trim(),
    };
    const nextAlertSettings = {
      enabled: settings.enabled,
      thresholdPct: settings.thresholdPct,
      onlyWhenMatch: settings.onlyWhenMatch,
      lastSentDate: autoLastSentDate || undefined,
      updatedAt: new Date().toISOString(),
    };

    try {
      await setDoc(
        doc(db, 'users', user.uid),
        {
          telegram: nextTelegram,
          athAlertSettings: nextAlertSettings,
        },
        { merge: true }
      );
      setTelegramConfig(nextTelegram);
      setAutoTelegramEnabled(settings.enabled);
      setAthThresholdPct(settings.thresholdPct);
      setAutoOnlyWhenMatch(settings.onlyWhenMatch);

      localStorage.setItem('ath_auto_tg_enabled', String(settings.enabled));
      localStorage.setItem('ath_threshold_pct', String(settings.thresholdPct));
      localStorage.setItem('ath_auto_tg_only_match', String(settings.onlyWhenMatch));

      setAthTelegramStatus('✅ บันทึกการตั้งค่าแจ้งเตือน 11:30 น. สำเร็จ');
      setTimeout(() => setAthTelegramStatus(null), 5000);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
    }
  };

  const handleSendAthTelegram = async (_alerts: AthStockData[]) => {
    if (!user) return;
    setAthSendingTelegram(true);
    setAthTelegramStatus(null);

    try {
      let tg = telegramConfig;
      if (!tg.token || !tg.chatId) {
        const userDoc = await getDoc(doc(db, 'users', user.uid));
        if (userDoc.exists() && userDoc.data()?.telegram) {
          tg = userDoc.data().telegram;
          setTelegramConfig({
            token: String(tg.token || ''),
            chatId: String(tg.chatId || ''),
          });
        }
      }

      if (!tg?.token || !tg?.chatId) {
        setAthTelegramStatus('กรุณาตั้งค่า Telegram Bot Token และ Chat ID ในปุ่ม "Auto 11:30 น." หรือแท็บ AI Agent Team ก่อน');
        return;
      }

      await sendAthTelegramDirect({
        token: tg.token,
        chatId: tg.chatId,
        results: athResults,
        thresholdPct: athThresholdPct,
        onlyWhenMatch: false,
        isScheduled: false,
      });

      setAthTelegramStatus('✅ ส่งแจ้งเตือน ATH ไปที่ Telegram สำเร็จ!');
      setTimeout(() => setAthTelegramStatus(null), 5000);
    } catch (err) {
      setAthTelegramStatus(`❌ ส่ง Telegram ไม่สำเร็จ: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAthSendingTelegram(false);
    }
  };

  const handleTestAutoTelegram = async (overrides?: {
    token: string;
    chatId: string;
    thresholdPct: number;
    onlyWhenMatch: boolean;
  }) => {
    if (!user) return;
    setAthSendingTelegram(true);
    setAthTelegramStatus(null);

    try {
      const token = (overrides?.token ?? telegramConfig.token).trim();
      const chatId = (overrides?.chatId ?? telegramConfig.chatId).trim();
      const effectiveThreshold = overrides?.thresholdPct ?? athThresholdPct;
      const effectiveOnlyWhenMatch = overrides?.onlyWhenMatch ?? autoOnlyWhenMatch;

      if (!token || !chatId) {
        setAthTelegramStatus('กรุณากรอก Telegram Bot Token และ Chat ID ก่อนทดสอบส่ง');
        return;
      }

      const resultsToUse =
        athResults.length > 0
          ? athResults
          : await checkAllTimeHigh(targetAthTickers, false);

      if (resultsToUse.length === 0) {
        setAthTelegramStatus('⚠️ ยังไม่มีข้อมูลหุ้นสำหรับตรวจสอบ ATH');
        return;
      }

      const outcome = await sendAthTelegramDirect({
        token,
        chatId,
        results: resultsToUse,
        thresholdPct: effectiveThreshold,
        onlyWhenMatch: effectiveOnlyWhenMatch,
        isScheduled: true,
      });

      if (outcome.skipped) {
        setAthTelegramStatus(
          `ℹ️ ทดสอบแล้ว: วันนี้ยังไม่มีหุ้นใกล้ ATH (≤${effectiveThreshold}%) จึงไม่ส่งเข้า Telegram ตามตัวเลือกที่ตั้งไว้`
        );
      } else {
        setAthTelegramStatus('✅ ทดสอบส่งแจ้งเตือน 11:30 น. ไปที่ Telegram สำเร็จ!');
      }
      setTimeout(() => setAthTelegramStatus(null), 6000);
    } catch (err) {
      setAthTelegramStatus(`❌ ทดสอบส่งไม่สำเร็จ: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAthSendingTelegram(false);
    }
  };

  // Daily 11:30 Asia/Bangkok Auto-Scheduler (runs once per Bangkok day with zero Firestore reads while idle)
  useEffect(() => {
    if (
      !user ||
      !autoTelegramEnabled ||
      !telegramConfig.token.trim() ||
      !telegramConfig.chatId.trim() ||
      targetAthTickers.length === 0
    ) {
      return;
    }

    const checkAndRunDaily1130 = async () => {
      const { dateStr, hhmm } = getBangkokNow();
      if (hhmm < '11:30') return;
      if (
        autoLastSentDate === dateStr ||
        localStorage.getItem('ath_auto_tg_last_date') === dateStr ||
        autoTriggerLockRef.current === dateStr
      ) {
        return;
      }

      autoTriggerLockRef.current = dateStr;
      try {
        const freshResults = await checkAllTimeHigh(targetAthTickers, true);
        if (!freshResults || freshResults.length === 0) {
          autoTriggerLockRef.current = null;
          return;
        }

        const outcome = await sendAthTelegramDirect({
          token: telegramConfig.token,
          chatId: telegramConfig.chatId,
          results: freshResults,
          thresholdPct: athThresholdPct,
          onlyWhenMatch: autoOnlyWhenMatch,
          isScheduled: true,
        });

        localStorage.setItem('ath_auto_tg_last_date', dateStr);
        setAutoLastSentDate(dateStr);

        await setDoc(
          doc(db, 'users', user.uid),
          {
            athAlertSettings: {
              enabled: autoTelegramEnabled,
              thresholdPct: athThresholdPct,
              onlyWhenMatch: autoOnlyWhenMatch,
              lastSentDate: dateStr,
              updatedAt: new Date().toISOString(),
            },
          },
          { merge: true }
        );

        if (outcome.sent) {
          setAthTelegramStatus(
            `✅ ส่งแจ้งเตือน ATH อัตโนมัติรอบ 11:30 น. สำเร็จ (${outcome.matchCount} ตัวเข้าเกณฑ์)`
          );
          setTimeout(() => setAthTelegramStatus(null), 7000);
        }
      } catch (err) {
        autoTriggerLockRef.current = null;
        console.error('Auto 11:30 TH ATH Telegram error:', err);
      }
    };

    checkAndRunDaily1130();
    const timer = setInterval(checkAndRunDaily1130, 30 * 1000);
    return () => clearInterval(timer);
  }, [
    user,
    autoTelegramEnabled,
    autoOnlyWhenMatch,
    autoLastSentDate,
    telegramConfig.token,
    telegramConfig.chatId,
    athThresholdPct,
    targetAthTickers,
    checkAllTimeHigh,
  ]);

  const filteredPortfolio = useMemo(() => {
    return portfolio.filter(item => {
      const matchesSearch = item.ticker.toLowerCase().includes(searchQuery.toLowerCase());
      if (!matchesSearch) return false;
      if (portfolioAthOnly) {
        const ath = athMap.get(item.ticker);
        return Boolean(ath && !ath.error && (ath.isNewAthToday || ath.distancePct >= -Math.abs(athThresholdPct)));
      }
      return true;
    });
  }, [portfolio, searchQuery, portfolioAthOnly, athMap, athThresholdPct]);

  const filteredTransactions = useMemo(() => {
    return transactions.filter(t => {
      const matchesSearch = t.ticker?.toLowerCase().includes(searchQuery.toLowerCase().trim()) || 
                           t.note?.toLowerCase().includes(searchQuery.toLowerCase().trim());
      const normalizedType = t.type?.trim().toLowerCase();
      const matchesType = typeFilter === 'All' || normalizedType === typeFilter.toLowerCase();
      const matchesYear = yearFilter === 'All' || t.date.startsWith(yearFilter);
      return matchesSearch && matchesType && matchesYear;
    });
  }, [transactions, searchQuery, typeFilter, yearFilter]);

  const stats = useMemo(() => {
    let buy = 0;
    let sell = 0;
    let div = 0;
    let tax = 0;
    let fee = 0;

    // Main stats should be all-time to show total portfolio value
    transactions.forEach(t => {
      const amount = t.amount || (t.price && t.shares ? t.price * t.shares : 0);
      const usdAmount = t.currency === 'THB' ? amount / thbRate : amount;
      
      const normalizedType = t.type?.trim().toLowerCase() || '';
      
      if (normalizedType === 'buy') buy += usdAmount;
      else if (normalizedType === 'sell') sell += usdAmount;
      else if (normalizedType === 'dividend') div += usdAmount;
      else if (normalizedType === 'tax') tax += Math.abs(usdAmount);
      else if (normalizedType === 'fee') fee += Math.abs(usdAmount);
    });

    // Formula: Dividend + Buy - Sell - Tax - Fee
    const totalInvested = buy;
    const totalSell = sell;
    const netInvested = buy - sell;
    const totalDiv = portfolio.reduce((s, r) => s + r.divNet, 0);
    return { totalInvested, totalSell, netInvested, totalDiv };
  }, [transactions, portfolio, thbRate]);

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    transactions.forEach(t => {
      const year = t.date.split('-')[0];
      if (year && year.length === 4) years.add(year);
    });
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [transactions]);

  const filteredStats = useMemo(() => {
    return filteredTransactions.reduce((acc, t) => {
      const amount = t.amount || (t.price && t.shares ? t.price * t.shares : 0);
      const usdAmount = t.currency === 'THB' ? amount / thbRate : amount;
      
      if (t.type === 'Buy') acc.buy += usdAmount;
      else if (t.type === 'Sell') acc.sell += usdAmount;
      else if (t.type === 'Dividend') acc.dividend += usdAmount;
      else if (t.type === 'Tax' || t.type === 'Fee') acc.fee += usdAmount;
      
      return acc;
    }, { buy: 0, sell: 0, dividend: 0, fee: 0 });
  }, [filteredTransactions, thbRate]);

  const handleImport = async () => {
    if (!user || importing) return;
    
    setImporting(true);
    setImportStatus({ type: null, message: 'Checking for duplicates...' });
    
    try {
      // Create fingerprints for existing transactions to avoid duplicates
      const getFingerprint = (t: any) => `${t.date}|${t.ticker}|${t.type}|${t.amount}|${t.currency}|${t.price}|${t.shares}`;
      
      const existingKeys = new Set(transactions.map(getFingerprint));

      const newItems = INITIAL_DATA.filter(item => {
        const key = getFingerprint(item);
        return !existingKeys.has(key);
      });

      if (newItems.length === 0) {
        setImportStatus({ type: 'success', message: 'All data is already up to date.' });
        setTimeout(() => setImportStatus({ type: null, message: '' }), 5000);
        setImporting(false);
        return;
      }

      console.log(`Starting import of ${newItems.length} new items`);
      setImportStatus({ type: null, message: `Importing ${newItems.length} items...` });
      
      const batchSize = 100;
      for (let i = 0; i < newItems.length; i += batchSize) {
        const batch = writeBatch(db);
        const chunk = newItems.slice(i, i + batchSize);
        
        chunk.forEach(item => {
          const docRef = doc(collection(db, 'transactions'));
          batch.set(docRef, {
            ...item,
            userId: user.uid,
            createdAt: serverTimestamp()
          });
        });
        
        await batch.commit();
        const progress = Math.min(100, Math.round(((i + chunk.length) / newItems.length) * 100));
        setImportStatus({ type: null, message: `Importing... ${progress}%` });
        console.log(`Imported batch ${i / batchSize + 1}`);
      }
      
      setImportStatus({ type: 'success', message: `Successfully imported ${newItems.length} new items!` });
      setTimeout(() => setImportStatus({ type: null, message: '' }), 5000);
      await fetchTransactions();
    } catch (error) {
      console.error('Import failed', error);
      setImportStatus({ type: 'error', message: `Import failed: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setImporting(false);
    }
  };

  const handleExportCSV = () => {
    if (transactions.length === 0) return;

    const headers = ['Date', 'Type', 'Ticker', 'Amount', 'Currency', 'Price', 'Shares', 'Note'];
    const rows = transactions.map(t => [
      t.date,
      t.type,
      t.ticker || '',
      t.amount || '',
      t.currency,
      t.price || '',
      t.shares || '',
      t.note || ''
    ]);

    const csvContent = [
      headers.join(','),
      ...rows.map(row => row.map(cell => `"${cell}"`).join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `portfolio_export_${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleClearAll = async () => {
    if (!user) return;
    
    setImporting(true);
    setImportStatus({ type: null, message: 'Clearing database...' });
    
    try {
      const batchSize = 100;
      for (let i = 0; i < transactions.length; i += batchSize) {
        const batch = writeBatch(db);
        const chunk = transactions.slice(i, i + batchSize);
        chunk.forEach(t => {
          batch.delete(doc(db, 'transactions', t.id));
        });
        await batch.commit();
      }
      setImportStatus({ type: 'success', message: 'Database cleared successfully!' });
      setTimeout(() => setImportStatus({ type: null, message: '' }), 5000);
      await fetchTransactions();
    } catch (error) {
      console.error('Clear failed', error);
      setImportStatus({ type: 'error', message: `Clear failed: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setImporting(false);
    }
  };

  const handleManualImport = async (jsonStr: string) => {
    try {
      const data = JSON.parse(jsonStr);
      if (!Array.isArray(data)) throw new Error('Data must be an array of transactions');
      
      setImporting(true);
      setImportStatus({ type: null, message: 'Validating and importing...' });
      
      const batch = writeBatch(db);
      let count = 0;
      
      data.forEach(item => {
        if (!item.date || !item.type || !item.amount || !item.currency) return;
        const docRef = doc(collection(db, 'transactions'));
        batch.set(docRef, {
          ...item,
          userId: user?.uid,
          createdAt: serverTimestamp()
        });
        count++;
      });
      
      await batch.commit();
      setImportStatus({ type: 'success', message: `Successfully imported ${count} items!` });
      setIsImportModalOpen(false);
      await fetchTransactions();
    } catch (error) {
      setImportStatus({ type: 'error', message: `Import failed: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setImporting(false);
    }
  };

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!user) return;

    const formData = new FormData(e.currentTarget);
    const data = {
      userId: user.uid,
      date: formData.get('date') as string,
      type: formData.get('type') as TransactionType,
      ticker: (formData.get('ticker') as string).toUpperCase(),
      amount: parseFloat(formData.get('amount') as string),
      currency: formData.get('currency') as Currency,
      price: formData.get('price') ? parseFloat(formData.get('price') as string) : null,
      shares: formData.get('shares') ? parseFloat(formData.get('shares') as string) : null,
      note: formData.get('note') as string,
      createdAt: serverTimestamp()
    };

    try {
      if (editingTransaction) {
        await updateDoc(doc(db, 'transactions', editingTransaction.id), data);
      } else {
        await addDoc(collection(db, 'transactions'), data);
      }
      setIsModalOpen(false);
      setEditingTransaction(null);
      await fetchTransactions();
    } catch (error) {
      handleFirestoreError(error, editingTransaction ? OperationType.UPDATE : OperationType.CREATE, 'transactions');
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to delete this transaction?')) return;
    try {
      await deleteDoc(doc(db, 'transactions', id));
      await fetchTransactions();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `transactions/${id}`);
    }
  };

  const formatDate = (dateStr: string, formatStr: string) => {
    try {
      const date = new Date(dateStr.replace(' ', 'T'));
      if (isNaN(date.getTime())) return 'Invalid Date';
      return format(date, formatStr);
    } catch (e) {
      return 'Invalid Date';
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="w-12 h-12 border-4 border-emerald-500/20 border-t-emerald-500 rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center shadow-2xl"
        >
          <div className="w-20 h-20 bg-emerald-500/10 rounded-3xl flex items-center justify-center mx-auto mb-8 rotate-3">
            <TrendingUp className="w-10 h-10 text-emerald-500" />
          </div>
          <h1 className="text-3xl font-bold text-white mb-4">Investment Tracker</h1>
          <p className="text-slate-400 mb-10 leading-relaxed">
            Track your portfolio across currencies with real-time updates and minimal design.
          </p>
          <button
            onClick={async () => {
              try {
                await signIn();
              } catch (error: any) {
                console.error("Login Error:", error);
                alert(`Login failed: ${error.message}\n\nPlease try opening this app in a New Tab or a standard browser (Safari/Chrome). Note: This app requires the domain to be added to Firebase Authorized Domains.`);
              }
            }}
            className="w-full py-4 px-6 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-2xl transition-all active:scale-95 flex items-center justify-center gap-3"
          >
            <img src="https://www.google.com/favicon.ico" className="w-5 h-5" alt="Google" />
            Sign in with Google
          </button>
          
          <div className="mt-8 text-xs text-slate-600">
            <p><strong>Troubleshooting Shared Links:</strong></p>
            <p>1. If you just made code changes, you must click <strong>"Share" &gt; "Update link"</strong> in AI Studio again.</p>
            <p>2. Add the URL domain to <strong>Firebase &gt; Authentication &gt; Settings &gt; Authorized domains</strong>.</p>
            <p>Build Update: {new Date().toLocaleString()}</p>
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 font-sans selection:bg-emerald-500/30">
        <AnimatePresence>
          {connectionError && (
            <motion.div 
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="bg-rose-500/10 border-b border-rose-500/20 px-4 py-2 text-center"
            >
              <div className="max-w-7xl mx-auto flex items-center justify-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-500" />
                <span className="text-xs font-medium text-rose-200">{connectionError}</span>
                <button 
                  onClick={() => window.location.reload()}
                  className="text-[10px] font-bold uppercase tracking-widest text-rose-500 hover:text-rose-400 ml-2 border border-rose-500/30 px-2 py-0.5 rounded-lg"
                >
                  Refresh
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Header */}
        <header className="sticky top-0 z-40 bg-slate-950/80 backdrop-blur-xl border-b border-slate-800/50">
          <div className="max-w-7xl mx-auto px-4 h-20 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 sm:gap-3">
              <div className="w-10 h-10 bg-emerald-500 rounded-xl flex items-center justify-center shadow-lg shadow-emerald-500/20 shrink-0">
                <TrendingUp className="w-6 h-6 text-slate-950" />
              </div>
              <h1 className="text-lg sm:text-xl font-bold bg-gradient-to-r from-white to-slate-400 bg-clip-text text-transparent hidden xs:block">
                Dime! Tracker
              </h1>

              <div className="h-8 w-px bg-slate-800 mx-1 sm:mx-2 hidden sm:block" />

              <div className="flex items-center gap-2 bg-slate-900/50 px-2 sm:px-3 py-1.5 rounded-xl border border-slate-800/50">
                <span className="text-[9px] sm:text-[10px] font-bold text-slate-500 uppercase tracking-wider">USD/THB</span>
                <div className="flex items-center gap-1">
                  <input 
                    type="number" 
                    value={thbRate}
                    onChange={(e) => setThbRate(parseFloat(e.target.value) || 0)}
                    className="w-10 sm:w-12 bg-transparent text-xs font-bold text-emerald-400 focus:outline-none text-right"
                  />
                  <span className="text-[10px] text-slate-500 font-bold">฿</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-4">
              <div className="hidden lg:flex flex-col items-end mr-2">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Database Status</span>
                <span className="text-xs font-mono text-emerald-500 flex items-center gap-1.5">
                  <div className="w-1.5 h-1.5 bg-emerald-500 rounded-full shadow-[0_0_8px_rgba(16,185,129,0.5)]" />
                  {transactions.length} Records | Latest: {transactions.length > 0 ? formatDate(transactions[0].date, 'MMM d, yyyy') : 'None'}
                </span>
              </div>
              <div className="hidden md:flex items-center gap-2 px-3 py-1.5 bg-slate-900 border border-slate-800 rounded-full">
                <div className="w-2 h-2 bg-emerald-500 rounded-full" />
                <span className="text-xs font-medium text-slate-400">On-Demand Sync</span>
              </div>
                <div className="flex items-center gap-2">
                  <button 
                    onClick={handleExportCSV}
                    className="p-2 hover:bg-slate-900 rounded-xl transition-colors text-slate-400 hover:text-white"
                    title="Export CSV"
                  >
                    <Download className="w-5 h-5" />
                  </button>
                  <button 
                    onClick={() => setIsImportModalOpen(true)}
                    className="p-2 hover:bg-slate-900 rounded-xl transition-colors text-slate-400 hover:text-white"
                    title="Manual Import"
                  >
                    <FileJson className="w-5 h-5" />
                  </button>
                  <button 
                    onClick={logOut}
                    className="p-2 hover:bg-slate-900 rounded-xl transition-colors text-slate-400 hover:text-white"
                  >
                    <LogOut className="w-5 h-5" />
                  </button>
                </div>
              <img src={user.photoURL || ''} className="w-9 h-9 rounded-full border border-slate-800" alt="Avatar" />
            </div>
          </div>
        </header>

        <main className="max-w-7xl mx-auto px-4 py-8">
          {/* Stats Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <StatCard 
              label="Total Invested" 
              value={`$${stats.totalInvested.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              icon={<DollarSign className="w-5 h-5 text-emerald-500" />}
              trend={showThbConverted ? `≈ ฿${(stats.totalInvested * thbRate).toLocaleString()}` : undefined}
            />
            <StatCard 
              label="Total Sell" 
              value={`$${stats.totalSell.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              icon={<TrendingUp className="w-5 h-5 text-rose-500" />}
              positive={false}
            />
            <StatCard 
              label="Net Invested" 
              value={`$${stats.netInvested.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              icon={<TrendingUp className="w-5 h-5 text-slate-500" />}
            />
            <StatCard 
              label="Net Dividends" 
              value={`$${stats.totalDiv.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              icon={<PieChart className="w-5 h-5 text-amber-500" />}
              positive={stats.totalDiv >= 0}
            />
          </div>

          {/* All-Time High (Google Finance) Alerts Banner */}
          <AthAlertsPanel
            athResults={athResults}
            loading={athLoading}
            error={athError}
            lastCheckedAt={athLastCheckedAt}
            thresholdPct={athThresholdPct}
            onThresholdChange={handleThresholdChange}
            includeSold={athIncludeSold}
            onToggleIncludeSold={handleToggleIncludeSold}
            watchlist={athWatchlist}
            onAddWatchlistTicker={handleAddWatchlistTicker}
            onRemoveWatchlistTicker={handleRemoveWatchlistTicker}
            onRefresh={() => checkAllTimeHigh(targetAthTickers, true)}
            onSendTelegram={handleSendAthTelegram}
            telegramStatus={athTelegramStatus}
            sendingTelegram={athSendingTelegram}
            browserAlertsEnabled={browserAlertsEnabled}
            onToggleBrowserAlerts={handleToggleBrowserAlerts}
            heldTickersSet={heldTickersSet}
            autoTelegramEnabled={autoTelegramEnabled}
            autoOnlyWhenMatch={autoOnlyWhenMatch}
            autoLastSentDate={autoLastSentDate}
            telegramToken={telegramConfig.token}
            telegramChatId={telegramConfig.chatId}
            targetTickers={targetAthTickers}
            onSaveAutoSettings={handleSaveAutoAthSettings}
            onTestAutoTelegram={handleTestAutoTelegram}
          />


          {/* Controls */}
          <div className="flex flex-col sm:flex-row gap-3 mb-4">
            <div className="relative flex-1">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-500" />
              <input 
                type="text"
                placeholder="Search ticker or notes..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-12 pr-4 py-3 bg-slate-900 border border-slate-800 rounded-2xl focus:outline-none focus:ring-2 focus:ring-emerald-500/50 transition-all text-sm sm:text-base"
              />
            </div>
            <div className="flex gap-2 items-center overflow-x-auto pb-2 sm:pb-0 no-scrollbar">
              {importStatus.message && (
                <motion.div 
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className={cn(
                    "text-xs px-3 py-2 rounded-xl flex items-center gap-2 mr-2",
                    importStatus.type === 'success' ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20" :
                    importStatus.type === 'error' ? "bg-rose-500/10 text-rose-400 border border-rose-500/20" :
                    "bg-blue-500/10 text-blue-400 border border-blue-500/20"
                  )}
                >
                  {importStatus.type === 'success' && <CheckCircle2 className="w-3 h-3" />}
                  {importStatus.type === 'error' && <AlertCircle className="w-3 h-3" />}
                  {!importStatus.type && <RefreshCw className="w-3 h-3 animate-spin" />}
                  {importStatus.message}
                </motion.div>
              )}
              <button 
                onClick={() => setShowThbConverted(!showThbConverted)}
                className={cn(
                  "px-4 py-3 rounded-2xl border transition-all flex items-center gap-2 font-medium",
                  showThbConverted ? "bg-emerald-500 border-emerald-500 text-slate-950" : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                )}
              >
                ฿ THB
              </button>
              <button 
                onClick={handleImport}
                disabled={importing}
                className="px-4 py-3 bg-slate-900 border border-slate-800 text-slate-400 hover:text-white rounded-2xl transition-all flex items-center gap-2 disabled:opacity-50"
              >
                <History className={cn("w-5 h-5", importing && "animate-spin")} />
                {importing ? 'Importing...' : 'Import Data'}
              </button>
              <button 
                onClick={handleClearAll}
                disabled={importing || transactions.length === 0}
                className="px-4 py-3 bg-rose-500/10 border border-rose-500/20 text-rose-400 hover:bg-rose-500/20 rounded-2xl transition-all flex items-center gap-2 disabled:opacity-50"
                title="Clear all data"
              >
                <Trash2 className="w-5 h-5" />
                Clear All
              </button>
              <button 
                onClick={() => {
                  setEditingTransaction(null);
                  setIsModalOpen(true);
                }}
                className="px-6 py-3 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-2xl transition-all flex items-center gap-2 shadow-lg shadow-emerald-500/20"
              >
                <Plus className="w-5 h-5" />
                Add New
              </button>
            </div>
          </div>

          {/* Filter Bar & Summary */}
          <div className="flex flex-col lg:flex-row gap-4 mb-8 items-start lg:items-center justify-between">
            <div className="flex flex-wrap gap-3 items-center">
              <div className="flex flex-wrap gap-1.5">
                {(['All', 'Buy', 'Sell', 'Dividend', 'Tax', 'Fee'] as const).map((type) => (
                  <button
                    key={type}
                    onClick={() => setTypeFilter(type)}
                    className={cn(
                      "px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all border",
                      typeFilter === type 
                        ? "bg-emerald-500 border-emerald-500 text-slate-950" 
                        : "bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300"
                    )}
                  >
                    {type}
                  </button>
                ))}
              </div>

              <div className="h-6 w-px bg-slate-800 hidden sm:block" />

              <div className="flex items-center gap-2">
                <Filter className="w-4 h-4 text-slate-500" />
                <select
                  value={yearFilter}
                  onChange={(e) => setYearFilter(e.target.value)}
                  className="bg-slate-900 border border-slate-800 text-slate-300 text-xs sm:text-sm font-bold px-3 py-2 rounded-xl focus:outline-none focus:border-emerald-500 transition-all"
                >
                  <option value="All">All Years</option>
                  {availableYears.map(year => (
                    <option key={year} value={year}>{year}</option>
                  ))}
                </select>
              </div>
            </div>

            {filteredTransactions.length > 0 && (
              <div className="flex flex-wrap gap-3 sm:gap-4 px-3 sm:px-4 py-2 bg-slate-900/50 border border-slate-800/50 rounded-2xl w-full lg:w-auto">
                {filteredStats.buy > 0 && (
                  <div className="flex flex-col">
                    <span className="text-[10px] text-slate-500 uppercase font-bold">Total Buy</span>
                    <span className="text-sm font-mono text-emerald-400">${filteredStats.buy.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                  </div>
                )}
                {filteredStats.sell > 0 && (
                  <div className="flex flex-col">
                    <span className="text-[10px] text-slate-500 uppercase font-bold">Total Sell</span>
                    <span className="text-sm font-mono text-blue-400">${filteredStats.sell.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                  </div>
                )}
                {filteredStats.dividend > 0 && (
                  <div className="flex flex-col">
                    <span className="text-[10px] text-slate-500 uppercase font-bold">Total Div</span>
                    <span className="text-sm font-mono text-amber-400">${filteredStats.dividend.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                  </div>
                )}
                {filteredStats.fee > 0 && (
                  <div className="flex flex-col">
                    <span className="text-[10px] text-slate-500 uppercase font-bold">Total Fee/Tax</span>
                    <span className="text-sm font-mono text-rose-400">${filteredStats.fee.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                  </div>
                )}
                <div className="w-px h-8 bg-slate-800 mx-2 hidden sm:block" />
                <div className="flex flex-col">
                  <span className="text-[10px] text-slate-500 uppercase font-bold">Count</span>
                  <span className="text-sm font-mono text-white">{filteredTransactions.length} items</span>
                </div>
              </div>
            )}
          </div>

          {/* Tabs */}
          <div className="flex gap-1 p-1 bg-slate-900/50 rounded-2xl mb-8 w-fit border border-slate-800/50">
            <button 
              onClick={() => setActiveTab('transactions')}
              className={cn(
                "px-6 py-2.5 rounded-xl text-sm font-bold transition-all flex items-center gap-2",
                activeTab === 'transactions' ? "bg-slate-800 text-white shadow-sm" : "text-slate-500 hover:text-slate-300"
              )}
            >
              <History className="w-4 h-4" />
              Transactions
            </button>
            <button 
              onClick={() => setActiveTab('portfolio')}
              className={cn(
                "px-6 py-2.5 rounded-xl text-sm font-bold transition-all flex items-center gap-2",
                activeTab === 'portfolio' ? "bg-slate-800 text-white shadow-sm" : "text-slate-500 hover:text-slate-300"
              )}
            >
              <PieChart className="w-4 h-4" />
              Portfolio
            </button>
            <button 
              onClick={() => setActiveTab('agent')}
              className={cn(
                "px-6 py-2.5 rounded-xl text-sm font-bold transition-all flex items-center gap-2",
                activeTab === 'agent' ? "bg-emerald-500 text-slate-950 shadow-sm" : "text-slate-500 hover:text-slate-300"
              )}
            >
              <Bot className="w-4 h-4" />
              AI Agent Team
            </button>
          </div>

          {/* Content */}
          <AnimatePresence mode="wait">
            {activeTab === 'agent' ? (
              <motion.div
                key="agent"
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={{ duration: 0.2 }}
              >
                <AgentView portfolio={portfolio} />
              </motion.div>
            ) : activeTab === 'transactions' ? (
              <motion.div 
                key="transactions"
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 20 }}
                className="space-y-4"
              >
                <div className="overflow-x-auto rounded-3xl border border-slate-800 bg-slate-900/30 no-scrollbar">
                  <table className="w-full text-left border-collapse min-w-[700px]">
                    <thead>
                      <tr className="border-b border-slate-800">
                        <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Date</th>
                        <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Type</th>
                        <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Ticker</th>
                        <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Amount</th>
                        <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Price/Shares</th>
                        <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/50">
                      {filteredTransactions.map((t) => (
                        <tr key={t.id} className="hover:bg-slate-800/30 transition-colors group">
                          <td className="px-6 py-4">
                            <div className="text-sm font-medium text-white">{formatDate(t.date, 'MMM d, yyyy')}</div>
                            <div className="text-[10px] text-slate-500 font-mono uppercase">{formatDate(t.date, 'HH:mm')}</div>
                          </td>
                          <td className="px-6 py-4">
                            <span className={cn(
                              "px-2 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider",
                              t.type?.toLowerCase() === 'buy' && "bg-emerald-500/10 text-emerald-500",
                              t.type?.toLowerCase() === 'sell' && "bg-rose-500/10 text-rose-500",
                              t.type?.toLowerCase() === 'dividend' && "bg-amber-500/10 text-amber-500",
                              t.type?.toLowerCase() === 'tax' && "bg-red-500/10 text-red-500",
                              t.type?.toLowerCase() === 'fee' && "bg-slate-500/10 text-slate-500"
                            )}>
                              {t.type}
                            </span>
                          </td>
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-3">
                              {t.ticker && t.ticker !== '—' && (
                                <TickerLogo ticker={t.ticker} className="w-6 h-6 text-[10px]" />
                              )}
                              <div className="text-sm font-bold text-emerald-400 font-mono">{t.ticker || '—'}</div>
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <div className={cn(
                              "text-sm font-bold font-mono",
                              t.type?.toLowerCase() === 'buy' ? "text-emerald-400" : t.type?.toLowerCase() === 'sell' ? "text-rose-400" : "text-white"
                            )}>
                              ${t.amount !== null ? t.amount.toLocaleString(undefined, { minimumFractionDigits: 2 }) : '0.00'}
                            </div>
                            {showThbConverted && t.currency === 'USD' && t.amount !== null && (
                              <div className="text-[10px] text-slate-500 font-mono">≈ ฿{(t.amount * thbRate).toLocaleString()}</div>
                            )}
                            {t.currency === 'THB' && t.amount !== null && (
                              <div className="text-[10px] text-slate-500 font-mono">฿{t.amount.toLocaleString()}</div>
                            )}
                          </td>
                          <td className="px-6 py-4">
                            <div className="text-xs text-slate-300 font-mono">
                              {t.price ? `$${t.price.toLocaleString()}` : '—'}
                            </div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              {t.shares ? `${t.shares.toLocaleString()} shares` : ''}
                            </div>
                          </td>
                          <td className="px-6 py-4 text-right">
                            <div className="flex items-center justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                              <button 
                                onClick={() => {
                                  setEditingTransaction(t);
                                  setIsModalOpen(true);
                                }}
                                className="p-2 hover:bg-slate-700 rounded-lg text-slate-400 hover:text-white"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              <button 
                                onClick={() => handleDelete(t.id)}
                                className="p-2 hover:bg-red-500/10 rounded-lg text-slate-400 hover:text-red-400"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {filteredTransactions.length === 0 && (
                    <div className="py-20 text-center">
                      <div className="w-16 h-16 bg-slate-800 rounded-full flex items-center justify-center mx-auto mb-4">
                        <Search className="w-8 h-8 text-slate-600" />
                      </div>
                      <p className="text-slate-500">No transactions found</p>
                    </div>
                  )}
                </div>
              </motion.div>
            ) : (
              <motion.div 
                key="portfolio"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPortfolioAthOnly(false)}
                      className={cn(
                        "px-3.5 py-2 rounded-xl text-xs font-bold border transition-all",
                        !portfolioAthOnly
                          ? "bg-slate-800 border-slate-700 text-white"
                          : "bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300"
                      )}
                    >
                      หุ้นทั้งหมด ({portfolio.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPortfolioAthOnly(true)}
                      className={cn(
                        "px-3.5 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5",
                        portfolioAthOnly
                          ? "bg-amber-500 border-amber-500 text-slate-950"
                          : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                      )}
                    >
                      <Trophy className="w-3.5 h-3.5" />
                      ทำ ATH / ใกล้ ATH (≤{athThresholdPct}%)
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredPortfolio.map((item) => {
                    const ath = athMap.get(item.ticker);
                    const hasValidAth = Boolean(ath && !ath.error && ath.athPrice > 0);
                    const isAtAth = Boolean(hasValidAth && (ath!.isNewAthToday || ath!.distancePct >= -0.5));
                    const isNearAth = Boolean(hasValidAth && !isAtAth && ath!.distancePct >= -Math.abs(athThresholdPct));

                    return (
                    <div
                      key={item.ticker}
                      className={cn(
                        "bg-slate-900 border rounded-3xl p-6 transition-all group",
                        isAtAth
                          ? "border-amber-500/40 shadow-lg shadow-amber-500/5"
                          : isNearAth
                          ? "border-emerald-500/40"
                          : "border-slate-800 hover:border-emerald-500/30"
                      )}
                    >
                      <div className="flex justify-between items-start mb-5 gap-2">
                        <div className="flex items-center gap-3">
                          <TickerLogo ticker={item.ticker} className="w-10 h-10 text-sm shadow-md shadow-black/20" />
                          <div>
                            <h3 className="text-2xl font-bold text-emerald-400 font-mono">{item.ticker}</h3>
                            <p className="text-xs text-slate-500 font-medium uppercase tracking-wider">Holding: {item.sharesHeld.toLocaleString(undefined, { maximumFractionDigits: 4 })} shares</p>
                          </div>
                        </div>
                        {hasValidAth && (
                          <a
                            href={ath!.googleFinanceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={cn(
                              "px-2.5 py-1 rounded-xl text-[10px] font-bold flex items-center gap-1 shrink-0 transition-opacity hover:opacity-80",
                              isAtAth
                                ? "bg-amber-500 text-slate-950"
                                : isNearAth
                                ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                                : "bg-slate-800 text-slate-400"
                            )}
                            title="เปิดดูบน Google Finance"
                          >
                            {isAtAth ? '🏆 ATH!' : `${ath!.distancePct}% ATH`}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>

                      {hasValidAth && (
                        <div className="mb-4 p-3 rounded-2xl bg-slate-950/70 border border-slate-800/80 space-y-2">
                          <div className="flex justify-between items-center text-xs">
                            <span className="text-slate-500">ราคาล่าสุด (Google Finance)</span>
                            <span className="font-mono font-bold text-white">
                              ${ath!.currentPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              <span className={cn("ml-1.5 text-[10px]", ath!.dayChangePercent >= 0 ? "text-emerald-400" : "text-rose-400")}>
                                {ath!.dayChangePercent >= 0 ? '+' : ''}{ath!.dayChangePercent.toFixed(2)}%
                              </span>
                            </span>
                          </div>
                          <div className="flex justify-between items-center text-xs">
                            <span className="text-slate-500">All-Time High ({ath!.athDate})</span>
                            <span className="font-mono font-bold text-amber-400">
                              ${ath!.athPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className={cn(
                                "h-full rounded-full",
                                isAtAth ? "bg-amber-400" : isNearAth ? "bg-emerald-400" : "bg-slate-600"
                              )}
                              style={{ width: `${Math.min(100, Math.max(0, (ath!.currentPrice / ath!.athPrice) * 100))}%` }}
                            />
                          </div>
                        </div>
                      )}
                      
                      <div className="space-y-4">
                        <div className="flex justify-between text-sm">
                          <span className="text-slate-500">Avg Cost</span>
                          <span className="font-mono text-white">${item.avgCostPerShare.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                        </div>
                        <div className="flex justify-between text-sm">
                          <span className="text-slate-500">Total Buy</span>
                          <span className="font-mono text-emerald-400">${item.totalCostUSD.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                        </div>
                        <div className="flex justify-between text-sm">
                          <span className="text-slate-500">Total Sell</span>
                          <span className="font-mono text-rose-400">${item.totalSellUSD.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                        </div>
                        <div className="flex justify-between text-sm">
                          <span className="text-slate-500">Net Dividends</span>
                          <span className="font-mono text-white">
                            {item.divNet >= 0 ? '+' : ''}${item.divNet.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                          </span>
                        </div>
                        <div className="h-px bg-slate-800" />
                        <div className="flex justify-between text-sm">
                          <span className="text-slate-500">Net Invested</span>
                          <span className="font-mono text-amber-400 font-bold">
                            ${(item.totalCostUSD - item.totalSellUSD).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                          </span>
                        </div>
                      </div>
                    </div>
                    );
                  })}
                  {filteredPortfolio.length === 0 && (
                    <div className="col-span-full py-20 text-center bg-slate-900/30 border border-slate-800 rounded-3xl">
                      <p className="text-slate-500">
                        {portfolioAthOnly ? 'ยังไม่มีหุ้นที่ทำ ATH หรือใกล้ ATH ตามเงื่อนไข' : 'No portfolio data available'}
                      </p>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        {/* Modal */}
        <AnimatePresence>
          {isModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <motion.div 
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setIsModalOpen(false)}
                className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm"
              />
              <motion.div 
                initial={{ opacity: 0, scale: 0.95, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 20 }}
                className="relative w-full max-w-xl bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden"
              >
                <div className="px-8 py-6 border-b border-slate-800 flex items-center justify-between">
                  <h2 className="text-xl font-bold text-white">
                    {editingTransaction ? 'Edit Transaction' : 'Add New Transaction'}
                  </h2>
                  <button onClick={() => setIsModalOpen(false)} className="p-2 hover:bg-slate-800 rounded-xl transition-colors">
                    <X className="w-5 h-5 text-slate-500" />
                  </button>
                </div>

                <form onSubmit={handleSave} className="p-8 space-y-6">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Type</label>
                      <select 
                        name="type" 
                        defaultValue={editingTransaction?.type || 'Buy'}
                        className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                      >
                        <option value="Buy">Buy</option>
                        <option value="Sell">Sell</option>
                        <option value="Dividend">Dividend</option>
                        <option value="Tax">Withholding Tax</option>
                        <option value="Fee">Fee</option>
                      </select>
                    </div>
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Ticker</label>
                      <input 
                        name="ticker" 
                        type="text"
                        defaultValue={editingTransaction?.ticker || ''}
                        placeholder="e.g. JEPQ"
                        className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/50 font-mono uppercase"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Amount</label>
                      <input 
                        name="amount" 
                        type="number"
                        step="0.01"
                        required
                        defaultValue={editingTransaction?.amount || ''}
                        className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/50 font-mono"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Currency</label>
                      <select 
                        name="currency" 
                        defaultValue={editingTransaction?.currency || 'USD'}
                        className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                      >
                        <option value="USD">USD</option>
                        <option value="THB">THB</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Price (Optional)</label>
                      <input 
                        name="price" 
                        type="number"
                        step="0.0001"
                        defaultValue={editingTransaction?.price || ''}
                        className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/50 font-mono"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Shares (Optional)</label>
                      <input 
                        name="shares" 
                        type="number"
                        step="0.0000001"
                        defaultValue={editingTransaction?.shares || ''}
                        className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/50 font-mono"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Date & Time</label>
                    <input 
                      name="date" 
                      type="datetime-local"
                      required
                      defaultValue={editingTransaction?.date || new Date().toISOString().slice(0, 16)}
                      className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Note</label>
                    <input 
                      name="note" 
                      type="text"
                      defaultValue={editingTransaction?.note || ''}
                      placeholder="Add a note..."
                      className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                    />
                  </div>

                  <div className="pt-4 flex gap-3">
                    <button 
                      type="button"
                      onClick={() => setIsModalOpen(false)}
                      className="flex-1 py-4 px-6 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-2xl transition-all"
                    >
                      Cancel
                    </button>
                    <button 
                      type="submit"
                      className="flex-[2] py-4 px-6 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-2xl transition-all shadow-lg shadow-emerald-500/20"
                    >
                      {editingTransaction ? 'Update Transaction' : 'Save Transaction'}
                    </button>
                  </div>
                </form>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Manual Import Modal */}
        <AnimatePresence>
          {isImportModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
              <motion.div 
                initial={{ opacity: 0, scale: 0.9, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: 20 }}
                className="bg-slate-900 border border-slate-800 w-full max-w-2xl rounded-3xl p-8 shadow-2xl"
              >
                <div className="flex items-center justify-between mb-8">
                  <h2 className="text-2xl font-bold text-white flex items-center gap-3">
                    <FileJson className="w-7 h-7 text-emerald-500" />
                    Manual Data Import
                  </h2>
                  <button onClick={() => setIsImportModalOpen(false)} className="p-2 hover:bg-slate-800 rounded-xl transition-colors">
                    <X className="w-6 h-6 text-slate-400" />
                  </button>
                </div>

                <div className="space-y-6">
                  <div className="p-4 bg-slate-950 border border-slate-800 rounded-2xl">
                    <p className="text-sm text-slate-400 mb-2">Paste your transaction data in JSON format here. Example:</p>
                    <pre className="text-[10px] text-emerald-500/70 overflow-x-auto">
                      {`[{ "date": "2025-07-02 10:00", "type": "Buy", "ticker": "AAPL", "amount": 150.00, "currency": "USD" }]`}
                    </pre>
                  </div>

                  <textarea 
                    id="manual-import-data"
                    className="w-full h-64 px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/50 font-mono text-sm"
                    placeholder="Paste JSON array here..."
                  />

                  <div className="flex gap-3">
                    <button 
                      onClick={() => setIsImportModalOpen(false)}
                      className="flex-1 py-4 px-6 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-2xl transition-all"
                    >
                      Cancel
                    </button>
                    <button 
                      onClick={() => {
                        const textarea = document.getElementById('manual-import-data') as HTMLTextAreaElement;
                        handleManualImport(textarea.value);
                      }}
                      disabled={importing}
                      className="flex-[2] py-4 px-6 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold rounded-2xl transition-all shadow-lg shadow-emerald-500/20"
                    >
                      {importing ? 'Importing...' : 'Start Import'}
                    </button>
                  </div>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </div>
  );
}

function StatCard({ label, value, icon, trend, positive }: { label: string, value: string, icon: React.ReactNode, trend?: string, positive?: boolean }) {
  return (
    <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <div className="w-10 h-10 bg-slate-950 border border-slate-800 rounded-xl flex items-center justify-center">
          {icon}
        </div>
        {trend && (
          <span className="text-[10px] font-bold text-slate-500 font-mono">{trend}</span>
        )}
      </div>
      <div className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">{label}</div>
      <div className={cn(
        "text-2xl font-bold font-mono",
        positive === true && "text-emerald-400",
        positive === false && "text-red-400",
        positive === undefined && "text-white"
      )}>
        {value}
      </div>
    </div>
  );
}
