import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  Fingerprint,
  History,
  Lock,
  LockOpen,
  PictureInPicture2,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  BinanceBridgeStatus,
  BinancePreflightResult,
  Candle,
  CatalystIntelPayload,
  FuturesMetrics,
  HarvestPace,
  InceptionArchive,
  Lang,
  LiveTrade,
  MarketMode,
  NavView,
  OrderBookData,
  ServerAutopilotState,
  TickerItem,
  Timeframe,
  TradePerformanceStats,
  VaultClosedTrade,
  VaultConfig,
  VaultPosition,
} from './types/market';
import { formatCompactUsd, formatPrice, tDict } from './lib/i18n';
import {
  analyzeQuantSignal,
  computeHigherTimeframeBias,
  computeTimeAdjustedVolumeRatio,
  detectBreakoutImpulse,
  evaluatePreTradeGate,
  evaluateSniperAPlusSetup,
  resolveHarmonicDTarget,
  selectAdaptiveTradeProfile,
} from './lib/quantEngine';
import {
  buildSelfLearningProfile,
  computeDynamicTradeMargin,
  evaluateLearnedAdjustment,
} from './lib/learningEngine';
import {
  clearEnrolledBiometric,
  enrollBiometricForPin,
  hasEnrolledBiometric,
  isBiometricHardwareAvailable,
  unlockPinWithBiometric,
} from './lib/biometricVault';
import { AmbientSpaceField } from './components/AmbientSpaceField';
import { ObsidianKineticStrip } from './components/ObsidianKineticStrip';
import { ObsidianTheaterMode } from './components/ObsidianTheaterMode';
import { ObsidianMobileWidget } from './components/ObsidianMobileWidget';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { getCoinSector } from './components/ObsidianCosmosBubbles';
import { ParticleConstellationHUD } from './components/ParticleConstellationHUD';
import { LiveChartCanvas } from './components/LiveChartCanvas';
import { LiveAutoTradesDock } from './components/LiveAutoTradesDock';
import type { LiveBotEvent } from './components/LiveAutoTradesDock';
import { LearningAndAutopilotPanel } from './components/LearningAndAutopilotPanel';
import { OrderBookAndTape } from './components/OrderBookAndTape';
import { ConfluenceRadar } from './components/ConfluenceRadar';
import { CatalystIntelPanel } from './components/CatalystIntelPanel';
import { InceptionBacktestView } from './components/InceptionBacktestView';
import { DeepResearchView } from './components/DeepResearchView';
import { AutoVaultView } from './components/AutoVaultView';

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d', '1w', '1M'];
const STORAGE_KEY = 'astral_quant_vault_v2';
const PREFS_KEY = 'astral_quant_prefs_v1';

interface StoredTradingPrefs {
  executionTarget: 'PAPER' | 'BINANCE';
  harvestPace: HarvestPace;
  makerFirstEntry: boolean;
  liveEpochStartMs: number;
}

function loadTradingPrefs(): StoredTradingPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) {
      return {
        executionTarget: 'BINANCE',
        harvestPace: 'AUTO',
        makerFirstEntry: true,
        liveEpochStartMs: 0,
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredTradingPrefs>;
    return {
      executionTarget: parsed.executionTarget === 'PAPER' ? 'PAPER' : 'BINANCE',
      harvestPace:
        parsed.harvestPace === 'SCALP'
          ? 'SCALP'
          : parsed.harvestPace === 'SWING'
            ? 'SWING'
            : parsed.harvestPace === 'SNIPER_15X'
              ? 'SNIPER_15X'
              : 'AUTO',
      makerFirstEntry: parsed.makerFirstEntry !== false,
      liveEpochStartMs:
        typeof parsed.liveEpochStartMs === 'number' &&
        Number.isFinite(parsed.liveEpochStartMs) &&
        parsed.liveEpochStartMs > 0
          ? Math.floor(parsed.liveEpochStartMs)
          : 0,
    };
  } catch {
    return {
      executionTarget: 'BINANCE',
      harvestPace: 'AUTO',
      makerFirstEntry: true,
      liveEpochStartMs: 0,
    };
  }
}

const DEFAULT_CONFIG: VaultConfig = {
  autoEnabled: false,
  minConviction: 64,
  maxLeverageCap: 20,
  riskPerTradePct: 15,
  allowFutures: true,
  allowShorts: true,
  activeStrategy: 'QUANT_CONFLUENCE',
  dailyMaxLossPct: 6,
  dailyProfitTargetPct: 12,
  maxConsecutiveLosses: 3,
};

interface StoredVault {
  balanceUsd: number;
  positions: VaultPosition[];
  closedTrades: VaultClosedTrade[];
  config: VaultConfig;
}

function loadVault(): StoredVault {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        balanceUsd: 1000,
        positions: [],
        closedTrades: [],
        config: DEFAULT_CONFIG,
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredVault>;
    return {
      balanceUsd: typeof parsed.balanceUsd === 'number' ? parsed.balanceUsd : 1000,
      positions: Array.isArray(parsed.positions) ? parsed.positions : [],
      closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : [],
      config: { ...DEFAULT_CONFIG, ...(parsed.config ?? {}) },
    };
  } catch {
    return {
      balanceUsd: 1000,
      positions: [],
      closedTrades: [],
      config: DEFAULT_CONFIG,
    };
  }
}

export default function App() {
  const [lang, setLang] = useState<Lang>('ar');
  const [activeView, setActiveView] = useState<NavView>('terminal');
  const [symbol, setSymbol] = useState<string>('BTCUSDT');
  const [interval, setIntervalTf] = useState<Timeframe>('5m');
  const [marketMode, setMarketMode] = useState<MarketMode>('FUTURES');
  const [pairSearch, setPairSearch] = useState('');
  const [searchError, setSearchError] = useState<string | null>(null);

  // Live Market Data States
  const [tickers, setTickers] = useState<TickerItem[]>([]);
  const [top100Tickers, setTop100Tickers] = useState<TickerItem[]>([]);
  const [watchlistScope, setWatchlistScope] = useState<'TOP100' | 'CORE'>('TOP100');
  const [customTicker, setCustomTicker] = useState<TickerItem | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [candles1h, setCandles1h] = useState<Candle[]>([]);
  const [candles4h, setCandles4h] = useState<Candle[]>([]);
  const [candlesLoading, setCandlesLoading] = useState<boolean>(true);
  const [orderBook, setOrderBook] = useState<OrderBookData | null>(null);
  const [trades, setTrades] = useState<LiveTrade[]>([]);
  const [futures, setFutures] = useState<FuturesMetrics | null>(null);
  const [archive, setArchive] = useState<InceptionArchive | null>(null);
  const [archiveLoading, setArchiveLoading] = useState<boolean>(false);
  const [feedError, setFeedError] = useState<string | null>(null);

  // Manual Quick-Order Overrides ($10+ USDT)
  const [orderMarginUsd, setOrderMarginUsd] = useState<number>(25);
  const [manualLeverage, setManualLeverage] = useState<number>(10);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  // Two Automation Modes: Virtual (PAPER) vs Real Binance Mainnet (BINANCE)
  const [binanceStatus, setBinanceStatus] = useState<BinanceBridgeStatus | null>(null);
  const [binanceLoading, setBinanceLoading] = useState<boolean>(false);
  const [preflightResult, setPreflightResult] = useState<BinancePreflightResult | null>(null);
  const [preflightLoading, setPreflightLoading] = useState<boolean>(false);
  const [catalystIntel, setCatalystIntel] = useState<CatalystIntelPayload | null>(null);
  const [catalystLoading, setCatalystLoading] = useState<boolean>(false);
  const initialPrefs = useMemo(() => loadTradingPrefs(), []);
  const [executionTarget, setExecutionTarget] = useState<'PAPER' | 'BINANCE'>(
    initialPrefs.executionTarget
  );
  const [harvestPace, setHarvestPace] = useState<HarvestPace>(initialPrefs.harvestPace);
  const [makerFirstEntry, setMakerFirstEntry] = useState<boolean>(initialPrefs.makerFirstEntry);
  const [liveEpochStartMs, setLiveEpochStartMs] = useState<number>(initialPrefs.liveEpochStartMs);
  const [serverAutopilot, setServerAutopilot] = useState<ServerAutopilotState | null>(null);
  const [autopilotBusy, setAutopilotBusy] = useState<boolean>(false);
  const [strictPreTradeGuard, setStrictPreTradeGuard] = useState<boolean>(true);
  const [realBinancePerf, setRealBinancePerf] = useState<
    (TradePerformanceStats & { recentClosedTrades: VaultClosedTrade[] }) | null
  >(null);

  // Automated Passive-Income Vault State + Live Bot Event Log
  const initialVault = useMemo(() => loadVault(), []);
  const [balanceUsd, setBalanceUsd] = useState<number>(initialVault.balanceUsd);
  const [positions, setPositions] = useState<VaultPosition[]>(initialVault.positions);
  const [realBinancePositions, setRealBinancePositions] = useState<VaultPosition[]>([]);
  const [closedTrades, setClosedTrades] = useState<VaultClosedTrade[]>(initialVault.closedTrades);
  const [vaultConfig, setVaultConfig] = useState<VaultConfig>(initialVault.config);
  const [botEvents, setBotEvents] = useState<LiveBotEvent[]>([]);
  const [breakerBypassedAt, setBreakerBypassedAt] = useState<number>(0);
  const [obsidianTheaterOpen, setObsidianTheaterOpen] = useState<boolean>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('mode') === 'obsidian';
    } catch {
      return false;
    }
  });
  const [obsidianWidgetOpen, setObsidianWidgetOpen] = useState<boolean>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('widget') === 'obsidian';
    } catch {
      return false;
    }
  });
  const [mobileWatchlistOpen, setMobileWatchlistOpen] = useState<boolean>(false);
  const [vaultPinRequired, setVaultPinRequired] = useState<boolean>(false);
  // Vault PIN is kept strictly in React memory (never stored plaintext in localStorage/sessionStorage).
  const [vaultPin, setVaultPin] = useState<string>('');
  const [vaultPinUnlocked, setVaultPinUnlocked] = useState<boolean>(true);
  const [pinModalOpen, setPinModalOpen] = useState<boolean>(false);
  const [pinInput, setPinInput] = useState<string>('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinVerifying, setPinVerifying] = useState<boolean>(false);
  const [biometricSupported, setBiometricSupported] = useState<boolean>(false);
  const [biometricEnrolled, setBiometricEnrolled] = useState<boolean>(() => hasEnrolledBiometric());
  const [biometricBusy, setBiometricBusy] = useState<boolean>(false);
  const [biometricNotice, setBiometricNotice] = useState<string | null>(null);
  const [enrollBiometricAfterPin, setEnrollBiometricAfterPin] = useState<boolean>(true);
  const [showManualPinInput, setShowManualPinInput] = useState<boolean>(() => !hasEnrolledBiometric());

  const getVaultHeaders = useCallback((): Record<string, string> => {
    const base: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (vaultPin) {
      base['X-Vault-Pin'] = vaultPin;
    }
    return base;
  }, [vaultPin]);

  const openVaultShieldModal = useCallback(() => {
    setPinError(null);
    setBiometricNotice(null);
    const enrolled = hasEnrolledBiometric();
    setBiometricEnrolled(enrolled);
    setShowManualPinInput(!enrolled);
    setPinModalOpen(true);
  }, []);

  useEffect(() => {
    let active = true;
    // Purge any legacy plaintext PIN from sessionStorage so secrets remain memory-only or hardware-encrypted.
    try {
      sessionStorage.removeItem('astral_vault_pin_v1');
    } catch {
      // ignore
    }
    isBiometricHardwareAvailable().then((supported) => {
      if (active) setBiometricSupported(supported);
    });
    fetch('/api/security/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { pinRequired?: boolean } | null) => {
        if (!active || !data) return;
        const required = Boolean(data.pinRequired);
        setVaultPinRequired(required);
        setVaultPinUnlocked(!required);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const handleUnlockWithBiometric = useCallback(async () => {
    if (biometricBusy) return;
    setBiometricBusy(true);
    setPinError(null);
    setBiometricNotice(null);
    try {
      const bio = await unlockPinWithBiometric(lang);
      if (!bio.ok || !bio.pin) {
        const stillEnrolled = hasEnrolledBiometric();
        setBiometricEnrolled(stillEnrolled);
        if (!stillEnrolled) setShowManualPinInput(true);
        setPinError(
          bio.error ||
            (lang === 'ar'
              ? 'فشل التحقق بالبصمة — استخدم الرمز السري للدخول.'
              : 'Biometric verification failed — use manual PIN.')
        );
        setPinModalOpen(true);
        return;
      }

      const verifyRes = await fetch('/api/security/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: bio.pin }),
      });
      const data = (await verifyRes.json()) as { ok?: boolean; error?: string };

      if (verifyRes.ok && data.ok) {
        setVaultPin(bio.pin);
        setVaultPinUnlocked(true);
        setPinModalOpen(false);
        setPinInput('');
        setPinError(null);
        setActionFeedback(
          lang === 'ar'
            ? 'تم فتح درع التداول بالبصمة بنجاح ✓'
            : 'Trading Shield unlocked with Fingerprint ✓'
        );
        return;
      }

      if (verifyRes.status === 401) {
        await clearEnrolledBiometric();
        setBiometricEnrolled(false);
        setShowManualPinInput(true);
        setPinModalOpen(true);
        setPinError(
          lang === 'ar'
            ? 'تم تغيير رمز APP_ACCESS_PIN على السيرفر — أدخل الرمز الجديد مرة واحدة لإعادة ربط البصمة.'
            : 'Server APP_ACCESS_PIN changed — enter the new PIN once to re-link Fingerprint.'
        );
        return;
      }

      setPinModalOpen(true);
      setPinError(
        data.error ||
          (lang === 'ar'
            ? 'تعذّر التحقق من السيرفر حالياً.'
            : 'Could not verify with server right now.')
      );
    } catch {
      setPinModalOpen(true);
      setPinError(
        lang === 'ar'
          ? 'تعذّر التحقق بالبصمة الآن — يمكنك استخدام الرمز السري.'
          : 'Biometric unlock unavailable right now — please use PIN.'
      );
    } finally {
      setBiometricBusy(false);
    }
  }, [biometricBusy, lang]);

  const handleEnrollBiometricNow = useCallback(async () => {
    if (!vaultPinUnlocked || !vaultPin || biometricBusy) return;
    setBiometricBusy(true);
    setPinError(null);
    setBiometricNotice(null);
    try {
      const enrolled = await enrollBiometricForPin(vaultPin, lang);
      if (enrolled.ok) {
        setBiometricEnrolled(true);
        setShowManualPinInput(false);
        setBiometricNotice(
          lang === 'ar'
            ? 'تم ربط بصمة الجهاز بنجاح ✓ — من الآن تفتح الدرع بلمسة واحدة بدون باسوورد.'
            : 'Device Fingerprint / FaceID linked ✓ — 1-tap unlock is now active.'
        );
      } else {
        setPinError(
          enrolled.error ||
            (lang === 'ar' ? 'تعذّر تفعيل البصمة حالياً.' : 'Could not enable Fingerprint right now.')
        );
      }
    } finally {
      setBiometricBusy(false);
    }
  }, [vaultPinUnlocked, vaultPin, biometricBusy, lang]);

  const handleRemoveBiometric = useCallback(async () => {
    await clearEnrolledBiometric();
    setBiometricEnrolled(false);
    setShowManualPinInput(true);
    setPinError(null);
    setBiometricNotice(
      lang === 'ar'
        ? 'تم إلغاء ربط البصمة من هذا الجهاز.'
        : 'Fingerprint unlinked from this device.'
    );
  }, [lang]);

  const handleLockVaultNow = useCallback(() => {
    setVaultPin('');
    setVaultPinUnlocked(false);
    setPinError(null);
    setBiometricNotice(null);
    const enrolled = hasEnrolledBiometric();
    setBiometricEnrolled(enrolled);
    setShowManualPinInput(!enrolled);
  }, []);

  const handleVerifyVaultPin = useCallback(async () => {
    const candidate = pinInput.trim();
    if (!candidate) return;
    setPinVerifying(true);
    setPinError(null);
    setBiometricNotice(null);
    try {
      const res = await fetch('/api/security/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: candidate }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setPinError(
          data.error ||
            (lang === 'ar' ? 'رمز الحماية غير صحيح.' : 'Invalid Vault PIN.')
        );
        return;
      }
      setVaultPin(candidate);
      setVaultPinUnlocked(true);
      setPinInput('');
      setPinError(null);

      if (biometricSupported && enrollBiometricAfterPin && !biometricEnrolled) {
        setBiometricBusy(true);
        try {
          const enrolled = await enrollBiometricForPin(candidate, lang);
          if (enrolled.ok) {
            setBiometricEnrolled(true);
            setShowManualPinInput(false);
            setPinModalOpen(false);
            setActionFeedback(
              lang === 'ar'
                ? 'تم فتح الدرع وتفعيل الدخول بالبصمة على هذا الجهاز ✓'
                : 'Shield unlocked & Fingerprint enabled on this device ✓'
            );
            return;
          }
          setBiometricNotice(
            enrolled.error ||
              (lang === 'ar'
                ? 'تم فتح الدرع بنجاح، ويمكنك تفعيل البصمة لاحقاً من نفس النافذة.'
                : 'Shield unlocked — you can retry Fingerprint setup below.')
          );
          return;
        } finally {
          setBiometricBusy(false);
        }
      }

      setPinModalOpen(false);
      setActionFeedback(
        lang === 'ar' ? 'تم فتح درع التداول بنجاح ✓' : 'Trading Shield unlocked ✓'
      );
    } catch {
      setPinError(
        lang === 'ar'
          ? 'تعذّر التحقق من رمز الحماية الآن.'
          : 'Unable to verify Vault PIN right now.'
      );
    } finally {
      setPinVerifying(false);
    }
  }, [pinInput, lang, biometricSupported, enrollBiometricAfterPin, biometricEnrolled]);

  const lastAutoEntryRef = useRef<number>(0);
  const scannerBusyRef = useRef<boolean>(false);
  const trailedIdsRef = useRef<Set<string>>(new Set());
  const failedSymbolCooldownRef = useRef<Map<string, number>>(new Map());
  const btcLeaderRef = useRef<{
    regime: 'BULL_PUMP' | 'BEAR_DUMP' | 'NEUTRAL';
    movePct: number;
    volRatio: number;
    updatedAt: number;
  }>({ regime: 'NEUTRAL', movePct: 0, volRatio: 1, updatedAt: 0 });
  const t = tDict(lang);

  const pushEvent = useCallback(
    (kind: LiveBotEvent['kind'], textAr: string, textEn: string) => {
      setBotEvents((prev) => {
        const nowTs = Date.now();
        // Deduplicate identical consecutive SCAN messages within 45s so the log stays crisp & readable
        if (
          kind === 'SCAN' &&
          prev[0] &&
          prev[0].kind === 'SCAN' &&
          prev[0].textAr === textAr &&
          nowTs - prev[0].time < 45_000
        ) {
          return [{ ...prev[0], time: nowTs }, ...prev.slice(1)];
        }
        return [
          {
            id: `${nowTs}-${Math.random().toString(36).slice(2, 6)}`,
            time: nowTs,
            kind,
            textAr,
            textEn,
          },
          ...prev.slice(0, 29),
        ];
      });
    },
    []
  );

  // Keep HTML dir & lang synced
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  // Persist Real/Virtual mode, pace, Maker-First entry, and Real Binance start epoch
  useEffect(() => {
    try {
      localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({ executionTarget, harvestPace, makerFirstEntry, liveEpochStartMs })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [executionTarget, harvestPace, makerFirstEntry, liveEpochStartMs]);

  // Persist vault to localStorage
  useEffect(() => {
    try {
      const payload: StoredVault = {
        balanceUsd,
        positions,
        closedTrades: closedTrades.slice(0, 120),
        config: vaultConfig,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota exceptions
    }
  }, [balanceUsd, positions, closedTrades, vaultConfig]);

  // Fetch Watchlist Tickers (fast live polling every 2s for crisp live PnL movement)
  useEffect(() => {
    let active = true;
    async function loadTickers() {
      try {
        const res = await fetch('/api/market/tickers');
        if (!res.ok) throw new Error('Feed error');
        const data = (await res.json()) as { tickers: TickerItem[] };
        if (active && Array.isArray(data.tickers)) {
          setTickers(data.tickers);
          setFeedError(null);
        }
      } catch {
        if (active) {
          setFeedError(
            lang === 'ar'
              ? 'تعذر الاتصال ببث الأسعار اللحظي — جارٍ إعادة المحاولة'
              : 'Live market feed interrupted — retrying'
          );
        }
      }
    }
    loadTickers();
    const timer = window.setInterval(loadTickers, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [lang]);

  // BTC Market-Leader 5m Impulse Compass (uses free public klines — detects sudden BTC pumps/dumps to ride altcoin breakouts!)
  useEffect(() => {
    let active = true;
    async function pollBtcLeader() {
      try {
        const res = await fetch('/api/market/klines?symbol=BTCUSDT&interval=5m&limit=40');
        if (!res.ok) return;
        const data = (await res.json()) as { candles?: Candle[] };
        const bars = data.candles ?? [];
        if (!active || bars.length < 22) return;

        const imp = detectBreakoutImpulse(bars);
        let nextRegime: 'BULL_PUMP' | 'BEAR_DUMP' | 'NEUTRAL' = 'NEUTRAL';
        if (imp.side === 'LONG' || (imp.movePct3Bars >= 0.42 && imp.volRatio >= 1.15)) {
          nextRegime = 'BULL_PUMP';
        } else if (imp.side === 'SHORT' || (imp.movePct3Bars <= -0.42 && imp.volRatio >= 1.15)) {
          nextRegime = 'BEAR_DUMP';
        }

        const prevRegime = btcLeaderRef.current.regime;
        btcLeaderRef.current = {
          regime: nextRegime,
          movePct: imp.movePct3Bars,
          volRatio: imp.volRatio,
          updatedAt: Date.now(),
        };

        if (nextRegime !== prevRegime && nextRegime !== 'NEUTRAL') {
          if (nextRegime === 'BULL_PUMP') {
            pushEvent(
              'SCAN',
              `بوصلة البيتكوين رصدت انفجاراً صعودياً (+${imp.movePct3Bars.toFixed(2)}% · حجم ${imp.volRatio.toFixed(1)}x) — أولوية الشراء على البدائل وتجميد الشورت`,
              `BTC Leader Pump detected (+${imp.movePct3Bars.toFixed(2)}% · ${imp.volRatio.toFixed(1)}x vol) — prioritizing altcoin LONGs & pausing SHORTs`
            );
          } else {
            pushEvent(
              'SCAN',
              `بوصلة البيتكوين رصدت كسراً هبوطياً (${imp.movePct3Bars.toFixed(2)}% · حجم ${imp.volRatio.toFixed(1)}x) — أولوية البيع وتجميد الشراء`,
              `BTC Leader Dump detected (${imp.movePct3Bars.toFixed(2)}% · ${imp.volRatio.toFixed(1)}x vol) — prioritizing SHORTs & pausing LONGs`
            );
          }
        }
      } catch {
        // Keep previous BTC leader state on transient hiccup
      }
    }

    pollBtcLeader();
    const timer = window.setInterval(pollBtcLeader, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [pushEvent]);

  // Fetch CoinMarketCap Top 100 + Live Binance Prices & Official Logos (every 6s)
  useEffect(() => {
    let active = true;
    async function loadTop100() {
      try {
        const res = await fetch('/api/market/top100');
        if (!res.ok) return;
        const data = (await res.json()) as { tickers?: TickerItem[] };
        if (active && Array.isArray(data.tickers) && data.tickers.length > 0) {
          setTop100Tickers(data.tickers);
        }
      } catch {
        // Keep previous valid Top 100 list
      }
    }
    loadTop100();
    const timer = window.setInterval(loadTop100, 6000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  // Fetch Klines for active symbol & timeframe
  useEffect(() => {
    let active = true;
    setCandlesLoading(true);

    async function loadKlines() {
      try {
        const res = await fetch(
          `/api/market/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&market=${encodeURIComponent(marketMode)}&limit=320`
        );
        if (!res.ok) throw new Error('Kline fetch failed');
        const data = (await res.json()) as { candles: Candle[] };
        if (active && Array.isArray(data.candles)) {
          setCandles(data.candles);
          setCandlesLoading(false);
        }
      } catch {
        if (active) setCandlesLoading(false);
      }
    }

    loadKlines();
    const pollMs = interval === '1m' ? 2000 : interval === '5m' ? 3000 : 6000;
    const timer = window.setInterval(loadKlines, pollMs);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [symbol, interval, marketMode]);

  // Fetch Higher-Timeframe (1h & 4h) Klines for MTF Confluence Filter
  useEffect(() => {
    let active = true;
    async function loadHtfKlines() {
      try {
        const [r1h, r4h] = await Promise.all([
          fetch(`/api/market/klines?symbol=${encodeURIComponent(symbol)}&interval=1h&limit=120`),
          fetch(`/api/market/klines?symbol=${encodeURIComponent(symbol)}&interval=4h&limit=120`),
        ]);
        if (!active) return;
        if (r1h.ok) {
          const d1 = (await r1h.json()) as { candles: Candle[] };
          if (Array.isArray(d1.candles)) setCandles1h(d1.candles);
        }
        if (r4h.ok) {
          const d4 = (await r4h.json()) as { candles: Candle[] };
          if (Array.isArray(d4.candles)) setCandles4h(d4.candles);
        }
      } catch {
        // Keep last valid HTF snapshot
      }
    }
    loadHtfKlines();
    const timer = window.setInterval(loadHtfKlines, 20000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [symbol]);

  // Fetch Live Order Book, Trades Tape, and Futures Telemetry
  useEffect(() => {
    let active = true;
    async function loadMicrostructure() {
      try {
        const [obRes, trRes, futRes] = await Promise.all([
          fetch(`/api/market/orderbook?symbol=${encodeURIComponent(symbol)}`),
          fetch(`/api/market/trades?symbol=${encodeURIComponent(symbol)}`),
          fetch(`/api/market/futures?symbol=${encodeURIComponent(symbol)}`),
        ]);
        if (!active) return;
        if (obRes.ok) setOrderBook((await obRes.json()) as OrderBookData);
        if (trRes.ok) {
          const td = (await trRes.json()) as { trades: LiveTrade[] };
          setTrades(td.trades ?? []);
        }
        if (futRes.ok) setFutures((await futRes.json()) as FuturesMetrics);
      } catch {
        // Keep last valid snapshot
      }
    }

    loadMicrostructure();
    const timer = window.setInterval(loadMicrostructure, 2200);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [symbol]);

  // Fetch Full Inception Archive when symbol changes
  useEffect(() => {
    let active = true;
    setArchiveLoading(true);
    fetch(`/api/market/inception?symbol=${encodeURIComponent(symbol)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: InceptionArchive | null) => {
        if (active) {
          setArchive(data);
          setArchiveLoading(false);
        }
      })
      .catch(() => {
        if (active) setArchiveLoading(false);
      });

    return () => {
      active = false;
    };
  }, [symbol]);

  // Verify Server-Side Real Binance Mainnet Bridge Status
  const refreshBinanceStatus = useCallback(async (force = false) => {
    setBinanceLoading(true);
    try {
      const res = await fetch(force ? '/api/binance/status?force=1' : '/api/binance/status');
      if (res.ok) {
        const data = (await res.json()) as BinanceBridgeStatus;
        setBinanceStatus(data);
        if (!data.configured) {
          setExecutionTarget('PAPER');
        }
      }
    } catch {
      // Keep current status
    } finally {
      setBinanceLoading(false);
    }
  }, []);

  const refreshBinancePerformance = useCallback(
    async (force = false, sinceOverride?: number) => {
      try {
        const effectiveSince =
          typeof sinceOverride === 'number' ? sinceOverride : liveEpochStartMs;
        const qs = new URLSearchParams();
        if (force) qs.set('force', '1');
        if (effectiveSince > 0) qs.set('since', String(effectiveSince));
        const query = qs.toString();
        const res = await fetch(
          query ? `/api/binance/performance?${query}` : '/api/binance/performance'
        );
      if (res.ok) {
        const data = (await res.json()) as {
          connected?: boolean;
          totalRealizedPnlUsd?: number;
          todayRealizedPnlUsd?: number;
          winRatePct?: number;
          avgWinUsd?: number;
          avgLossUsd?: number;
          profitFactor?: number;
          totalTrades?: number;
          wins?: number;
          losses?: number;
          recentClosedTrades?: VaultClosedTrade[];
        };
        if (data.connected) {
          setRealBinancePerf({
            totalRealizedPnlUsd: data.totalRealizedPnlUsd ?? 0,
            todayRealizedPnlUsd: data.todayRealizedPnlUsd ?? 0,
            winRatePct: data.winRatePct ?? 0,
            avgWinUsd: data.avgWinUsd ?? 0,
            avgLossUsd: data.avgLossUsd ?? 0,
            profitFactor: data.profitFactor ?? 0,
            totalTrades: data.totalTrades ?? 0,
            wins: data.wins ?? 0,
            losses: data.losses ?? 0,
            isRealExchange: true,
            recentClosedTrades: Array.isArray(data.recentClosedTrades)
              ? data.recentClosedTrades
              : [],
          });
        }
      }
    } catch {
      // Keep last valid real performance metrics
    }
  }, [liveEpochStartMs]);

  useEffect(() => {
    refreshBinanceStatus();
    refreshBinancePerformance();
    const statusTimer = window.setInterval(() => refreshBinanceStatus(false), 18_000);
    const perfTimer = window.setInterval(() => refreshBinancePerformance(false), 60_000);
    return () => {
      window.clearInterval(statusTimer);
      window.clearInterval(perfTimer);
    };
  }, [refreshBinanceStatus, refreshBinancePerformance]);

  // Auto-calibrate real order margin when switching to Real Binance with a compact balance (e.g. $10.62)
  useEffect(() => {
    if (executionTarget === 'BINANCE' && binanceStatus?.connected) {
      const avail =
        marketMode === 'FUTURES' ? binanceStatus.futuresUsdtAvailable : binanceStatus.spotUsdtFree;
      if (avail >= 2 && orderMarginUsd > avail * 0.85) {
        const safeCap = Math.max(
          marketMode === 'FUTURES' ? 2 : 5,
          Number((avail * 0.78).toFixed(2))
        );
        setOrderMarginUsd(safeCap);
      }
    }
  }, [
    executionTarget,
    binanceStatus?.connected,
    binanceStatus?.futuresUsdtAvailable,
    binanceStatus?.spotUsdtFree,
    marketMode,
    orderMarginUsd,
  ]);

  // Zero-Cost Real Binance Pre-Flight Execution & Bracket Permission Verification
  const runBinancePreflight = useCallback(async () => {
    setPreflightLoading(true);
    try {
      const res = await fetch('/api/binance/preflight', {
        method: 'POST',
        headers: getVaultHeaders(),
        body: JSON.stringify({ symbol, leverage: Math.max(5, manualLeverage) }),
      });
      const raw = await res.text();
      let data: (BinancePreflightResult & { error?: string; code?: string }) | null = null;
      try {
        data = JSON.parse(raw) as BinancePreflightResult & { error?: string; code?: string };
      } catch {
        throw new Error('Unexpected response from Binance pre-flight service.');
      }
      if (res.status === 401 && data?.code === 'VAULT_PIN_REQUIRED') {
        setVaultPinUnlocked(false);
        openVaultShieldModal();
        throw new Error(
          lang === 'ar' ? 'افتح درع التداول بالبصمة أو الرمز السري أولاً.' : 'Unlock Vault Shield first.'
        );
      }
      if (!res.ok || !data || data.error) {
        throw new Error(data?.error || 'Binance pre-flight failed.');
      }
      setPreflightResult(data);
      pushEvent(
        data.ready ? 'PROFIT' : 'LOSS',
        data.ready
          ? `فحص باينانس (بدون خصم): الحساب جاهز 100% للأوامر + TP/SL — ${data.tradablePairs.length} عملة تناسب رصيد $${data.futuresAvailableUsd.toFixed(2)}`
          : `تنبيه فحص باينانس: ${data.warningsAr[0] ?? data.writeAuthDetail}`,
        data.ready
          ? `Binance Pre-Flight ($0): 100% READY for orders + TP/SL — ${data.tradablePairs.length} pairs fit $${data.futuresAvailableUsd.toFixed(2)}`
          : `Binance Pre-Flight Warning: ${data.warningsEn[0] ?? data.writeAuthDetail}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Pre-flight check failed';
      setActionFeedback(msg);
      pushEvent('LOSS', `فشل اختبار الجاهزية: ${msg}`, `Pre-flight failed: ${msg}`);
    } finally {
      setPreflightLoading(false);
    }
  }, [symbol, manualLeverage, pushEvent]);

  // Live Crypto Coin Events (Binance/CoinGecko/CoinMarketCal), Breaking News & US Fed/Macro Catalysts
  const refreshCatalystIntel = useCallback(async () => {
    setCatalystLoading(true);
    try {
      const res = await fetch(`/api/intel/catalysts?symbol=${encodeURIComponent(symbol)}`);
      if (res.ok) {
        const data = (await res.json()) as CatalystIntelPayload;
        setCatalystIntel(data);
      }
    } catch {
      // Keep last valid snapshot
    } finally {
      setCatalystLoading(false);
    }
  }, [symbol]);

  useEffect(() => {
    refreshCatalystIntel();
    const timer = window.setInterval(refreshCatalystIntel, 180_000);
    return () => window.clearInterval(timer);
  }, [refreshCatalystIntel]);

  // Real-time Quantitative Confluence Engine
  const analysis = useMemo(() => {
    if (candles.length < 30) return null;
    return analyzeQuantSignal(
      candles,
      symbol,
      interval,
      orderBook?.imbalance ?? 0,
      futures?.fundingRate ?? 0,
      marketMode
    );
  }, [candles, symbol, interval, orderBook?.imbalance, futures?.fundingRate, marketMode]);

  // Real-time Pre-Trade Institutional Gate (1h/4h MTF + Breakout Volume + Net Profit After Fees)
  const preTradeGate = useMemo(() => {
    if (!analysis || candles.length < 25) return null;
    const side: 'LONG' | 'SHORT' = analysis.netBias >= 0 ? 'LONG' : 'SHORT';
    const tpPct =
      harvestPace === 'SCALP'
        ? 0.0055
        : Math.max(0.016, (analysis.indicators.atrPct / 100) * 2.5);
    const slPct =
      harvestPace === 'SCALP'
        ? 0.0032
        : Math.max(0.011, (analysis.indicators.atrPct / 100) * 1.5);
    const baseTarget =
      side === 'LONG'
        ? Math.max(analysis.entryPrice * (1 + tpPct), analysis.takeProfit1)
        : Math.min(analysis.entryPrice * (1 - tpPct), analysis.takeProfit1);
    const slEst =
      side === 'LONG'
        ? analysis.entryPrice * (1 - slPct)
        : analysis.entryPrice * (1 + slPct);
    const harmonicTarget = resolveHarmonicDTarget({
      side,
      entryPrice: analysis.entryPrice,
      stopLoss: slEst,
      fallbackTp: baseTarget,
      harmonic: analysis.patterns.harmonic,
      interval,
      mode: marketMode,
      atrPct: analysis.indicators.atrPct,
    });
    const targetPrice = harmonicTarget.takeProfit;

    return evaluatePreTradeGate({
      side,
      mode: marketMode,
      marginUsd: Math.max(marketMode === 'FUTURES' ? 2 : 5, orderMarginUsd),
      leverage: marketMode === 'SPOT' ? 1 : manualLeverage,
      entryPrice: analysis.entryPrice,
      takeProfit: targetPrice,
      candles,
      candles1h,
      candles4h,
    });
  }, [
    analysis,
    candles,
    candles1h,
    candles4h,
    marketMode,
    orderMarginUsd,
    manualLeverage,
    harvestPace,
  ]);

  useEffect(() => {
    if (analysis) {
      setManualLeverage(marketMode === 'SPOT' ? 1 : analysis.recommendedLeverage);
    }
  }, [analysis?.symbol, analysis?.interval, marketMode]);

  const activeTicker = useMemo(() => {
    const found = tickers.find((tk) => tk.symbol === symbol);
    if (found) return found;
    if (customTicker && customTicker.symbol === symbol) return customTicker;
    const lastClose = candles[candles.length - 1]?.close ?? 0;
    return {
      symbol,
      baseAsset: symbol.replace('USDT', ''),
      price: lastClose,
      change24h: 0,
      high24h: lastClose,
      low24h: lastClose,
      volume24h: 0,
      trades24h: 0,
    };
  }, [tickers, customTicker, symbol, candles]);

  // Sync real open Binance Futures positions + exact account balance snapshot (10s interval = ultra-low API weight!)
  const refreshBinancePositions = useCallback(async () => {
    if (!binanceStatus?.configured) {
      setRealBinancePositions([]);
      return;
    }
    try {
      const res = await fetch('/api/binance/positions');
      if (res.ok) {
        const data = (await res.json()) as {
          positions?: VaultPosition[];
          rateLimitedUntil?: number | null;
          account?: {
            futuresWalletBalance: number;
            futuresMarginBalance: number;
            futuresUnrealizedProfit: number;
            futuresUsdtAvailable: number;
            futuresMaxWithdraw: number;
          };
        };
        if (Array.isArray(data.positions)) {
          setRealBinancePositions(data.positions);
        }
        if (data.account) {
          setBinanceStatus((prev) =>
            prev
              ? {
                  ...prev,
                  connected: true,
                  futuresWalletBalance: data.account!.futuresWalletBalance,
                  futuresMarginBalance: data.account!.futuresMarginBalance,
                  futuresUnrealizedProfit: data.account!.futuresUnrealizedProfit,
                  futuresUsdtAvailable: data.account!.futuresUsdtAvailable,
                  futuresMaxWithdraw: data.account!.futuresMaxWithdraw,
                  rateLimitedUntil: data.rateLimitedUntil ?? null,
                }
              : prev
          );
        }
      }
    } catch {
      // Retain last valid synced snapshot
    }
  }, [binanceStatus?.configured]);

  useEffect(() => {
    if (executionTarget !== 'BINANCE' || !binanceStatus?.configured) return;
    refreshBinancePositions();
    const timer = window.setInterval(refreshBinancePositions, 10_000);
    return () => window.clearInterval(timer);
  }, [executionTarget, binanceStatus?.configured, refreshBinancePositions]);

  // Unified active positions & 100% STRICTLY ISOLATED closed ledger (Real Binance NEVER mixes with Paper Sim!)
  const isRealModeActive = executionTarget === 'BINANCE' && Boolean(binanceStatus?.configured);
  const displayedPositions = useMemo(
    () => (isRealModeActive ? realBinancePositions : positions),
    [isRealModeActive, realBinancePositions, positions]
  );
  const displayedClosedTrades = useMemo(
    () => (isRealModeActive ? realBinancePerf?.recentClosedTrades ?? [] : closedTrades),
    [isRealModeActive, realBinancePerf, closedTrades]
  );

  // Bayesian Self-Learning Calibration Profile (strictly isolated per mode: Real Binance OR Paper Sim)
  const learningProfile = useMemo(
    () => buildSelfLearningProfile(displayedClosedTrades),
    [displayedClosedTrades]
  );

  // Poll 24/7 Server-Side Autonomous Quant Autopilot state (strictly OFF by default until user enables)
  const refreshServerAutopilot = useCallback(async () => {
    try {
      const res = await fetch('/api/autopilot/state', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as ServerAutopilotState;
      if (data && data.config) {
        setServerAutopilot(data);
        if (
          typeof data.config.liveEpochStartMs === 'number' &&
          data.config.liveEpochStartMs > 0 &&
          liveEpochStartMs === 0
        ) {
          setLiveEpochStartMs(data.config.liveEpochStartMs);
        }
      }
    } catch {
      // Non-fatal
    }
  }, [liveEpochStartMs]);

  useEffect(() => {
    refreshServerAutopilot();
    const timer = window.setInterval(refreshServerAutopilot, 20_000);
    return () => window.clearInterval(timer);
  }, [refreshServerAutopilot]);

  // Restore saved Real Binance start epoch on server if server restarted cleanly
  useEffect(() => {
    if (
      liveEpochStartMs > 0 &&
      serverAutopilot &&
      (serverAutopilot.config.liveEpochStartMs ?? 0) === 0 &&
      (!vaultPinRequired || vaultPinUnlocked)
    ) {
      fetch('/api/autopilot/config', {
        method: 'POST',
        headers: getVaultHeaders(),
        body: JSON.stringify({ liveEpochStartMs }),
      })
        .then(() => refreshServerAutopilot())
        .catch(() => undefined);
    }
  }, [liveEpochStartMs, serverAutopilot, refreshServerAutopilot, vaultPinRequired, vaultPinUnlocked, getVaultHeaders]);

  const updateServerAutopilot = useCallback(
    async (patch: Partial<ServerAutopilotState['config']>) => {
      if (vaultPinRequired && !vaultPinUnlocked) {
        openVaultShieldModal();
        return;
      }
      setAutopilotBusy(true);
      try {
        const res = await fetch('/api/autopilot/config', {
          method: 'POST',
          cache: 'no-store',
          headers: getVaultHeaders(),
          body: JSON.stringify(patch),
        });
        const data = (await res.json()) as ServerAutopilotState & { error?: string; code?: string };
        if (res.status === 401 && data.code === 'VAULT_PIN_REQUIRED') {
          setVaultPinUnlocked(false);
          openVaultShieldModal();
          throw new Error(
            lang === 'ar' ? 'افتح درع التداول بالبصمة أو الرمز السري أولاً.' : 'Unlock Vault Shield first.'
          );
        }
        if (!res.ok) {
          throw new Error(data.error || 'Failed to update 24/7 autopilot');
        }
        setServerAutopilot(data);
        if (typeof patch.enabled === 'boolean') {
          const msgAr = patch.enabled
            ? 'تم تشغيل القناص السحابي 24/7 على السيرفر — يعمل تلقائياً حتى عند إغلاق الهاتف أو المتصفح'
            : 'تم إيقاف القناص السحابي 24/7 على السيرفر';
          const msgEn = patch.enabled
            ? '24/7 Server Autopilot ENABLED — runs autonomously even when browser/phone is closed'
            : '24/7 Server Autopilot DISABLED';
          setActionFeedback(lang === 'ar' ? msgAr : msgEn);
          pushEvent('SCAN', msgAr, msgEn);
        }
      } catch (err) {
        setActionFeedback(err instanceof Error ? err.message : 'Autopilot config error');
      } finally {
        setAutopilotBusy(false);
      }
    },
    [lang, pushEvent, vaultPinRequired, vaultPinUnlocked, getVaultHeaders]
  );

  const handleSetLiveEpoch = useCallback(
    async (epochMs: number) => {
      const cleanTs = epochMs > 0 ? Math.floor(epochMs) : 0;
      setLiveEpochStartMs(cleanTs);
      await updateServerAutopilot({ liveEpochStartMs: cleanTs });
      await refreshBinancePerformance(true, cleanTs);
      const msgAr =
        cleanTs > 0
          ? 'تم فصل السجل بنجاح — الإحصائيات والتعلّم الذاتي تحسب صفقات باينانس الحقيقية من هذه اللحظة فقط'
          : 'تم عرض كامل سجل باينانس الحقيقي (معزول تماماً عن المحاكاة الافتراضية)';
      const msgEn =
        cleanTs > 0
          ? 'Clean Real Binance epoch started — stats & self-learning now track only fresh live trades from now'
          : 'Showing full Real Binance history (100% isolated from Paper Sim)';
      setActionFeedback(lang === 'ar' ? msgAr : msgEn);
      pushEvent('SCAN', msgAr, msgEn);
    },
    [updateServerAutopilot, refreshBinancePerformance, lang, pushEvent]
  );

  const handleClearPaperHistory = useCallback(() => {
    setClosedTrades([]);
    const msgAr = 'تم مسح سجل صفقات المحاكاة الافتراضية فقط (سجل باينانس الحقيقي لم يتأثر)';
    const msgEn = 'Cleared Virtual Paper closed history only (Real Binance ledger untouched)';
    setActionFeedback(lang === 'ar' ? msgAr : msgEn);
    pushEvent('SCAN', msgAr, msgEn);
  }, [lang, pushEvent]);

  const handleToggleServerAutopilot = useCallback(() => {
    const nextEnabled = !serverAutopilot?.config.enabled;
    updateServerAutopilot({
      enabled: nextEnabled,
      pace: harvestPace,
      marginUsd: orderMarginUsd,
      maxLeverageCap: vaultConfig.maxLeverageCap,
      allowShorts: vaultConfig.allowShorts,
      minConviction: vaultConfig.minConviction,
      makerFirst: makerFirstEntry,
      liveEpochStartMs,
    });
  }, [
    serverAutopilot?.config.enabled,
    updateServerAutopilot,
    harvestPace,
    orderMarginUsd,
    vaultConfig.maxLeverageCap,
    vaultConfig.allowShorts,
    vaultConfig.minConviction,
    makerFirstEntry,
    liveEpochStartMs,
  ]);

  const handleToggleMakerFirst = useCallback(() => {
    setMakerFirstEntry((prev) => {
      const next = !prev;
      if (serverAutopilot?.config.enabled) {
        updateServerAutopilot({ makerFirst: next });
      }
      return next;
    });
  }, [serverAutopilot?.config.enabled, updateServerAutopilot]);

  // Unified Performance Metrics: 100% Strictly Isolated per Mode (Real Binance NEVER falls back to Paper!)
  const activePerformance = useMemo<TradePerformanceStats>(() => {
    if (isRealModeActive) {
      return {
        totalRealizedPnlUsd: realBinancePerf?.totalRealizedPnlUsd ?? 0,
        todayRealizedPnlUsd: realBinancePerf?.todayRealizedPnlUsd ?? 0,
        winRatePct: realBinancePerf?.winRatePct ?? 0,
        avgWinUsd: realBinancePerf?.avgWinUsd ?? 0,
        avgLossUsd: realBinancePerf?.avgLossUsd ?? 0,
        profitFactor: realBinancePerf?.profitFactor ?? 0,
        totalTrades: realBinancePerf?.totalTrades ?? 0,
        wins: realBinancePerf?.wins ?? 0,
        losses: realBinancePerf?.losses ?? 0,
        isRealExchange: true,
      };
    }

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    const wins = closedTrades.filter((tr) => tr.pnlUsd > 0);
    const losses = closedTrades.filter((tr) => tr.pnlUsd < 0);
    const grossWin = wins.reduce((s, tr) => s + tr.pnlUsd, 0);
    const grossLoss = losses.reduce((s, tr) => s + Math.abs(tr.pnlUsd), 0);
    const total = wins.length + losses.length;
    return {
      totalRealizedPnlUsd: Number(closedTrades.reduce((s, tr) => s + tr.pnlUsd, 0).toFixed(2)),
      todayRealizedPnlUsd: Number(
        closedTrades
          .filter((tr) => tr.closedAt >= todayMs)
          .reduce((s, tr) => s + tr.pnlUsd, 0)
          .toFixed(2)
      ),
      winRatePct: total > 0 ? Number(((wins.length / total) * 100).toFixed(1)) : 0,
      avgWinUsd: wins.length > 0 ? Number((grossWin / wins.length).toFixed(2)) : 0,
      avgLossUsd: losses.length > 0 ? Number((grossLoss / losses.length).toFixed(2)) : 0,
      profitFactor:
        grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 9.99 : 0,
      totalTrades: total,
      wins: wins.length,
      losses: losses.length,
      isRealExchange: false,
    };
  }, [isRealModeActive, realBinancePerf, closedTrades]);

  // Daily Circuit Breaker Metrics (Strictly isolated to Active Mode's ledger & equity!)
  const circuitMetrics = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const dayStartMs = Math.max(
      startOfDay.getTime(),
      breakerBypassedAt,
      isRealModeActive ? liveEpochStartMs : 0
    );

    const todayTrades = displayedClosedTrades.filter((tr) => tr.closedAt >= dayStartMs);
    const todayPnlUsd = todayTrades.reduce((s, tr) => s + tr.pnlUsd, 0);
    const lockedMargin = displayedPositions.reduce((s, p) => s + p.marginUsd, 0);
    const modeEquity = isRealModeActive
      ? Math.max(
          5,
          (binanceStatus?.futuresWalletBalance ?? 0) +
            (binanceStatus?.futuresUnrealizedProfit ?? 0)
        )
      : Math.max(10, balanceUsd + lockedMargin);
    const baseEquity = Math.max(5, modeEquity - todayPnlUsd);
    const todayPnlPct = (todayPnlUsd / baseEquity) * 100;

    let consecutiveLosses = 0;
    for (const tr of todayTrades) {
      if (tr.pnlUsd < 0) consecutiveLosses++;
      else break;
    }

    let trippedReason: string | null = null;
    if (todayPnlPct <= -vaultConfig.dailyMaxLossPct) {
      trippedReason =
        lang === 'ar'
          ? `قاطع الأمان: تم الوصول لأقصى خسارة يومية (${todayPnlPct.toFixed(1)}% / -${vaultConfig.dailyMaxLossPct}%)`
          : `Circuit Breaker: Daily max loss hit (${todayPnlPct.toFixed(1)}% / -${vaultConfig.dailyMaxLossPct}%)`;
    } else if (todayPnlPct >= vaultConfig.dailyProfitTargetPct) {
      trippedReason =
        lang === 'ar'
          ? `تأمين ربح اليوم: تم تحقيق هدف الربح اليومي (+${todayPnlPct.toFixed(1)}% / +${vaultConfig.dailyProfitTargetPct}%)`
          : `Daily Profit Lock: Target achieved (+${todayPnlPct.toFixed(1)}% / +${vaultConfig.dailyProfitTargetPct}%)`;
    } else if (consecutiveLosses >= vaultConfig.maxConsecutiveLosses) {
      trippedReason =
        lang === 'ar'
          ? `قاطع الأمان: توقف بعد ${consecutiveLosses} خسائر متتالية لحماية رأس المال`
          : `Circuit Breaker: Paused after ${consecutiveLosses} consecutive losses`;
    }

    return {
      todayPnlUsd: Number(todayPnlUsd.toFixed(2)),
      todayPnlPct: Number(todayPnlPct.toFixed(2)),
      consecutiveLosses,
      trippedReason,
    };
  }, [
    displayedClosedTrades,
    displayedPositions,
    isRealModeActive,
    liveEpochStartMs,
    breakerBypassedAt,
    binanceStatus?.futuresWalletBalance,
    binanceStatus?.futuresUnrealizedProfit,
    balanceUsd,
    vaultConfig.dailyMaxLossPct,
    vaultConfig.dailyProfitTargetPct,
    vaultConfig.maxConsecutiveLosses,
    lang,
  ]);

  // Automatically trip & pause Auto Engine if Daily Circuit Breaker triggers
  useEffect(() => {
    if (circuitMetrics.trippedReason && vaultConfig.autoEnabled) {
      setVaultConfig((prev) => ({ ...prev, autoEnabled: false }));
      pushEvent(
        'LOSS',
        circuitMetrics.trippedReason,
        circuitMetrics.trippedReason
      );
      setActionFeedback(circuitMetrics.trippedReason);
    }
  }, [circuitMetrics.trippedReason, vaultConfig.autoEnabled, pushEvent]);

  // Open Position Handler (Supports $10+ in Virtual Live Mode OR Real Binance Mainnet with Server-Side TP/SL Brackets)
  const openPosition = useCallback(
    (params: {
      targetSymbol?: string;
      side: 'LONG' | 'SHORT';
      mode: MarketMode;
      leverage: number;
      marginUsd: number;
      entryPrice: number;
      stopLoss: number;
      takeProfit: number;
      conviction: number;
      strategyName: string;
      partialTpPrice?: number;
    }) => {
      const pair = params.targetSymbol ?? symbol;
      const minRequiredMargin = params.mode === 'FUTURES' ? 2 : 5;
      if (params.marginUsd < minRequiredMargin || params.entryPrice <= 0) {
        setActionFeedback(
          lang === 'ar'
            ? `الحد الأدنى لهامش صفقة ${params.mode} هو $${minRequiredMargin} USDT.`
            : `Minimum order margin is $${minRequiredMargin} USDT for ${params.mode}.`
        );
        return false;
      }

      const lev = params.mode === 'SPOT' ? 1 : Math.max(1, Math.min(50, Math.round(params.leverage)));

      // Route to Real Binance Mainnet with exchange-side STOP_MARKET + TAKE_PROFIT_MARKET brackets
      if (executionTarget === 'BINANCE' && binanceStatus?.connected) {
        const availReal =
          params.mode === 'FUTURES'
            ? binanceStatus.futuresUsdtAvailable
            : binanceStatus.spotUsdtFree;
        const safeRealMargin =
          availReal > 0
            ? Math.min(params.marginUsd, Number(Math.max(minRequiredMargin, availReal * 0.88).toFixed(2)))
            : params.marginUsd;

        fetch('/api/trade/execute', {
          method: 'POST',
          cache: 'no-store',
          headers: getVaultHeaders(),
          body: JSON.stringify({
            symbol: pair,
            mode: params.mode,
            side: params.side,
            marginUsd: safeRealMargin,
            leverage: lev,
            stopLoss: params.stopLoss,
            takeProfit: params.takeProfit,
            entryType: makerFirstEntry ? 'MAKER_FIRST' : 'MARKET',
          }),
        })
          .then(async (res) => {
            const raw = await res.text();
            let payload: {
              error?: string;
              code?: string;
              orderId?: string | number;
              bracketProtected?: boolean;
              positionMode?: string;
              executionStyle?: 'MAKER_LIMIT' | 'MARKET_FALLBACK' | 'MARKET';
              feeSavedUsd?: number;
            } = {};
            if (res.status === 401) {
              setVaultPinUnlocked(false);
              openVaultShieldModal();
            }
            try {
              payload = JSON.parse(raw) as typeof payload;
            } catch {
              const ct = res.headers.get('content-type') || 'unknown';
              const preview = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 72);
              throw new Error(
                `Bridge HTTP ${res.status} (${ct})${preview ? `: ${preview}` : ''}`
              );
            }
            if (!res.ok) throw new Error(payload.error || 'Binance order failed');
            failedSymbolCooldownRef.current.delete(pair);
            const makerTagAr =
              payload.executionStyle === 'MAKER_LIMIT'
                ? ` · Maker (-60% عمولة${payload.feeSavedUsd ? ` / وفر $${payload.feeSavedUsd.toFixed(3)}` : ''})`
                : payload.executionStyle === 'MARKET_FALLBACK'
                  ? ' · تحوّل تلقائي Market'
                  : '';
            const makerTagEn =
              payload.executionStyle === 'MAKER_LIMIT'
                ? ` · Maker Limit (-60% fee${payload.feeSavedUsd ? ` / saved $${payload.feeSavedUsd.toFixed(3)}` : ''})`
                : payload.executionStyle === 'MARKET_FALLBACK'
                  ? ' · Market fallback'
                  : '';
            pushEvent(
              'OPEN',
              `تنفيذ حقيقي على باينانس: ${params.side} ${pair} (${lev}x · $${safeRealMargin.toFixed(2)})${makerTagAr} ${payload.bracketProtected ? 'مع أوامر TP/SL محمية على السيرفر' : ''} — أمر #${payload.orderId}`,
              `REAL Binance Fill: ${params.side} ${pair} (${lev}x · $${safeRealMargin.toFixed(2)})${makerTagEn} ${payload.bracketProtected ? '+ Server TP/SL Brackets' : ''} — Order #${payload.orderId}`
            );
            refreshBinanceStatus();
            refreshBinancePositions();
            refreshServerAutopilot();
          })
          .catch((err) => {
            failedSymbolCooldownRef.current.set(pair, Date.now() + 45_000);
            const errMsg = err instanceof Error ? err.message : 'Binance execution error';
            setActionFeedback(errMsg);
            pushEvent(
              'LOSS',
              `رفض تنفيذ حقيقي (${pair}): ${errMsg}`,
              `Real Binance rejection (${pair}): ${errMsg}`
            );
          });
        return true;
      }

      if (params.marginUsd > balanceUsd) {
        setActionFeedback(
          lang === 'ar' ? 'الرصيد المتاح غير كافٍ لتنفيذ الهامش المطلوب.' : 'Insufficient available margin.'
        );
        return false;
      }

      const liqMove = lev > 1 ? (1 / lev) * 0.92 : 0.99;
      const liqPrice =
        lev <= 1
          ? 0
          : params.side === 'LONG'
            ? params.entryPrice * (1 - liqMove)
            : params.entryPrice * (1 + liqMove);

      const newPos: VaultPosition = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        symbol: pair,
        interval,
        mode: params.mode,
        side: params.side,
        leverage: lev,
        marginUsd: params.marginUsd,
        notionalUsd: params.marginUsd * lev,
        entryPrice: params.entryPrice,
        stopLoss: params.stopLoss,
        takeProfit: params.takeProfit,
        liquidationPrice: liqPrice,
        conviction: params.conviction,
        openedAt: Date.now(),
        strategyName: params.strategyName,
        partialTpPrice: params.partialTpPrice,
        partialTpTaken: false,
      };

      setBalanceUsd((prev) => Number((prev - params.marginUsd).toFixed(2)));
      setPositions((prev) => [newPos, ...prev]);
      pushEvent(
        'OPEN',
        `فتح صفقة ${params.side} على ${pair} برافعة ${lev}x ($${params.marginUsd.toFixed(0)}) عند $${formatPrice(params.entryPrice)}`,
        `Opened ${params.side} ${pair} ${lev}x ($${params.marginUsd.toFixed(0)}) @ $${formatPrice(params.entryPrice)}`
      );
      return true;
    },
    [
      balanceUsd,
      symbol,
      interval,
      lang,
      executionTarget,
      binanceStatus?.connected,
      binanceStatus?.futuresUsdtAvailable,
      binanceStatus?.spotUsdtFree,
      makerFirstEntry,
      refreshBinanceStatus,
      refreshBinancePositions,
      refreshServerAutopilot,
      pushEvent,
    ]
  );

  // Close Position Handler (Supports both Virtual Live positions & Real Binance Mainnet reduce-only close)
  const closePosition = useCallback(
    (posId: string, reason = 'MANUAL_CLOSE') => {
      const realTarget = realBinancePositions.find((p) => p.id === posId);
      if (realTarget) {
        fetch('/api/trade/close', {
          method: 'POST',
          cache: 'no-store',
          headers: getVaultHeaders(),
          body: JSON.stringify({ symbol: realTarget.symbol }),
        })
          .then(async (res) => {
            const raw = await res.text();
            let payload: { error?: string; code?: string } = {};
            try {
              payload = JSON.parse(raw) as { error?: string; code?: string };
            } catch {
              throw new Error(`Close bridge HTTP ${res.status}`);
            }
            if (res.status === 401 && payload.code === 'VAULT_PIN_REQUIRED') {
              setVaultPinUnlocked(false);
              openVaultShieldModal();
            }
            if (!res.ok) throw new Error(payload.error || 'Failed to close real position');
            pushEvent(
              'PROFIT',
              `إغلاق صفقة حقيقية على باينانس (${realTarget.symbol}) وإلغاء أوامر الوقف المرتبطة`,
              `Closed REAL Binance position (${realTarget.symbol}) & cleared bracket orders`
            );
            refreshBinancePositions();
            refreshBinanceStatus();
          })
          .catch((err) => {
            setActionFeedback(err instanceof Error ? err.message : 'Real close failed');
          });
        return;
      }

      const target = positions.find((p) => p.id === posId);
      if (!target) return;

      const priceMap = new Map(tickers.map((tk) => [tk.symbol, tk.price]));
      const livePrice =
        priceMap.get(target.symbol) ??
        (target.symbol === symbol ? activeTicker.price : target.entryPrice);

      const rawPct =
        target.side === 'LONG'
          ? (livePrice - target.entryPrice) / target.entryPrice
          : (target.entryPrice - livePrice) / target.entryPrice;

      const fee = target.notionalUsd * (target.mode === 'FUTURES' ? 0.0005 : 0.0012);
      const pnlUsd =
        reason === 'LIQUIDATION'
          ? -target.marginUsd
          : Math.max(-target.marginUsd, rawPct * target.notionalUsd - fee);
      const roePct = target.marginUsd > 0 ? (pnlUsd / target.marginUsd) * 100 : 0;

      const closed: VaultClosedTrade = {
        id: target.id,
        symbol: target.symbol,
        mode: target.mode,
        side: target.side,
        leverage: target.leverage,
        marginUsd: target.marginUsd,
        entryPrice: target.entryPrice,
        exitPrice: livePrice,
        pnlUsd: Number(pnlUsd.toFixed(2)),
        roePct: Number(roePct.toFixed(2)),
        openedAt: target.openedAt,
        closedAt: Date.now(),
        reason,
      };

      trailedIdsRef.current.delete(posId);
      setPositions((prev) => prev.filter((p) => p.id !== posId));
      setBalanceUsd((prev) => Number(Math.max(0, prev + target.marginUsd + pnlUsd).toFixed(2)));
      setClosedTrades((prev) => [closed, ...prev]);

      pushEvent(
        pnlUsd >= 0 ? 'PROFIT' : 'LOSS',
        `${pnlUsd >= 0 ? 'جني ربح محقق' : 'إغلاق حماية'} على ${target.symbol}: ${pnlUsd >= 0 ? '+' : ''}$${pnlUsd.toFixed(2)} (${roePct >= 0 ? '+' : ''}${roePct.toFixed(1)}% ROE)`,
        `${pnlUsd >= 0 ? 'Profit Harvested' : 'Protected Exit'} ${target.symbol}: ${pnlUsd >= 0 ? '+' : ''}$${pnlUsd.toFixed(2)} (${roePct >= 0 ? '+' : ''}${roePct.toFixed(1)}% ROE)`
      );
    },
    [
      positions,
      realBinancePositions,
      tickers,
      symbol,
      activeTicker.price,
      pushEvent,
      refreshBinancePositions,
      refreshBinanceStatus,
    ]
  );

  // LIVE Multi-Market Automated Trading, Trailing Profit Lock & TP/SL Harvest Engine
  useEffect(() => {
    if (tickers.length === 0) return;
    const priceMap = new Map(tickers.map((tk) => [tk.symbol, tk.price]));

    // 1. Live TP / SL / Trailing Profit Lock Monitor across all open positions
    for (const pos of positions) {
      const livePrice =
        priceMap.get(pos.symbol) ?? (pos.symbol === symbol ? activeTicker.price : undefined);
      if (!livePrice) continue;

      const rawMovePct =
        pos.side === 'LONG'
          ? ((livePrice - pos.entryPrice) / pos.entryPrice) * 100
          : ((pos.entryPrice - livePrice) / pos.entryPrice) * 100;

      // Stage 1: Automatic 50% Partial Profit Harvest for Sniper / High-Leverage positions (>=10x or explicit partialTpPrice)
      const hitPartialTarget = pos.partialTpPrice
        ? pos.side === 'LONG'
          ? livePrice >= pos.partialTpPrice
          : livePrice <= pos.partialTpPrice
        : pos.leverage >= 10 && rawMovePct >= 0.78;

      if (hitPartialTarget && !pos.partialTpTaken && pos.marginUsd >= 4) {
        const halfMargin = Number((pos.marginUsd * 0.5).toFixed(2));
        const halfNotional = pos.notionalUsd * 0.5;
        const halfFee = halfNotional * (pos.mode === 'FUTURES' ? 0.0005 : 0.0012);
        const halfPnl = Number(
          Math.max(-halfMargin, (rawMovePct / 100) * halfNotional - halfFee).toFixed(2)
        );
        const halfRoe = halfMargin > 0 ? Number(((halfPnl / halfMargin) * 100).toFixed(2)) : 0;
        const lockOffset = 0.0014; // clears round-trip Taker x2 fees cleanly
        const lockedSl =
          pos.side === 'LONG'
            ? pos.entryPrice * (1 + lockOffset)
            : pos.entryPrice * (1 - lockOffset);

        trailedIdsRef.current.add(pos.id);
        setBalanceUsd((prev) => Number(Math.max(0, prev + halfMargin + halfPnl).toFixed(2)));
        setClosedTrades((prev) => [
          {
            id: `${pos.id}-p50`,
            symbol: pos.symbol,
            mode: pos.mode,
            side: pos.side,
            leverage: pos.leverage,
            marginUsd: halfMargin,
            entryPrice: pos.entryPrice,
            exitPrice: livePrice,
            pnlUsd: halfPnl,
            roePct: halfRoe,
            openedAt: pos.openedAt,
            closedAt: Date.now(),
            reason: 'PARTIAL_TP_50',
          },
          ...prev,
        ]);
        setPositions((prev) =>
          prev.map((p) =>
            p.id === pos.id
              ? {
                  ...p,
                  marginUsd: Number((p.marginUsd - halfMargin).toFixed(2)),
                  notionalUsd: Number((p.notionalUsd - halfNotional).toFixed(2)),
                  stopLoss: lockedSl,
                  partialTpTaken: true,
                }
              : p
          )
        );
        pushEvent(
          'PROFIT',
          `حجز 50% ربح قناص (${pos.symbol} ${pos.leverage}x): +$${halfPnl.toFixed(2)} (+${halfRoe.toFixed(1)}% ROE) وتأمين النصف المتبقي عند $${formatPrice(lockedSl)}`,
          `Sniper 50% Partial TP (${pos.symbol} ${pos.leverage}x): +$${halfPnl.toFixed(2)} (+${halfRoe.toFixed(1)}% ROE) · Runner SL locked at $${formatPrice(lockedSl)}`
        );
        return;
      }

      // Stage 2: Breathing Auto-Breakeven Lock (High-leverage >=10x waits for +0.58% & locks +0.14% to avoid premature wick-outs!)
      const tpSpan =
        pos.side === 'LONG' ? pos.takeProfit - pos.entryPrice : pos.entryPrice - pos.takeProfit;
      const curGain =
        pos.side === 'LONG' ? livePrice - pos.entryPrice : pos.entryPrice - livePrice;
      const tpProgress = tpSpan > 0 ? curGain / tpSpan : 0;
      const isHighLev = pos.leverage >= 10;
      const minMovePct = isHighLev ? 0.58 : harvestPace === 'SCALP' ? 0.22 : 0.38;
      const shouldLockBe = isHighLev
        ? rawMovePct >= 0.58
        : rawMovePct >= (harvestPace === 'SCALP' ? 0.24 : 0.45) ||
          (tpProgress >= 0.45 && rawMovePct >= minMovePct);

      if (shouldLockBe && !trailedIdsRef.current.has(pos.id)) {
        trailedIdsRef.current.add(pos.id);
        const lockOffset = isHighLev ? 0.0014 : harvestPace === 'SCALP' ? 0.001 : 0.0012;
        const lockedSl =
          pos.side === 'LONG'
            ? pos.entryPrice * (1 + lockOffset)
            : pos.entryPrice * (1 - lockOffset);
        setPositions((prev) =>
          prev.map((p) => (p.id === pos.id ? { ...p, stopLoss: lockedSl } : p))
        );
        pushEvent(
          'TRAILING',
          `تأمين الدخول تلقائياً (Auto Breakeven) على ${pos.symbol} — تم نقل الستوب إلى $${formatPrice(lockedSl)} لحماية رأس المال`,
          `Auto Breakeven secured on ${pos.symbol} — SL moved to $${formatPrice(lockedSl)}`
        );
        return;
      }

      if (pos.side === 'LONG') {
        if (pos.leverage > 1 && pos.liquidationPrice > 0 && livePrice <= pos.liquidationPrice) {
          closePosition(pos.id, 'LIQUIDATION');
          return;
        }
        if (livePrice <= pos.stopLoss) {
          closePosition(pos.id, trailedIdsRef.current.has(pos.id) ? 'TRAILING_PROFIT' : 'AUTO_SL');
          return;
        }
        if (livePrice >= pos.takeProfit) {
          closePosition(pos.id, 'AUTO_TP');
          return;
        }
      } else {
        if (pos.leverage > 1 && pos.liquidationPrice > 0 && livePrice >= pos.liquidationPrice) {
          closePosition(pos.id, 'LIQUIDATION');
          return;
        }
        if (livePrice >= pos.stopLoss) {
          closePosition(pos.id, trailedIdsRef.current.has(pos.id) ? 'TRAILING_PROFIT' : 'AUTO_SL');
          return;
        }
        if (livePrice <= pos.takeProfit) {
          closePosition(pos.id, 'AUTO_TP');
          return;
        }
      }
    }

    // 2. Live Multi-Market Automated Scanner when Auto Engine is ON
    // Zero-duplicate guard: if 24/7 Server Autopilot is ON in Real Binance mode, let the server own real entries!
    if (!vaultConfig.autoEnabled) return;
    if (executionTarget === 'BINANCE' && serverAutopilot?.config.enabled) return;
    const now = Date.now();
    const cooldownMs = harvestPace === 'SCALP' ? 4500 : 12000;
    if (now - lastAutoEntryRef.current < cooldownMs) return;
    const activePosList =
      executionTarget === 'BINANCE' && binanceStatus?.connected ? realBinancePositions : positions;
    if (activePosList.length >= 4) return;
    if (executionTarget === 'PAPER' && balanceUsd < 2) return;
    const realFuturesAvail = binanceStatus?.futuresUsdtAvailable ?? 0;
    if (executionTarget === 'BINANCE' && realFuturesAvail < 2.2) return;

    const openSet = new Set(activePosList.map((p) => p.symbol));
    const btcLeader = btcLeaderRef.current;
    const btcFresh = Date.now() - btcLeader.updatedAt < 120_000;
    const btcRegime = btcFresh ? btcLeader.regime : 'NEUTRAL';

    // Flexible Smart Sector Exposure Tracker (allows up to 2 trades per sector+direction when 1st is BE-secured OR conviction/impulse is strong!)
    const tickerSectorMap = new Map(tickers.map((tk) => [tk.symbol, tk.sector]));
    const sectorExposure = new Map<
      string,
      { total: number; unsecured: number; symbols: string[] }
    >();
    for (const openPos of activePosList) {
      const openSec = getCoinSector(openPos.symbol, tickerSectorMap.get(openPos.symbol));
      const key = `${openSec.id}:${openPos.side}`;
      const isBeSecured =
        openPos.stopLoss > 0 &&
        (openPos.side === 'LONG'
          ? openPos.stopLoss >= openPos.entryPrice * 0.9999
          : openPos.stopLoss <= openPos.entryPrice * 1.0001);
      const entry = sectorExposure.get(key) ?? { total: 0, unsecured: 0, symbols: [] };
      entry.total += 1;
      if (!isBeSecured) entry.unsecured += 1;
      entry.symbols.push(openPos.symbol);
      sectorExposure.set(key, entry);
    }

    const canEnterSectorSide = (
      sectorId: string,
      side: 'LONG' | 'SHORT',
      convictionVal: number,
      hasImpulseWave: boolean
    ): { allowed: boolean; reasonAr: string; reasonEn: string } => {
      const exp = sectorExposure.get(`${sectorId}:${side}`);
      if (!exp || exp.total === 0) return { allowed: true, reasonAr: '', reasonEn: '' };
      if (exp.total >= 2) {
        return {
          allowed: false,
          reasonAr: `الحد الأقصى (صفقتان ${side}) ممتلئ بالفعل (${exp.symbols.join(', ')})`,
          reasonEn: `max 2 ${side} positions already active (${exp.symbols.join(', ')})`,
        };
      }
      // 1 existing trade in same sector+side: allow 2nd freely if 1st is BE-secured OR if signal has strong conviction/breakout wave!
      if (exp.unsecured === 0 || convictionVal >= 64 || hasImpulseWave) {
        return { allowed: true, reasonAr: '', reasonEn: '' };
      }
      return {
        allowed: false,
        reasonAr: `صفقة أولى غير مؤمّنة (${exp.symbols[0]}) وتتطلب يقين ≥64% للثانية`,
        reasonEn: `1st trade unsecured (${exp.symbols[0]}), needs ≥64% conviction for 2nd`,
      };
    };

    // Account-Wide 60% Unsecured Margin Exposure Shield (BE-secured risk-free trades don't block fresh setups!)
    const totalModeEquity =
      executionTarget === 'BINANCE'
        ? Math.max(
            realFuturesAvail,
            (binanceStatus?.futuresWalletBalance ?? 0) +
              (binanceStatus?.futuresUnrealizedProfit ?? 0)
          )
        : balanceUsd + positions.reduce((s, p) => s + p.marginUsd, 0);
    const unsecuredMarginUsed = activePosList.reduce((sum, openPos) => {
      const isBeSecured =
        openPos.stopLoss > 0 &&
        (openPos.side === 'LONG'
          ? openPos.stopLoss >= openPos.entryPrice * 0.9999
          : openPos.stopLoss <= openPos.entryPrice * 1.0001);
      return isBeSecured ? sum : sum + openPos.marginUsd;
    }, 0);
    const maxUnsecuredBudget = totalModeEquity * 0.6;
    const remainingUnsecuredBudget = Math.max(0, maxUnsecuredBudget - unsecuredMarginUsed);
    if (unsecuredMarginUsed > 0 && remainingUnsecuredBudget < 2) {
      return;
    }

    const computeSafeAutoMargin = (
      execMode: MarketMode,
      targetSym: string,
      grade: 'A++' | 'A+' | 'A' | 'B+' | 'B' = 'A'
    ) => {
      const minM = execMode === 'FUTURES' ? 2 : 5;
      const baseM =
        executionTarget === 'BINANCE'
          ? Math.max(minM, orderMarginUsd)
          : Math.max(10, Number((balanceUsd * (vaultConfig.riskPerTradePct / 100)).toFixed(2)));
      const rawMaxSafe =
        executionTarget === 'BINANCE'
          ? Math.max(minM, Number((realFuturesAvail * 0.78).toFixed(2)))
          : balanceUsd;
      const shieldedMaxSafe = Math.max(
        minM,
        Number(Math.min(rawMaxSafe, Math.max(minM, remainingUnsecuredBudget)).toFixed(2))
      );
      return computeDynamicTradeMargin({
        baseMarginUsd: baseM,
        maxSafeMarginUsd: shieldedMaxSafe,
        minMarginUsd: minM,
        grade,
        profile: learningProfile,
        symbol: targetSym,
      });
    };

    // Candidate A: Active Chart Pair (In AUTO or SNIPER_15X mode, defer to unified 5m+15m+1h+Orderbook Pipeline below!)
    const symCooldownUntil = failedSymbolCooldownRef.current.get(symbol) ?? 0;
    const activeLearnAdj = evaluateLearnedAdjustment(learningProfile, symbol, harvestPace);
    if (
      harvestPace !== 'SNIPER_15X' &&
      harvestPace !== 'AUTO' &&
      analysis &&
      !openSet.has(symbol) &&
      now >= symCooldownUntil &&
      !activeLearnAdj.blocked
    ) {
      const baseEffectiveMin =
        harvestPace === 'SCALP' ? Math.min(vaultConfig.minConviction, 56) : vaultConfig.minConviction;
      const effectiveMin = Math.max(48, Math.min(82, baseEffectiveMin - activeLearnAdj.scoreDelta));
      const chartImpulse = detectBreakoutImpulse(candles);
      const impulseActive = chartImpulse.side !== null && chartImpulse.strength >= 65;

      if (analysis.conviction >= effectiveMin || impulseActive) {
        const side: 'LONG' | 'SHORT' =
          impulseActive && chartImpulse.side
            ? chartImpulse.side
            : analysis.netBias >= 0
              ? 'LONG'
              : 'SHORT';
        const wantLong = side === 'LONG';
        const btcOpposesSide =
          (btcRegime === 'BULL_PUMP' && !wantLong) || (btcRegime === 'BEAR_DUMP' && wantLong);
        const btcSupportsSide =
          (btcRegime === 'BULL_PUMP' && wantLong) || (btcRegime === 'BEAR_DUMP' && !wantLong);

        const activeSec = getCoinSector(symbol, tickerSectorMap.get(symbol));
        const secCheck = canEnterSectorSide(
          activeSec.id,
          side,
          analysis.conviction,
          impulseActive || btcSupportsSide
        );

        if (btcOpposesSide) {
          failedSymbolCooldownRef.current.set(symbol, now + 60_000);
          pushEvent(
            'SCAN',
            `بوصلة البيتكوين حجبت ${symbol} (${side}): اتجاه البيتكوين الانفجاري معاكس الآن`,
            `BTC Leader blocked counter-wave ${symbol} (${side})`
          );
        } else if (!secCheck.allowed) {
          failedSymbolCooldownRef.current.set(symbol, now + 90_000);
          pushEvent(
            'SCAN',
            `إدارة القطاع أجّلت ${symbol} (${side}): قطاع «${activeSec.nameAr}» — ${secCheck.reasonAr}`,
            `Sector Cap deferred ${symbol} (${side}): ${activeSec.nameEn} — ${secCheck.reasonEn}`
          );
        } else if (wantLong || (vaultConfig.allowFutures && vaultConfig.allowShorts)) {
          const execMode: MarketMode =
            vaultConfig.allowFutures && (analysis.recommendedMode === 'FUTURES' || !wantLong)
              ? 'FUTURES'
              : 'SPOT';
          const rawLev =
            execMode === 'SPOT'
              ? 1
              : Math.min(Math.max(5, analysis.recommendedLeverage), vaultConfig.maxLeverageCap);
          const lev =
            execMode === 'SPOT'
              ? 1
              : Math.max(2, Math.min(vaultConfig.maxLeverageCap, Math.round(rawLev * activeLearnAdj.levMultiplier)));
          const candGrade: 'A+' | 'A' | 'B+' =
            analysis.conviction >= 78 ? 'A+' : analysis.conviction >= 66 ? 'A' : 'B+';
          const sizing = computeSafeAutoMargin(execMode, symbol, candGrade);
          const margin = sizing.marginUsd;
          const btcMinNotionalBlocked =
            executionTarget === 'BINANCE' &&
            execMode === 'FUTURES' &&
            symbol === 'BTCUSDT' &&
            margin * lev < 105;

          const tpPct =
            (harvestPace === 'SCALP' ? 0.0055 : Math.max(0.016, (analysis.indicators.atrPct / 100) * 2.5)) *
            activeLearnAdj.partialTpMultiplier;
          const slPct =
            (harvestPace === 'SCALP' ? 0.0032 : Math.max(0.011, (analysis.indicators.atrPct / 100) * 1.5)) *
            activeLearnAdj.slMultiplier;
          const slPrice = wantLong ? analysis.entryPrice * (1 - slPct) : analysis.entryPrice * (1 + slPct);
          const baseTpPrice = wantLong ? analysis.entryPrice * (1 + tpPct) : analysis.entryPrice * (1 - tpPct);
          const harmonicTp = resolveHarmonicDTarget({
            side,
            entryPrice: analysis.entryPrice,
            stopLoss: slPrice,
            fallbackTp: baseTpPrice,
            harmonic: analysis.patterns.harmonic,
            interval,
            mode: execMode,
            atrPct: analysis.indicators.atrPct,
          });
          const tpPrice = harmonicTp.takeProfit;

          const gate = evaluatePreTradeGate({
            side,
            mode: execMode,
            marginUsd: margin,
            leverage: lev,
            entryPrice: analysis.entryPrice,
            takeProfit: tpPrice,
            candles,
            candles1h,
            candles4h,
          });

          const gatePassed =
            gate.allPassed ||
            ((impulseActive || btcSupportsSide) && gate.feeViable && gate.volumeRatio >= 0.75);

          if (!btcMinNotionalBlocked && (!strictPreTradeGuard || gatePassed)) {
            lastAutoEntryRef.current = now;
            if (harmonicTp.usedHarmonicD) {
              pushEvent(
                'OPEN',
                `هدف هارمونيك D (${interval}): تم ضبط هدف ${symbol} على $${formatPrice(tpPrice)} (${harmonicTp.harmonicName} · ${harmonicTp.targetPct}%)`,
                `Harmonic D Target (${interval}): locked ${symbol} TP at $${formatPrice(tpPrice)} (${harmonicTp.harmonicName} · ${harmonicTp.targetPct}%)`
              );
            }
            openPosition({
              targetSymbol: symbol,
              side,
              mode: execMode,
              leverage: lev,
              marginUsd: margin,
              entryPrice: analysis.entryPrice,
              stopLoss: slPrice,
              takeProfit: tpPrice,
              conviction: Math.max(analysis.conviction, chartImpulse.strength),
              strategyName: impulseActive
                ? 'BREAKOUT_IMPULSE_SNIPER'
                : harmonicTp.usedHarmonicD
                  ? 'HARMONIC_D_SNIPER'
                  : vaultConfig.activeStrategy,
            });
            return;
          } else {
            failedSymbolCooldownRef.current.set(symbol, now + 90_000);
            const blockReasonAr = !gate.mtfAligned
              ? gate.mtfReasonAr
              : !gate.volumeConfirmed
                ? gate.volumeReasonAr
                : gate.feeReasonAr;
            const blockReasonEn = !gate.mtfAligned
              ? gate.mtfReasonEn
              : !gate.volumeConfirmed
                ? gate.volumeReasonEn
                : gate.feeReasonEn;
            pushEvent(
              'SCAN',
              `فلتر الحماية حجب دخول ${symbol}: ${blockReasonAr}`,
              `Pre-Trade Guard filtered ${symbol}: ${blockReasonEn}`
            );
          }
        }
      }
    }

    // Candidate B: Smart Top-6 Multi-Sector Rotating Scanner + BTC Market-Leader Wave Hunter
    if (circuitMetrics.trippedReason || scannerBusyRef.current) return;

    const minVolUsd = harvestPace === 'SCALP' ? 15_000_000 : 25_000_000;
    const rankedPool: Array<{ ticker: TickerItem; sectorId: string; activityScore: number }> = [];

    for (const tk of tickers) {
      const tkCooldownUntil = failedSymbolCooldownRef.current.get(tk.symbol) ?? 0;
      if (
        openSet.has(tk.symbol) ||
        tk.high24h <= tk.low24h ||
        tk.price <= 0 ||
        now < tkCooldownUntil
      ) {
        continue;
      }
      // For compact real Futures accounts (<$25), skip BTCUSDT ($100 MIN_NOTIONAL) so scanner hunts BTC-led altcoin pumps!
      if (executionTarget === 'BINANCE' && realFuturesAvail < 25 && tk.symbol === 'BTCUSDT') {
        continue;
      }
      if (strictPreTradeGuard && tk.volume24h < minVolUsd) continue;

      const secId = getCoinSector(tk.symbol, tk.sector).id;
      const longExp = sectorExposure.get(`${secId}:LONG`);
      const shortExp = sectorExposure.get(`${secId}:SHORT`);
      const longMaxed = (longExp?.total ?? 0) >= 2;
      const shortMaxed =
        !(vaultConfig.allowFutures && vaultConfig.allowShorts) || (shortExp?.total ?? 0) >= 2;
      if (longMaxed && shortMaxed) continue;

      const absMom = Math.abs(tk.change24h);
      const liqBonus = Math.min(20, Math.log10(Math.max(1_000_000, tk.volume24h)) * 2.1);
      const rangeSpanPct = ((tk.high24h - tk.low24h) / tk.low24h) * 100;
      // Skip ultra-sluggish coins (<1.35% 24h range) where exchange fees eat tight targets
      if (strictPreTradeGuard && rangeSpanPct < 1.35) continue;
      // Boost coins moving in alignment with BTC Leader wave!
      const btcWaveBoost =
        (btcRegime === 'BULL_PUMP' && tk.change24h >= -0.5) ||
        (btcRegime === 'BEAR_DUMP' && tk.change24h <= 0.5)
          ? 14
          : 0;
      const learnRankAdj = evaluateLearnedAdjustment(learningProfile, tk.symbol, harvestPace);
      if (learnRankAdj.blocked) continue;
      const activityScore =
        absMom * 4.2 +
        Math.min(18, rangeSpanPct * 1.4) +
        liqBonus +
        btcWaveBoost +
        learnRankAdj.scoreDelta * 1.25;

      rankedPool.push({ ticker: tk, sectorId: secId, activityScore });
    }

    // Sort by live activity & pick up to 6 diversified candidates (max 2 per sector per sweep!)
    rankedPool.sort((a, b) => b.activityScore - a.activityScore);
    const sectorQuota = new Map<string, number>();
    const candidateQueue: TickerItem[] = [];

    // In AUTO or SNIPER_15X mode, prioritize the active chart symbol first if eligible
    if (harvestPace === 'AUTO' || harvestPace === 'SNIPER_15X') {
      const activePoolItem = rankedPool.find((item) => item.ticker.symbol === symbol);
      if (activePoolItem) {
        sectorQuota.set(activePoolItem.sectorId, 1);
        candidateQueue.push(activePoolItem.ticker);
      }
    }

    for (const item of rankedPool) {
      if (candidateQueue.some((c) => c.symbol === item.ticker.symbol)) continue;
      const count = sectorQuota.get(item.sectorId) ?? 0;
      if (count >= 2) continue;
      sectorQuota.set(item.sectorId, count + 1);
      candidateQueue.push(item.ticker);
      if (candidateQueue.length >= 6) break;
    }

    if (candidateQueue.length > 0) {
      scannerBusyRef.current = true;
      lastAutoEntryRef.current = now;

      (async () => {
        const scannedLabels: string[] = [];
        let lastRejectAr = '';
        let lastRejectEn = '';

        for (const ticker of candidateQueue) {
          try {
            const execMode: MarketMode = vaultConfig.allowFutures ? 'FUTURES' : 'SPOT';

            // ===== AUTO-ADAPTIVE ROUTER (Dynamically picks Sniper 10x-15x / Quant Swing / Quick Scalp per coin!) =====
            if (harvestPace === 'AUTO') {
              const [r5, r15, r1h, rOb] = await Promise.all([
                fetch(`/api/market/klines?symbol=${encodeURIComponent(ticker.symbol)}&interval=5m&limit=100`),
                fetch(`/api/market/klines?symbol=${encodeURIComponent(ticker.symbol)}&interval=15m&limit=100`),
                fetch(`/api/market/klines?symbol=${encodeURIComponent(ticker.symbol)}&interval=1h&limit=100`),
                fetch(`/api/market/orderbook?symbol=${encodeURIComponent(ticker.symbol)}&limit=20`).catch(() => null),
              ]);
              if (!r5.ok || !r15.ok || !r1h.ok) {
                failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 90_000);
                continue;
              }
              const d5 = (await r5.json()) as { candles?: Candle[] };
              const d15 = (await r15.json()) as { candles?: Candle[] };
              const d1h = (await r1h.json()) as { candles?: Candle[] };
              const obData = rOb && rOb.ok ? ((await rOb.json()) as OrderBookData) : null;
              const obImbalance = typeof obData?.imbalance === 'number' ? obData.imbalance : 0;

              const c5 = d5.candles ?? [];
              const c15 = d15.candles ?? [];
              const c1h = d1h.candles ?? [];
              scannedLabels.push(ticker.symbol.replace('USDT', ''));

              const learnAdj = evaluateLearnedAdjustment(learningProfile, ticker.symbol, harvestPace);
              if (learnAdj.blocked) {
                failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 300_000);
                lastRejectAr = learnAdj.noteAr;
                lastRejectEn = learnAdj.noteEn;
                continue;
              }

              const decision = selectAdaptiveTradeProfile({
                symbol: ticker.symbol,
                candles5m: c5,
                candles15m: c15,
                candles1h: c1h,
                orderBookImbalance: obImbalance,
                mode: execMode,
                maxLeverageCap: vaultConfig.maxLeverageCap,
                minConviction: Math.max(50, Math.min(84, vaultConfig.minConviction - learnAdj.scoreDelta)),
                allowShorts: vaultConfig.allowShorts,
                btcRegime,
              });

              if (!decision.approved) {
                failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 120_000);
                lastRejectAr = `${ticker.symbol.replace('USDT', '')}: ${decision.reasonAr}`;
                lastRejectEn = `${ticker.symbol.replace('USDT', '')}: ${decision.reasonEn}`;
                continue;
              }

              const candSec = getCoinSector(ticker.symbol, ticker.sector);
              const secCheck = canEnterSectorSide(
                candSec.id,
                decision.side,
                decision.score,
                decision.chosenMode === 'SNIPER_15X'
              );
              if (!secCheck.allowed) {
                failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 120_000);
                lastRejectAr = `${ticker.symbol.replace('USDT', '')}: ${secCheck.reasonAr}`;
                lastRejectEn = `${ticker.symbol.replace('USDT', '')}: ${secCheck.reasonEn}`;
                continue;
              }

              // Apply learned SL, Partial TP & Leverage calibration + Dynamic Risk Sizing!
              const slDist = Math.abs(decision.entryPrice - decision.stopLoss) * learnAdj.slMultiplier;
              const calibratedSl =
                decision.side === 'LONG' ? decision.entryPrice - slDist : decision.entryPrice + slDist;
              const calibratedPartialTp = decision.partialTpPrice
                ? decision.side === 'LONG'
                  ? decision.entryPrice +
                    Math.abs(decision.partialTpPrice - decision.entryPrice) * learnAdj.partialTpMultiplier
                  : decision.entryPrice -
                    Math.abs(decision.partialTpPrice - decision.entryPrice) * learnAdj.partialTpMultiplier
                : undefined;
              const calibratedLev =
                execMode === 'SPOT'
                  ? 1
                  : Math.max(
                      2,
                      Math.min(vaultConfig.maxLeverageCap, Math.round(decision.leverage * learnAdj.levMultiplier))
                    );

              const sizing = computeSafeAutoMargin(
                execMode,
                ticker.symbol,
                decision.grade === 'REJECT' ? 'B' : decision.grade
              );
              const margin = sizing.marginUsd;
              if (
                executionTarget === 'BINANCE' &&
                execMode === 'FUTURES' &&
                ticker.symbol === 'BTCUSDT' &&
                margin * calibratedLev < 105
              ) {
                continue;
              }

              pushEvent(
                'OPEN',
                `${decision.reasonAr} · ${ticker.symbol} (${decision.side} ${calibratedLev}x) · ${sizing.reasonAr} · ${learnAdj.noteAr} · هدف $${formatPrice(decision.takeProfit)}${decision.usedHarmonicD ? ` (${decision.harmonicName})` : ''}${calibratedPartialTp ? ` · حجز 50% عند $${formatPrice(calibratedPartialTp)}` : ''}`,
                `${decision.reasonEn} · ${ticker.symbol} (${decision.side} ${calibratedLev}x) · ${sizing.reasonEn} · ${learnAdj.noteEn} · TP $${formatPrice(decision.takeProfit)}${decision.usedHarmonicD ? ` (${decision.harmonicName})` : ''}${calibratedPartialTp ? ` · 50% TP1 $${formatPrice(calibratedPartialTp)}` : ''}`
              );

              openPosition({
                targetSymbol: ticker.symbol,
                side: decision.side,
                mode: execMode,
                leverage: calibratedLev,
                marginUsd: margin,
                entryPrice: decision.entryPrice,
                stopLoss: calibratedSl,
                takeProfit: decision.takeProfit,
                partialTpPrice: calibratedPartialTp,
                conviction: decision.score,
                strategyName: decision.strategyName,
              });
              return;
            }

            // ===== ELITE A+ SNIPER 10x–15x PIPELINE (5m + 15m + 1h + Real Orderbook Imbalance + 50% Partial TP) =====
            if (harvestPace === 'SNIPER_15X') {
              const [r5, r15, r1h, rOb] = await Promise.all([
                fetch(`/api/market/klines?symbol=${encodeURIComponent(ticker.symbol)}&interval=5m&limit=100`),
                fetch(`/api/market/klines?symbol=${encodeURIComponent(ticker.symbol)}&interval=15m&limit=100`),
                fetch(`/api/market/klines?symbol=${encodeURIComponent(ticker.symbol)}&interval=1h&limit=100`),
                fetch(`/api/market/orderbook?symbol=${encodeURIComponent(ticker.symbol)}&limit=20`).catch(() => null),
              ]);
              if (!r5.ok || !r15.ok || !r1h.ok) {
                failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 90_000);
                continue;
              }
              const d5 = (await r5.json()) as { candles?: Candle[] };
              const d15 = (await r15.json()) as { candles?: Candle[] };
              const d1h = (await r1h.json()) as { candles?: Candle[] };
              const obData = rOb && rOb.ok ? ((await rOb.json()) as OrderBookData) : null;
              const obImbalance = typeof obData?.imbalance === 'number' ? obData.imbalance : 0;

              const c5 = d5.candles ?? [];
              const c15 = d15.candles ?? [];
              const c1h = d1h.candles ?? [];
              scannedLabels.push(ticker.symbol.replace('USDT', ''));

              const learnAdj = evaluateLearnedAdjustment(learningProfile, ticker.symbol, harvestPace);
              if (learnAdj.blocked) {
                failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 300_000);
                lastRejectAr = learnAdj.noteAr;
                lastRejectEn = learnAdj.noteEn;
                continue;
              }

              const sniper = evaluateSniperAPlusSetup({
                symbol: ticker.symbol,
                candles5m: c5,
                candles15m: c15,
                candles1h: c1h,
                orderBookImbalance: obImbalance,
                mode: execMode,
                maxLeverageCap: vaultConfig.maxLeverageCap,
                allowShorts: vaultConfig.allowShorts,
                btcRegime,
              });

              if (!sniper.approved) {
                failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 120_000);
                lastRejectAr = `${ticker.symbol.replace('USDT', '')}: ${sniper.reasonAr}`;
                lastRejectEn = `${ticker.symbol.replace('USDT', '')}: ${sniper.reasonEn}`;
                continue;
              }

              const candSec = getCoinSector(ticker.symbol, ticker.sector);
              const secCheck = canEnterSectorSide(candSec.id, sniper.side, sniper.sniperScore, true);
              if (!secCheck.allowed) {
                failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 120_000);
                lastRejectAr = `${ticker.symbol.replace('USDT', '')}: ${secCheck.reasonAr}`;
                lastRejectEn = `${ticker.symbol.replace('USDT', '')}: ${secCheck.reasonEn}`;
                continue;
              }

              const slDist = Math.abs(sniper.entryPrice - sniper.stopLoss) * learnAdj.slMultiplier;
              const calibratedSl =
                sniper.side === 'LONG' ? sniper.entryPrice - slDist : sniper.entryPrice + slDist;
              const calibratedPartialTp =
                sniper.side === 'LONG'
                  ? sniper.entryPrice +
                    Math.abs(sniper.partialTpPrice - sniper.entryPrice) * learnAdj.partialTpMultiplier
                  : sniper.entryPrice -
                    Math.abs(sniper.partialTpPrice - sniper.entryPrice) * learnAdj.partialTpMultiplier;
              const calibratedLev =
                execMode === 'SPOT'
                  ? 1
                  : Math.max(
                      5,
                      Math.min(vaultConfig.maxLeverageCap, Math.round(sniper.leverage * learnAdj.levMultiplier))
                    );

              const sizing = computeSafeAutoMargin(
                execMode,
                ticker.symbol,
                sniper.grade === 'REJECT' ? 'A' : sniper.grade
              );
              const margin = sizing.marginUsd;
              if (
                executionTarget === 'BINANCE' &&
                execMode === 'FUTURES' &&
                ticker.symbol === 'BTCUSDT' &&
                margin * calibratedLev < 105
              ) {
                continue;
              }

              pushEvent(
                'OPEN',
                `قناص ${sniper.grade} (${sniper.sniperScore}/100) على ${ticker.symbol} برافعة ${calibratedLev}x · ${sizing.reasonAr} · سيولة دفتر ${obImbalance >= 0 ? '+' : ''}${obImbalance.toFixed(0)}% · حجز 50% عند $${formatPrice(calibratedPartialTp)} · هدف نهائي $${formatPrice(sniper.finalTpPrice)}${sniper.usedHarmonicD ? ` (${sniper.harmonicName})` : ''}`,
                `${sniper.grade} Sniper (${sniper.sniperScore}/100) ${ticker.symbol} ${calibratedLev}x · ${sizing.reasonEn} · OB ${obImbalance >= 0 ? '+' : ''}${obImbalance.toFixed(0)}% · 50% TP1 $${formatPrice(calibratedPartialTp)} · Final TP $${formatPrice(sniper.finalTpPrice)}${sniper.usedHarmonicD ? ` (${sniper.harmonicName})` : ''}`
              );

              openPosition({
                targetSymbol: ticker.symbol,
                side: sniper.side,
                mode: execMode,
                leverage: calibratedLev,
                marginUsd: margin,
                entryPrice: sniper.entryPrice,
                stopLoss: calibratedSl,
                takeProfit: sniper.finalTpPrice,
                partialTpPrice: calibratedPartialTp,
                conviction: sniper.sniperScore,
                strategyName: sniper.usedHarmonicD
                  ? `SNIPER_${sniper.grade}_HARMONIC_D`
                  : `SNIPER_${sniper.grade}_15X`,
              });
              return;
            }

            // ===== STANDARD SCALP / SWING MULTI-SECTOR PIPELINE (now enhanced with live Orderbook Wall Check!) =====
            const [r15, r1h] = await Promise.all([
              fetch(`/api/market/klines?symbol=${encodeURIComponent(ticker.symbol)}&interval=15m&limit=100`),
              fetch(`/api/market/klines?symbol=${encodeURIComponent(ticker.symbol)}&interval=1h&limit=100`),
            ]);
            if (!r15.ok || !r1h.ok) {
              failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 90_000);
              continue;
            }
            const d15 = (await r15.json()) as { candles?: Candle[] };
            const d1h = (await r1h.json()) as { candles?: Candle[] };
            const c15 = d15.candles ?? [];
            const c1h = d1h.candles ?? [];
            if (c15.length < 35 || c1h.length < 35) {
              failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 180_000);
              continue;
            }

            const candAnalysis = analyzeQuantSignal(c15, ticker.symbol, '15m', 0, 0, execMode);
            const h1Bias = computeHigherTimeframeBias(c1h, '1h');
            const coinImpulse = detectBreakoutImpulse(c15);
            scannedLabels.push(ticker.symbol.replace('USDT', ''));

            // Determine native direction from real 15m Quant + Breakout Impulse + BTC Leader Wave!
            let side: 'LONG' | 'SHORT' | null = null;
            if (coinImpulse.side === 'LONG' && coinImpulse.strength >= 60) {
              side = 'LONG';
            } else if (
              coinImpulse.side === 'SHORT' &&
              coinImpulse.strength >= 60 &&
              vaultConfig.allowFutures &&
              vaultConfig.allowShorts
            ) {
              side = 'SHORT';
            } else if (btcRegime === 'BULL_PUMP' && candAnalysis.netBias >= 3) {
              side = 'LONG';
            } else if (
              btcRegime === 'BEAR_DUMP' &&
              candAnalysis.netBias <= -3 &&
              vaultConfig.allowFutures &&
              vaultConfig.allowShorts
            ) {
              side = 'SHORT';
            } else if (candAnalysis.netBias >= 8) {
              side = 'LONG';
            } else if (
              candAnalysis.netBias <= -8 &&
              vaultConfig.allowFutures &&
              vaultConfig.allowShorts
            ) {
              side = 'SHORT';
            }

            if (!side) {
              failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 180_000);
              lastRejectAr = `${ticker.symbol.replace('USDT', '')}: حيادي بدون زخم واضح`;
              lastRejectEn = `${ticker.symbol.replace('USDT', '')}: neutral momentum`;
              continue;
            }

            const wantLong = side === 'LONG';
            const btcOpposesSide =
              (btcRegime === 'BULL_PUMP' && !wantLong) || (btcRegime === 'BEAR_DUMP' && wantLong);
            const btcSupportsSide =
              (btcRegime === 'BULL_PUMP' && wantLong) || (btcRegime === 'BEAR_DUMP' && !wantLong);
            const hasImpulseOverride =
              (coinImpulse.side === side && coinImpulse.strength >= 62) ||
              (btcSupportsSide && candAnalysis.netBias * (wantLong ? 1 : -1) >= 4);

            if (btcOpposesSide) {
              failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 120_000);
              lastRejectAr = `${ticker.symbol.replace('USDT', '')}: معاكس لبوصلة البيتكوين`;
              lastRejectEn = `${ticker.symbol.replace('USDT', '')}: opposes BTC leader wave`;
              continue;
            }

            const candSec = getCoinSector(ticker.symbol, ticker.sector);
            const secCheck = canEnterSectorSide(
              candSec.id,
              side,
              Math.max(candAnalysis.conviction, coinImpulse.strength),
              hasImpulseOverride
            );
            if (!secCheck.allowed) {
              failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 150_000);
              lastRejectAr = `${ticker.symbol.replace('USDT', '')}: ${secCheck.reasonAr}`;
              lastRejectEn = `${ticker.symbol.replace('USDT', '')}: ${secCheck.reasonEn}`;
              continue;
            }

            const h1Opposes = h1Bias
              ? wantLong
                ? h1Bias.trend === 'BEARISH'
                : h1Bias.trend === 'BULLISH'
              : false;

            const learnAdj = evaluateLearnedAdjustment(learningProfile, ticker.symbol, harvestPace);
            if (learnAdj.blocked) {
              failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 300_000);
              lastRejectAr = learnAdj.noteAr;
              lastRejectEn = learnAdj.noteEn;
              continue;
            }

            // Time-Normalized Volume check + Smart Breakout Impulse Override for lagging 1h HTF!
            const volRatio = computeTimeAdjustedVolumeRatio(c15);
            const minVolRatio = hasImpulseOverride ? 0.65 : harvestPace === 'SCALP' ? 0.7 : 0.85;
            const baseMinScanConv = hasImpulseOverride
              ? 48
              : harvestPace === 'SCALP'
                ? 52
                : Math.min(vaultConfig.minConviction, 60);
            const minScanConviction = Math.max(46, Math.min(82, baseMinScanConv - learnAdj.scoreDelta));

            const rawLev =
              execMode === 'SPOT'
                ? 1
                : Math.min(Math.max(5, candAnalysis.recommendedLeverage), vaultConfig.maxLeverageCap);
            const lev =
              execMode === 'SPOT'
                ? 1
                : Math.max(2, Math.min(vaultConfig.maxLeverageCap, Math.round(rawLev * learnAdj.levMultiplier)));
            const scanGrade: 'A+' | 'A' | 'B+' | 'B' =
              Math.max(candAnalysis.conviction, coinImpulse.strength) >= 78
                ? 'A+'
                : Math.max(candAnalysis.conviction, coinImpulse.strength) >= 68
                  ? 'A'
                  : Math.max(candAnalysis.conviction, coinImpulse.strength) >= 58
                    ? 'B+'
                    : 'B';
            const sizing = computeSafeAutoMargin(execMode, ticker.symbol, scanGrade);
            const margin = sizing.marginUsd;

            const tpPct =
              (harvestPace === 'SCALP'
                ? 0.0055
                : Math.max(0.016, (candAnalysis.indicators.atrPct / 100) * 2.4)) *
              learnAdj.partialTpMultiplier;
            const slPct =
              (harvestPace === 'SCALP'
                ? 0.0032
                : Math.max(0.011, (candAnalysis.indicators.atrPct / 100) * 1.45)) *
              learnAdj.slMultiplier;
            const roundTripFee = execMode === 'FUTURES' ? 0.0012 : 0.0022;
            const netEdgeOk = tpPct > roundTripFee * 2.8;

            const h1Blocked = h1Opposes && !hasImpulseOverride;
            const passedChecks =
              !strictPreTradeGuard ||
              (!h1Blocked &&
                volRatio >= minVolRatio &&
                Math.max(candAnalysis.conviction, coinImpulse.strength) >= minScanConviction &&
                netEdgeOk);

            if (!passedChecks) {
              failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 180_000);
              lastRejectAr = h1Blocked
                ? `${ticker.symbol.replace('USDT', '')}: فريم 1h معاكس`
                : volRatio < minVolRatio
                  ? `${ticker.symbol.replace('USDT', '')}: الحجم ${volRatio.toFixed(2)}x`
                  : `${ticker.symbol.replace('USDT', '')}: يقين ${candAnalysis.conviction}%`;
              lastRejectEn = h1Blocked
                ? `${ticker.symbol.replace('USDT', '')}: 1h counter-trend`
                : volRatio < minVolRatio
                  ? `${ticker.symbol.replace('USDT', '')}: vol ${volRatio.toFixed(2)}x`
                  : `${ticker.symbol.replace('USDT', '')}: conviction ${candAnalysis.conviction}%`;
              continue;
            }

            // Live Orderbook Wall Check on Finalist (prevents slamming blindly into heavy opposing walls!)
            try {
              const rOb = await fetch(
                `/api/market/orderbook?symbol=${encodeURIComponent(ticker.symbol)}&limit=20`
              );
              if (rOb.ok) {
                const ob = (await rOb.json()) as OrderBookData;
                const obImb = typeof ob.imbalance === 'number' ? ob.imbalance : 0;
                if ((wantLong && obImb < -24) || (!wantLong && obImb > 24)) {
                  failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 120_000);
                  lastRejectAr = `${ticker.symbol.replace('USDT', '')}: جدار معاكس بدفتر الأوامر (${obImb.toFixed(0)}%)`;
                  lastRejectEn = `${ticker.symbol.replace('USDT', '')}: opposing orderbook wall (${obImb.toFixed(0)}%)`;
                  continue;
                }
              }
            } catch {
              // Non-fatal
            }

            // Verified setup (with BTC Leader & Breakout Impulse Override!) -> Check fast 5m/15m Harmonic D-leg TP target safely before executing!
            const slPrice = wantLong
              ? candAnalysis.entryPrice * (1 - slPct)
              : candAnalysis.entryPrice * (1 + slPct);
            const baseTpPrice = wantLong
              ? candAnalysis.entryPrice * (1 + tpPct)
              : candAnalysis.entryPrice * (1 - tpPct);

            let finalTpPrice = baseTpPrice;
            let harmonicTpSource: { tf: Timeframe; name: string; pct: number } | null = null;

            // Priority 1: Live 5m Harmonic XABCD Point-D leg target (high hit-rate on fast lower timeframes!)
            try {
              const r5 = await fetch(
                `/api/market/klines?symbol=${encodeURIComponent(ticker.symbol)}&interval=5m&limit=100`
              );
              if (r5.ok) {
                const d5 = (await r5.json()) as { candles?: Candle[] };
                const c5 = d5.candles ?? [];
                if (c5.length >= 35) {
                  const a5 = analyzeQuantSignal(c5, ticker.symbol, '5m', 0, 0, execMode);
                  const h5 = resolveHarmonicDTarget({
                    side,
                    entryPrice: candAnalysis.entryPrice,
                    stopLoss: slPrice,
                    fallbackTp: baseTpPrice,
                    harmonic: a5.patterns.harmonic,
                    interval: '5m',
                    mode: execMode,
                    atrPct: a5.indicators.atrPct,
                  });
                  if (h5.usedHarmonicD && h5.harmonicName) {
                    finalTpPrice = h5.takeProfit;
                    harmonicTpSource = { tf: '5m', name: h5.harmonicName, pct: h5.targetPct };
                  }
                }
              }
            } catch {
              // Non-fatal: safely falls through to 15m Harmonic D or base ATR TP
            }

            // Priority 2: 15m Harmonic XABCD Point-D leg target
            if (!harmonicTpSource) {
              const h15 = resolveHarmonicDTarget({
                side,
                entryPrice: candAnalysis.entryPrice,
                stopLoss: slPrice,
                fallbackTp: baseTpPrice,
                harmonic: candAnalysis.patterns.harmonic,
                interval: '15m',
                mode: execMode,
                atrPct: candAnalysis.indicators.atrPct,
              });
              if (h15.usedHarmonicD && h15.harmonicName) {
                finalTpPrice = h15.takeProfit;
                harmonicTpSource = { tf: '15m', name: h15.harmonicName, pct: h15.targetPct };
              }
            }

            if (harmonicTpSource) {
              pushEvent(
                'OPEN',
                `هدف هارمونيك D (${harmonicTpSource.tf}): تم ضبط هدف ${ticker.symbol} على $${formatPrice(finalTpPrice)} (${harmonicTpSource.name} · ${harmonicTpSource.pct}%)`,
                `Harmonic D Target (${harmonicTpSource.tf}): locked ${ticker.symbol} TP at $${formatPrice(finalTpPrice)} (${harmonicTpSource.name} · ${harmonicTpSource.pct}%)`
              );
            }

            openPosition({
              targetSymbol: ticker.symbol,
              side,
              mode: execMode,
              leverage: lev,
              marginUsd: margin,
              entryPrice: candAnalysis.entryPrice,
              stopLoss: slPrice,
              takeProfit: finalTpPrice,
              conviction: Math.max(candAnalysis.conviction, coinImpulse.strength),
              strategyName: hasImpulseOverride
                ? 'BTC_IMPULSE_HUNTER'
                : harmonicTpSource
                  ? 'HARMONIC_D_SCANNER'
                  : 'MULTI_SECTOR_SCANNER',
            });
            return;
          } catch {
            failedSymbolCooldownRef.current.set(ticker.symbol, Date.now() + 90_000);
          }
        }

        if (scannedLabels.length > 0) {
          pushEvent(
            'SCAN',
            harvestPace === 'AUTO'
              ? `فحص ذكي تلقائي لـ ${scannedLabels.length} عملات (${scannedLabels.join(' · ')}) — لا فرصة مكتملة الآن (${lastRejectAr})`
              : harvestPace === 'SNIPER_15X'
                ? `فحص قناص 15x لـ ${scannedLabels.length} عملات (${scannedLabels.join(' · ')}) — لا فرصة A+ مكتملة الآن (${lastRejectAr})`
                : `مسح دوّار لـ ${scannedLabels.length} عملات (${scannedLabels.join(' · ')}) — لا فرصة مكتملة الآن (${lastRejectAr}) · جارٍ التبديل للدفعة التالية`,
            harvestPace === 'AUTO'
              ? `Auto-Adaptive scan across ${scannedLabels.length} pairs (${scannedLabels.join(' · ')}) — waiting for confirmed setup (${lastRejectEn})`
              : harvestPace === 'SNIPER_15X'
                ? `A+ Sniper 15x scan across ${scannedLabels.length} pairs (${scannedLabels.join(' · ')}) — waiting for elite setup (${lastRejectEn})`
                : `Rotated scan across ${scannedLabels.length} pairs (${scannedLabels.join(' · ')}) — no full setup (${lastRejectEn}) · advancing queue`
          );
        }
      })().finally(() => {
        scannerBusyRef.current = false;
      });
    }
  }, [
    tickers,
    positions,
    vaultConfig,
    analysis,
    candles,
    candles1h,
    candles4h,
    strictPreTradeGuard,
    circuitMetrics.trippedReason,
    symbol,
    activeTicker.price,
    balanceUsd,
    binanceStatus?.connected,
    binanceStatus?.futuresUsdtAvailable,
    realBinancePositions,
    harvestPace,
    executionTarget,
    orderMarginUsd,
    learningProfile,
    serverAutopilot?.config.enabled,
    closePosition,
    openPosition,
    pushEvent,
  ]);

  // Pair Search Handler (supports ANY valid Binance USDT coin)
  async function handlePairSearch(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = pairSearch.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleaned) return;
    const fullSym = cleaned.endsWith('USDT') ? cleaned : `${cleaned}USDT`;
    setSearchError(null);

    try {
      const res = await fetch(`/api/market/ticker?symbol=${encodeURIComponent(fullSym)}`);
      if (!res.ok) {
        setSearchError(
          lang === 'ar' ? `الزوج ${fullSym} غير متاح على المنصة` : `Pair ${fullSym} not found`
        );
        return;
      }
      const data = (await res.json()) as TickerItem;
      setCustomTicker(data);
      setSymbol(data.symbol);
      setPairSearch('');
    } catch {
      setSearchError(lang === 'ar' ? 'خطأ في البحث عن العملة' : 'Pair lookup failed');
    }
  }

  const toggleAutoEngine = () => {
    if (!vaultConfig.autoEnabled && circuitMetrics.trippedReason) {
      setActionFeedback(circuitMetrics.trippedReason);
      return;
    }
    setVaultConfig((prev) => {
      const next = !prev.autoEnabled;
      if (next) {
        lastAutoEntryRef.current = 0; // Trigger immediate scan upon activation
        pushEvent(
          'SCAN',
          `تم تفعيل المحرك المؤتمت (${executionTarget === 'BINANCE' ? 'حقيقي باينانس + حماية TP/SL' : 'افتراضي حي'}) — جارٍ فحص الشموع الحية`,
          `Auto Engine started (${executionTarget === 'BINANCE' ? 'REAL Binance + Server Brackets' : 'Virtual Live'}) — candle-verified scan active`
        );
      } else {
        pushEvent(
          'SCAN',
          'تم إيقاف فتح الصفقات الآلية الجديدة مؤقتاً (المراكز المفتوحة ما زالت محمية)',
          'Auto-entry paused (existing positions remain TP/SL protected)'
        );
      }
      return { ...prev, autoEnabled: next };
    });
  };

  const handleSelectExecutionTarget = (target: 'PAPER' | 'BINANCE') => {
    if (target === 'BINANCE' && !binanceStatus?.connected) {
      setActiveView('vault');
      setActionFeedback(
        lang === 'ar'
          ? 'لتفعيل الوضع الحقيقي، أضف BINANCE_API_KEY و BINANCE_API_SECRET في Settings > Secrets ثم اضغط فحص الاتصال.'
          : 'To activate Real Mode, configure BINANCE_API_KEY and BINANCE_API_SECRET in Settings > Secrets then verify connection.'
      );
      return;
    }
    setExecutionTarget(target);
  };

  const activePositionOnChart = useMemo(
    () => displayedPositions.find((p) => p.symbol === symbol) ?? null,
    [displayedPositions, symbol]
  );

  const directionLabel = (dir: NonNullable<typeof analysis>['direction']) => {
    const map =
      lang === 'ar'
        ? {
            STRONG_LONG: 'شراء يقيني مرتفع',
            LONG: 'ميل شرائي كمي',
            NEUTRAL: 'حياد / انتظار التوافق',
            SHORT: 'ميل بيعي كمي',
            STRONG_SHORT: 'بيع مكشوف يقيني',
          }
        : {
            STRONG_LONG: 'HIGH-CONVICTION LONG',
            LONG: 'QUANT LONG BIAS',
            NEUTRAL: 'NEUTRAL / WAIT',
            SHORT: 'QUANT SHORT BIAS',
            STRONG_SHORT: 'HIGH-CONVICTION SHORT',
          };
    return map[dir];
  };

  const regimeLabel = (reg: NonNullable<typeof analysis>['regime']) => {
    const map =
      lang === 'ar'
        ? {
            TRENDING: 'اتجاهي ممتد (Trending)',
            MEAN_REVERTING: 'ارتداد للمتوسط (Mean-Reverting)',
            BREAKOUT_SQUEEZE: 'انضغاط انفجاري (Squeeze)',
            TRANSITIONAL: 'مرحلة انتقالية',
          }
        : {
            TRENDING: 'Trending Persistence',
            MEAN_REVERTING: 'Mean-Reverting Range',
            BREAKOUT_SQUEEZE: 'Volatility Squeeze',
            TRANSITIONAL: 'Transitional Regime',
          };
    return map[reg];
  };

  // Live Total Equity & Floating PnL for the top Obsidian Kinetic Strip & Obsidian Cosmos Mode
  const liveEquitySnapshot = useMemo(() => {
    const priceMap = new Map(tickers.map((tk) => [tk.symbol, tk.price]));
    let floatingPnl = 0;
    let lockedMargin = 0;
    for (const pos of displayedPositions) {
      if (pos.isRealExchange && typeof pos.unrealizedProfitUsd === 'number') {
        floatingPnl += pos.unrealizedProfitUsd;
      } else {
        const lp =
          priceMap.get(pos.symbol) ??
          (pos.symbol === symbol && activeTicker.price > 0 ? activeTicker.price : pos.entryPrice);
        const rawPct =
          pos.side === 'LONG'
            ? (lp - pos.entryPrice) / pos.entryPrice
            : (pos.entryPrice - lp) / pos.entryPrice;
        floatingPnl += Math.max(-pos.marginUsd, rawPct * pos.notionalUsd);
      }
      lockedMargin += pos.marginUsd;
    }
    const isReal = executionTarget === 'BINANCE' && Boolean(binanceStatus?.configured);
    const exactMarginBal = binanceStatus?.futuresMarginBalance ?? 0;
    const exactWalletBal = binanceStatus?.futuresWalletBalance ?? 0;
    const exactRealFloating =
      isReal && displayedPositions.length > 0
        ? floatingPnl
        : isReal && typeof binanceStatus?.futuresUnrealizedProfit === 'number'
          ? binanceStatus.futuresUnrealizedProfit
          : floatingPnl;

    const totalEquity = isReal
      ? exactMarginBal > 0
        ? exactMarginBal + (binanceStatus?.spotUsdtFree ?? 0)
        : exactWalletBal > 0
          ? exactWalletBal + exactRealFloating + (binanceStatus?.spotUsdtFree ?? 0)
          : (binanceStatus?.futuresUsdtAvailable ?? 0) +
            (binanceStatus?.spotUsdtFree ?? 0) +
            lockedMargin +
            exactRealFloating
      : balanceUsd + lockedMargin + floatingPnl;

    return {
      totalEquity,
      floatingPnl: exactRealFloating,
      walletBalance: isReal ? exactWalletBal : balanceUsd + lockedMargin,
      availableToTrade: isReal
        ? binanceStatus?.futuresMaxWithdraw ?? binanceStatus?.futuresUsdtAvailable ?? 0
        : balanceUsd,
    };
  }, [
    tickers,
    displayedPositions,
    symbol,
    activeTicker.price,
    executionTarget,
    binanceStatus?.configured,
    binanceStatus?.futuresMarginBalance,
    binanceStatus?.futuresWalletBalance,
    binanceStatus?.futuresUnrealizedProfit,
    binanceStatus?.futuresUsdtAvailable,
    binanceStatus?.futuresMaxWithdraw,
    binanceStatus?.spotUsdtFree,
    balanceUsd,
  ]);

  return (
    <div className="relative min-h-screen flex flex-col text-slate-100">
      {/* Whole-Platform Video-Inspired Deep Space Constellation Field (always active behind BOTH main app and Obsidian Mode!) */}
      <AmbientSpaceField />

      <OfflineIndicator lang={lang} />

      {!obsidianTheaterOpen && !obsidianWidgetOpen && (
      <>
      {/* Strict 3-Zone Top Bar Contract (Sheer Floating Obsidian Glass) */}
      <header className="sticky top-0 z-30 h-14 px-3 lg:px-6 bg-[#02050E]/60 backdrop-blur-md border-b border-cyan-400/12 flex items-center justify-between gap-3 lg:gap-8">
        {/* Zone 1: Single-element brand wordmark */}
        <a
          href="#terminal"
          onClick={(e) => {
            e.preventDefault();
            setActiveView('terminal');
          }}
          className="text-sm sm:text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0"
        >
          {t.brand}
        </a>

        {/* Zone 2: 4 clean single-line navigation links (Desktop) */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
          {(
            [
              ['terminal', t.navTerminal],
              ['inception', t.navInception],
              ['research', t.navResearch],
              ['vault', t.navVault],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveView(key)}
              className={`py-4 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeView === key
                  ? 'border-cyan-400 text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Quick Biometric Vault + Widget + PWA Install + Primary Automation CTA */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {vaultPinRequired && (
            <button
              type="button"
              disabled={biometricBusy}
              onClick={() => {
                if (!vaultPinUnlocked && biometricEnrolled) {
                  void handleUnlockWithBiometric();
                } else {
                  openVaultShieldModal();
                }
              }}
              className={`flex items-center justify-center gap-1 min-h-[36px] px-2.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 ${
                vaultPinUnlocked
                  ? 'bg-emerald-500/12 hover:bg-emerald-500/20 border-emerald-400/35 text-emerald-300'
                  : biometricEnrolled
                    ? 'bg-cyan-500/15 hover:bg-cyan-500/25 border-cyan-400/45 text-cyan-200 shadow-[0_0_16px_-4px_rgba(34,211,238,0.55)]'
                    : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/40 text-amber-200'
              }`}
              title={
                vaultPinUnlocked
                  ? lang === 'ar'
                    ? 'إدارة درع البصمة وقفل التداول'
                    : 'Manage Fingerprint & Trading Shield'
                  : biometricEnrolled
                    ? lang === 'ar'
                      ? 'دخول فوري بالبصمة / FaceID'
                      : '1-Tap Fingerprint / FaceID Unlock'
                    : lang === 'ar'
                      ? 'فك قفل درع التداول وتفعيل البصمة'
                      : 'Unlock Trading Shield & Enable Fingerprint'
              }
            >
              {biometricEnrolled || (!vaultPinUnlocked && biometricSupported) ? (
                <Fingerprint className="w-3.5 h-3.5" />
              ) : vaultPinUnlocked ? (
                <LockOpen className="w-3.5 h-3.5" />
              ) : (
                <Lock className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">
                {biometricBusy
                  ? lang === 'ar'
                    ? 'جاري...'
                    : '...'
                  : vaultPinUnlocked
                    ? lang === 'ar'
                      ? biometricEnrolled
                        ? 'البصمة ✓'
                        : 'مفتوح'
                      : biometricEnrolled
                        ? 'Bio ✓'
                        : 'Open'
                    : biometricEnrolled
                      ? lang === 'ar'
                        ? 'بصمة'
                        : 'Touch ID'
                      : lang === 'ar'
                        ? 'الدرع'
                        : 'Shield'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setObsidianWidgetOpen(true)}
            className="flex items-center justify-center gap-1 min-h-[36px] px-2.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-400/25 text-cyan-200 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title={lang === 'ar' ? 'ويدجت أوبسيدن العائم للموبايل' : 'Obsidian Live Mobile Widget'}
          >
            <PictureInPicture2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">
              {lang === 'ar' ? 'ويدجت' : 'Widget'}
            </span>
          </button>

          <PWAInstallButton
            lang={lang}
            compact
            onOpenObsidianWidget={() => setObsidianWidgetOpen(true)}
          />

          <button
            type="button"
            onClick={toggleAutoEngine}
            className={`min-h-[36px] px-3 sm:px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              vaultConfig.autoEnabled
                ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                : 'bg-white text-slate-950 hover:bg-slate-200'
            }`}
          >
            {vaultConfig.autoEnabled ? t.ctaStopAuto : t.ctaStartAuto}
          </button>
        </div>
      </header>

      {/* Living Obsidian Particle Constellation & Morphing Dot-Matrix Live Telemetry Ribbon */}
      <ObsidianKineticStrip
        lang={lang}
        activeTicker={activeTicker}
        futures={futures}
        executionTarget={executionTarget}
        marketMode={marketMode}
        interval={interval}
        timeframes={TIMEFRAMES}
        pairSearch={pairSearch}
        totalEquityUsd={liveEquitySnapshot.totalEquity}
        floatingPnlUsd={liveEquitySnapshot.floatingPnl}
        conviction={analysis?.conviction ?? null}
        onPairSearchChange={setPairSearch}
        onPairSearchSubmit={handlePairSearch}
        onSelectExecutionTarget={handleSelectExecutionTarget}
        onSelectMarketMode={setMarketMode}
        onSelectInterval={setIntervalTf}
        onToggleLang={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
        onOpenObsidianMode={() => setObsidianTheaterOpen(true)}
      />

      {/* Inline Feedback / Alert Banner */}
      {(searchError || feedError || actionFeedback) && (
        <div className="px-3 lg:px-5 pt-2">
          <div className="obsidian-inset px-4 py-2 text-xs font-mono-num flex items-center justify-between">
            <span className={searchError || feedError ? 'text-amber-400' : 'text-emerald-400'}>
              {searchError || feedError || actionFeedback}
            </span>
            <button
              type="button"
              onClick={() => {
                setSearchError(null);
                setActionFeedback(null);
              }}
              className="text-slate-500 hover:text-slate-300 cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* MAIN WORKSPACE VIEWPORT (extra bottom clearance on mobile for thumb-zone bottom tab bar) */}
      <main className="flex-1 w-full p-2.5 sm:p-3 lg:p-5 pb-20 md:pb-5">
        {activeView === 'terminal' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
            {/* Column 1: Live Markets Watchlist Matrix (Collapsible single-row drawer on mobile so chart stays above the fold!) */}
            <aside className="xl:col-span-2 obsidian-surface overflow-hidden flex flex-col xl:max-h-[960px]">
              {/* Mobile/Tablet compact collapsible bar */}
              <div className="px-3 py-2.5 border-b border-white/[0.07] flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setMobileWatchlistOpen((v) => !v)}
                  className="flex items-center gap-2 min-w-0 text-start xl:pointer-events-none cursor-pointer"
                >
                  <span className="font-semibold text-slate-200 truncate">{t.watchlist}</span>
                  <span className="xl:hidden font-mono-num text-[11px] text-cyan-300">
                    ({activeTicker.baseAsset})
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-400 xl:hidden transition-transform ${
                      mobileWatchlistOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                <div className="flex items-center rounded-md bg-black/35 border border-white/10 p-0.5 text-[10px] font-mono-num shrink-0">
                  <button
                    type="button"
                    onClick={() => setWatchlistScope('TOP100')}
                    className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                      watchlistScope === 'TOP100'
                        ? 'bg-cyan-400/20 text-cyan-200 font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Top {top100Tickers.length || 100}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWatchlistScope('CORE')}
                    className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                      watchlistScope === 'CORE'
                        ? 'bg-cyan-400/20 text-cyan-200 font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    16
                  </button>
                </div>
              </div>
              <div
                className={`${
                  mobileWatchlistOpen ? 'block max-h-[320px]' : 'hidden'
                } xl:block xl:max-h-none flex-1 overflow-y-auto divide-y divide-white/[0.05]`}
              >
                {(watchlistScope === 'TOP100' && top100Tickers.length > 0 ? top100Tickers : tickers)
                  .length === 0
                  ? Array.from({ length: 12 }).map((_, i) => (
                      <div key={i} className="px-3.5 py-3 flex justify-between">
                        <div className="h-3.5 w-14 bg-white/10 rounded animate-pulse" />
                        <div className="h-3.5 w-16 bg-white/10 rounded animate-pulse" />
                      </div>
                    ))
                  : (watchlistScope === 'TOP100' && top100Tickers.length > 0
                      ? top100Tickers
                      : tickers
                    ).map((tk) => {
                      const isActive = tk.symbol === symbol;
                      const isUp = tk.change24h >= 0;
                      const hasOpen = displayedPositions.some((p) => p.symbol === tk.symbol);
                      return (
                        <button
                          key={tk.symbol}
                          type="button"
                          onClick={() => {
                            setSymbol(tk.symbol);
                            setMobileWatchlistOpen(false);
                          }}
                          className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-cyan-500/12 text-white'
                              : 'hover:bg-white/[0.04] text-slate-300'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 text-start">
                            {tk.logoUrl ? (
                              <img
                                src={tk.logoUrl}
                                alt={tk.baseAsset}
                                loading="lazy"
                                className="w-5 h-5 rounded-full shrink-0 bg-white/10 ring-1 ring-white/10"
                              />
                            ) : (
                              <span className="w-5 h-5 rounded-full shrink-0 bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-[9px] font-mono-num text-cyan-200">
                                {tk.baseAsset.slice(0, 2)}
                              </span>
                            )}
                            <div className="min-w-0">
                              <div className="font-mono-num font-semibold text-slate-100 flex items-center gap-1">
                                {tk.rank ? (
                                  <span className="text-[9px] text-slate-500">#{tk.rank}</span>
                                ) : null}
                                <span className="truncate">{tk.baseAsset}</span>
                                {hasOpen && <span className="text-[10px] text-emerald-400">●</span>}
                              </div>
                              <div className="text-[10px] font-mono-num text-slate-500 truncate">
                                {formatCompactUsd(tk.volume24h)}
                              </div>
                            </div>
                          </div>
                          <div className="text-end font-mono-num shrink-0">
                            <div className="text-slate-100">${formatPrice(tk.price)}</div>
                            <div
                              dir="ltr"
                              className={`text-[11px] ${
                                isUp ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {isUp ? '+' : ''}
                              {tk.change24h.toFixed(2)}%
                            </div>
                          </div>
                        </button>
                      );
                    })}
              </div>
            </aside>

            {/* Column 2: Focal Dynamic Pattern Chart + LIVE Visible Auto Trades Dock + Quant Blueprint */}
            <section className="xl:col-span-7 flex flex-col gap-3.5 min-w-0">
              {/* Primary Chart Viewport */}
              <div className="obsidian-surface overflow-hidden min-h-[450px]">
                <LiveChartCanvas
                  candles={candles}
                  analysis={analysis}
                  activePosition={activePositionOnChart}
                  lang={lang}
                  loading={candlesLoading}
                />
              </div>

              {/* LIVE Automated Positions, Total Balance & Real-Time Profit Stream (ALWAYS VISIBLE!) */}
              <LiveAutoTradesDock
                lang={lang}
                autoEnabled={vaultConfig.autoEnabled}
                executionTarget={executionTarget}
                harvestPace={harvestPace}
                positions={displayedPositions}
                closedTrades={displayedClosedTrades}
                performance={activePerformance}
                events={botEvents}
                tickers={tickers}
                activeSymbol={symbol}
                activePrice={activeTicker.price}
                virtualBalanceUsd={balanceUsd}
                realFuturesUsd={
                  binanceStatus?.futuresMaxWithdraw ?? binanceStatus?.futuresUsdtAvailable ?? 0
                }
                realWalletUsd={binanceStatus?.futuresWalletBalance ?? 0}
                realMarginBalanceUsd={binanceStatus?.futuresMarginBalance ?? 0}
                realSpotUsd={binanceStatus?.spotUsdtFree ?? 0}
                rateLimitedUntil={binanceStatus?.rateLimitedUntil ?? null}
                binanceConnected={Boolean(binanceStatus?.connected)}
                preflightResult={preflightResult}
                preflightLoading={preflightLoading}
                onRunPreflight={runBinancePreflight}
                onSelectSymbol={setSymbol}
                onClosePosition={closePosition}
                onToggleAuto={toggleAutoEngine}
                onSetHarvestPace={setHarvestPace}
                onOpenObsidianMode={() => setObsidianTheaterOpen(true)}
              />

              {/* Self-Learning Calibration, Dynamic Risk Sizing, Maker-First (-60% fee) & 24/7 Server Autopilot */}
              <LearningAndAutopilotPanel
                lang={lang}
                learningProfile={learningProfile}
                serverAutopilot={serverAutopilot}
                autopilotBusy={autopilotBusy}
                makerFirstEntry={makerFirstEntry}
                harvestPace={harvestPace}
                executionTarget={executionTarget}
                binanceConnected={Boolean(binanceStatus?.connected)}
                liveEpochStartMs={liveEpochStartMs}
                vaultPinRequired={vaultPinRequired}
                vaultPinUnlocked={vaultPinUnlocked}
                biometricEnrolled={biometricEnrolled}
                onOpenPinModal={openVaultShieldModal}
                onToggleServerAutopilot={handleToggleServerAutopilot}
                onToggleMakerFirst={handleToggleMakerFirst}
                onSetLiveEpoch={handleSetLiveEpoch}
                onClearPaperHistory={handleClearPaperHistory}
              />

              {/* Quantitative Conviction, Leverage Scaling & Instant Execution Deck */}
              {analysis && (
                <div className="obsidian-surface p-4 lg:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-3">
                    <div>
                      <h2 className="text-sm font-semibold text-white">{t.quantEngine}</h2>
                      <div className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-2 font-mono-num">
                        <span>{regimeLabel(analysis.regime)}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {t.hurstExponent}: {analysis.indicators.hurst}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {t.dominantCycle}: {analysis.indicators.dominantCycleBars} {t.bars}
                        </span>
                      </div>
                    </div>

                    <div className="text-end font-mono-num">
                      <div
                        className={`text-sm font-bold ${
                          analysis.direction.includes('LONG')
                            ? 'text-emerald-400'
                            : analysis.direction.includes('SHORT')
                              ? 'text-rose-400'
                              : 'text-amber-400'
                        }`}
                      >
                        {directionLabel(analysis.direction)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {t.conviction}: <strong className="text-cyan-300">{analysis.conviction}%</strong> ·{' '}
                        {t.kellySize}: {analysis.kellyFractionPct}%
                      </div>
                    </div>
                  </div>

                  {/* Calibrated Execution Geometry Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 font-mono-num text-xs">
                    <div className="obsidian-inset p-3">
                      <div className="text-[11px] text-slate-400">{t.recommendedLeverage}</div>
                      <div className="text-lg font-bold text-cyan-400 mt-1">
                        {marketMode === 'SPOT' ? '1x' : `${analysis.recommendedLeverage}x`}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {t.maxSafeLeverage}: {analysis.maxSafeLeverage}x
                      </div>
                    </div>

                    <div className="obsidian-inset p-3">
                      <div className="text-[11px] text-slate-400">{t.entryZone}</div>
                      <div className="text-sm font-semibold text-slate-100 mt-1.5">
                        ${formatPrice(analysis.entryPrice)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        VWAP ${formatPrice(analysis.indicators.vwap)}
                      </div>
                    </div>

                    <div className="obsidian-inset p-3">
                      <div className="text-[11px] text-slate-400">{t.stopLoss}</div>
                      <div className="text-sm font-semibold text-rose-400 mt-1.5">
                        ${formatPrice(analysis.stopLoss)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        ATR {analysis.indicators.atrPct.toFixed(2)}%
                      </div>
                    </div>

                    <div className="obsidian-inset p-3">
                      <div className="text-[11px] text-slate-400">{t.tp1} (1.62R)</div>
                      <div className="text-sm font-semibold text-emerald-400 mt-1.5">
                        ${formatPrice(analysis.takeProfit1)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {t.tp2}: ${formatPrice(analysis.takeProfit2)}
                      </div>
                    </div>

                    <div className="obsidian-inset p-3">
                      <div className="text-[11px] text-slate-400">{t.tp3} (3.8R)</div>
                      <div className="text-sm font-semibold text-emerald-300 mt-1.5">
                        ${formatPrice(analysis.takeProfit3)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        VPOC ${formatPrice(analysis.indicators.vpoc)}
                      </div>
                    </div>

                    <div className="obsidian-inset p-3">
                      <div className="text-[11px] text-slate-400">{t.liquidation}</div>
                      <div className="text-sm font-semibold text-amber-400 mt-1.5">
                        {marketMode === 'SPOT' || analysis.liquidationPrice === 0
                          ? 'NONE (1x)'
                          : `$${formatPrice(analysis.liquidationPrice)}`}
                      </div>
                      <div className="text-[10px] text-slate-500 flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3 text-emerald-400" />
                        <span>Isolated Shield</span>
                      </div>
                    </div>
                  </div>

                  {/* Institutional 3-Factor Pre-Trade Gate (1h/4h MTF + Breakout Volume + Net Fee Edge) */}
                  {preTradeGate && (
                    <div className="obsidian-inset p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-white">
                          <span>
                            {lang === 'ar'
                              ? `فلاتر التحقق قبل الدخول (${preTradeGate.side})`
                              : `Pre-Trade Verification Gate (${preTradeGate.side})`}
                          </span>
                          <span
                            className={`text-[11px] font-mono-num ${
                              preTradeGate.allPassed ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {preTradeGate.allPassed
                              ? lang === 'ar'
                                ? '✓ جميع الشروط مستوفاة'
                                : '✓ ALL 3 PASSED'
                              : lang === 'ar'
                                ? '⚠ انتظار اكتمال الفلاتر'
                                : '⚠ FILTER HOLD'}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => setStrictPreTradeGuard((v) => !v)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                            strictPreTradeGuard
                              ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                              : 'border-white/10 bg-black/50 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {strictPreTradeGuard
                            ? lang === 'ar'
                              ? 'حماية صارمة: مفعّلة'
                              : 'Strict Guard: ON'
                            : lang === 'ar'
                              ? 'حماية صارمة: متوقفة'
                              : 'Strict Guard: OFF'}
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
                        {/* Filter 1: MTF 1h & 4h */}
                        <div className="rounded-lg bg-slate-950/30 border border-white/[0.08] p-2.5">
                          <div className="flex items-center justify-between gap-1 font-mono-num">
                            <span className="text-slate-400">
                              {lang === 'ar' ? 'توافق 1h / 4h' : '1h / 4h MTF'}
                            </span>
                            {preTradeGate.mtfAligned ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                            )}
                          </div>
                          <div className="mt-1 font-mono-num text-xs text-slate-100">
                            1h:{' '}
                            <strong
                              className={
                                preTradeGate.mtf1h?.trend === 'BULLISH'
                                  ? 'text-emerald-400'
                                  : preTradeGate.mtf1h?.trend === 'BEARISH'
                                    ? 'text-rose-400'
                                    : 'text-slate-400'
                              }
                            >
                              {preTradeGate.mtf1h?.trend ?? '...'}
                            </strong>{' '}
                            · 4h:{' '}
                            <strong
                              className={
                                preTradeGate.mtf4h?.trend === 'BULLISH'
                                  ? 'text-emerald-400'
                                  : preTradeGate.mtf4h?.trend === 'BEARISH'
                                    ? 'text-rose-400'
                                    : 'text-slate-400'
                              }
                            >
                              {preTradeGate.mtf4h?.trend ?? '...'}
                            </strong>
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {lang === 'ar' ? preTradeGate.mtfReasonAr : preTradeGate.mtfReasonEn}
                          </div>
                        </div>

                        {/* Filter 2: Breakout Volume Surge */}
                        <div className="rounded-lg bg-slate-950/30 border border-white/[0.08] p-2.5">
                          <div className="flex items-center justify-between gap-1 font-mono-num">
                            <span className="text-slate-400">
                              {lang === 'ar' ? 'حجم الاختراق' : 'Breakout Vol'}
                            </span>
                            {preTradeGate.volumeConfirmed ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            )}
                          </div>
                          <div className="mt-1 font-mono-num text-xs text-slate-100">
                            <strong
                              className={
                                preTradeGate.volumeRatio >= 1.15 ? 'text-emerald-400' : 'text-amber-300'
                              }
                            >
                              {preTradeGate.volumeRatio}x
                            </strong>{' '}
                            · {lang === 'ar' ? 'شراء فوري' : 'Taker'}{' '}
                            <strong className="text-cyan-300">{preTradeGate.takerBuyPct}%</strong>
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {lang === 'ar' ? preTradeGate.volumeReasonAr : preTradeGate.volumeReasonEn}
                          </div>
                        </div>

                        {/* Filter 3: Net Profit After Exchange Fees */}
                        <div className="rounded-lg bg-slate-950/30 border border-white/[0.08] p-2.5">
                          <div className="flex items-center justify-between gap-1 font-mono-num">
                            <span className="text-slate-400">
                              {lang === 'ar' ? 'صافي بعد العمولات' : 'Net After Fees'}
                            </span>
                            {preTradeGate.feeViable ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                            )}
                          </div>
                          <div className="mt-1 font-mono-num text-xs text-slate-100">
                            <strong
                              className={
                                preTradeGate.netTpProfitUsd > 0 ? 'text-emerald-400' : 'text-rose-400'
                              }
                            >
                              {preTradeGate.netTpProfitUsd >= 0 ? '+' : ''}$
                              {preTradeGate.netTpProfitUsd.toFixed(2)}
                            </strong>{' '}
                            <span className="text-[10px] text-slate-400">
                              ({lang === 'ar' ? 'عمولة' : 'Fee'} ${preTradeGate.roundTripFeeUsd.toFixed(2)})
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {lang === 'ar' ? preTradeGate.feeReasonAr : preTradeGate.feeReasonEn}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Direct Instant Execution Controls ($10+ USDT Support) */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-1">
                    <div className="md:col-span-4 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>
                          {lang === 'ar'
                            ? marketMode === 'FUTURES'
                              ? 'الهامش ($2+)'
                              : 'الهامش ($5+)'
                            : marketMode === 'FUTURES'
                              ? 'Margin ($2+)'
                              : 'Margin ($5+)'}
                        </span>
                        <span className="font-mono-num text-[10px] text-cyan-400">
                          {executionTarget === 'BINANCE' && binanceStatus?.connected
                            ? lang === 'ar'
                              ? `حقيقي: $${(marketMode === 'FUTURES' ? binanceStatus.futuresUsdtAvailable : binanceStatus.spotUsdtFree).toFixed(2)}`
                              : `REAL: $${(marketMode === 'FUTURES' ? binanceStatus.futuresUsdtAvailable : binanceStatus.spotUsdtFree).toFixed(2)}`
                            : lang === 'ar'
                              ? `متاح: $${balanceUsd.toFixed(0)}`
                              : `Avail: $${balanceUsd.toFixed(0)}`}
                        </span>
                      </div>
                      <input
                        type="number"
                        min={marketMode === 'FUTURES' ? 2 : 5}
                        max={Math.max(100, Math.floor(balanceUsd))}
                        step={1}
                        value={orderMarginUsd}
                        onChange={(e) =>
                          setOrderMarginUsd(
                            Math.max(marketMode === 'FUTURES' ? 2 : 5, Number(e.target.value) || 5)
                          )
                        }
                        className="w-full bg-slate-950/35 rounded-lg border border-white/12 px-3 py-2 text-xs font-mono-num text-slate-100 focus:outline-none focus:border-cyan-400"
                      />
                      <div className="grid grid-cols-4 gap-1 font-mono-num">
                        {(executionTarget === 'BINANCE' && (binanceStatus?.futuresUsdtAvailable ?? 0) < 30
                          ? [3, 5, 8, 10]
                          : [10, 25, 50, 100]
                        ).map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setOrderMarginUsd(preset)}
                            className={`py-0.5 rounded text-[10px] border cursor-pointer ${
                              orderMarginUsd === preset
                                ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200'
                                : 'border-white/12 bg-slate-950/35 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            ${preset}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="md:col-span-3">
                      <div className="flex justify-between text-[11px] text-slate-400 mb-1 font-mono-num">
                        <span>{lang === 'ar' ? 'الرافعة' : 'Leverage'}</span>
                        <span className="text-cyan-400 font-semibold">
                          {marketMode === 'SPOT' ? '1x' : `${manualLeverage}x`}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={50}
                        disabled={marketMode === 'SPOT'}
                        value={marketMode === 'SPOT' ? 1 : manualLeverage}
                        onChange={(e) => setManualLeverage(Number(e.target.value))}
                        className="w-full accent-cyan-400 cursor-pointer disabled:opacity-40"
                      />
                    </div>

                    <div className="md:col-span-5 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const autoSniper = harvestPace === 'AUTO' && analysis.conviction >= 74;
                          const autoSwing = harvestPace === 'AUTO' && !autoSniper && analysis.regime === 'TRENDING';
                          const tpPct =
                            harvestPace === 'SNIPER_15X' || autoSniper
                              ? 0.0165
                              : harvestPace === 'SCALP' || (harvestPace === 'AUTO' && !autoSwing)
                                ? 0.0062
                                : Math.max(0.02, (analysis.indicators.atrPct / 100) * 2.6);
                          const slPct =
                            harvestPace === 'SNIPER_15X' || autoSniper
                              ? 0.006
                              : harvestPace === 'SCALP' || (harvestPace === 'AUTO' && !autoSwing)
                                ? 0.0038
                                : Math.max(0.012, (analysis.indicators.atrPct / 100) * 1.5);
                          const slPrice = analysis.entryPrice * (1 - slPct);
                          const baseTp = analysis.entryPrice * (1 + tpPct);
                          const harmonicTp = resolveHarmonicDTarget({
                            side: 'LONG',
                            entryPrice: analysis.entryPrice,
                            stopLoss: slPrice,
                            fallbackTp: baseTp,
                            harmonic: analysis.patterns.harmonic,
                            interval,
                            mode: marketMode,
                            atrPct: analysis.indicators.atrPct,
                          });
                          openPosition({
                            side: 'LONG',
                            mode: marketMode,
                            leverage: marketMode === 'SPOT' ? 1 : manualLeverage,
                            marginUsd: orderMarginUsd,
                            entryPrice: analysis.entryPrice,
                            stopLoss: slPrice,
                            takeProfit: harmonicTp.takeProfit,
                            partialTpPrice:
                              harvestPace === 'SNIPER_15X' || autoSniper || manualLeverage >= 10
                                ? analysis.entryPrice * 1.008
                                : undefined,
                            conviction: analysis.conviction,
                            strategyName: harmonicTp.usedHarmonicD ? 'MANUAL_HARMONIC_D' : 'MANUAL_TERMINAL',
                          });
                        }}
                        className="flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <TrendingUp className="w-3.5 h-3.5" />
                        <span>{marketMode === 'SPOT' ? t.executeSpotBuy : t.executeLong}</span>
                      </button>

                      {marketMode === 'FUTURES' && (
                        <button
                          type="button"
                          onClick={() => {
                            const autoSniper = harvestPace === 'AUTO' && analysis.conviction >= 74;
                            const autoSwing = harvestPace === 'AUTO' && !autoSniper && analysis.regime === 'TRENDING';
                            const tpPct =
                              harvestPace === 'SNIPER_15X' || autoSniper
                                ? 0.0165
                                : harvestPace === 'SCALP' || (harvestPace === 'AUTO' && !autoSwing)
                                  ? 0.0062
                                  : Math.max(0.02, (analysis.indicators.atrPct / 100) * 2.6);
                            const slPct =
                              harvestPace === 'SNIPER_15X' || autoSniper
                                ? 0.006
                                : harvestPace === 'SCALP' || (harvestPace === 'AUTO' && !autoSwing)
                                  ? 0.0038
                                  : Math.max(0.012, (analysis.indicators.atrPct / 100) * 1.5);
                            const slPrice = analysis.entryPrice * (1 + slPct);
                            const baseTp = analysis.entryPrice * (1 - tpPct);
                            const harmonicTp = resolveHarmonicDTarget({
                              side: 'SHORT',
                              entryPrice: analysis.entryPrice,
                              stopLoss: slPrice,
                              fallbackTp: baseTp,
                              harmonic: analysis.patterns.harmonic,
                              interval,
                              mode: 'FUTURES',
                              atrPct: analysis.indicators.atrPct,
                            });
                            openPosition({
                              side: 'SHORT',
                              mode: 'FUTURES',
                              leverage: manualLeverage,
                              marginUsd: orderMarginUsd,
                              entryPrice: analysis.entryPrice,
                              stopLoss: slPrice,
                              takeProfit: harmonicTp.takeProfit,
                              partialTpPrice:
                                harvestPace === 'SNIPER_15X' || autoSniper || manualLeverage >= 10
                                  ? analysis.entryPrice * 0.992
                                  : undefined,
                              conviction: analysis.conviction,
                              strategyName: harmonicTp.usedHarmonicD ? 'MANUAL_HARMONIC_D' : 'MANUAL_TERMINAL',
                            });
                          }}
                          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <TrendingDown className="w-3.5 h-3.5" />
                          <span>{t.executeShort}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Live Coin Events (CoinMarketCal-style), Breaking Crypto News & US Fed/Macro Catalysts */}
              <CatalystIntelPanel
                lang={lang}
                intel={catalystIntel}
                loading={catalystLoading}
                activeSymbol={symbol}
                onRefresh={refreshCatalystIntel}
                onSelectSymbol={setSymbol}
              />
            </section>

            {/* Column 3: Obsidian Live Open Positions Dashboard + Order Book + 6-Axis Radar */}
            <aside className="xl:col-span-3 flex flex-col gap-3.5">
              <ParticleConstellationHUD
                lang={lang}
                ticker={activeTicker}
                tickers={tickers}
                analysis={analysis}
                positions={displayedPositions}
                closedTrades={displayedClosedTrades}
                balanceUsd={liveEquitySnapshot.availableToTrade}
                autoEnabled={vaultConfig.autoEnabled}
                executionTarget={executionTarget}
                onSelectSymbol={setSymbol}
                onClosePosition={closePosition}
                onToggleAuto={toggleAutoEngine}
              />

              <div className="obsidian-surface overflow-hidden h-[360px]">
                <OrderBookAndTape
                  orderBook={orderBook}
                  trades={trades}
                  lang={lang}
                />
              </div>

              <div className="obsidian-surface p-4">
                {analysis ? (
                  <ConfluenceRadar
                    factors={analysis.factors}
                    conviction={analysis.conviction}
                    lang={lang}
                  />
                ) : (
                  <div className="h-56 flex items-center justify-center text-xs font-mono-num text-slate-500">
                    {lang === 'ar' ? 'جارٍ معايرة المحرك الكمي...' : 'Calibrating quant radar...'}
                  </div>
                )}
              </div>
            </aside>
          </div>
        )}

        {activeView === 'inception' && (
          <div className="max-w-[1440px] mx-auto">
            <InceptionBacktestView
              archive={archive}
              activeCandles={candles}
              symbol={symbol}
              lang={lang}
              loading={archiveLoading}
            />
          </div>
        )}

        {activeView === 'research' && (
          <div className="max-w-[1440px] mx-auto space-y-5">
            <CatalystIntelPanel
              lang={lang}
              intel={catalystIntel}
              loading={catalystLoading}
              activeSymbol={symbol}
              onRefresh={refreshCatalystIntel}
              onSelectSymbol={(sym) => {
                setSymbol(sym);
                setActiveView('terminal');
              }}
            />
            <DeepResearchView
              symbol={symbol}
              interval={interval}
              marketMode={marketMode}
              analysis={analysis}
              futures={futures}
              lang={lang}
            />
          </div>
        )}

        {activeView === 'vault' && (
          <div className="max-w-[1440px] mx-auto">
            <AutoVaultView
              lang={lang}
              balanceUsd={
                isRealModeActive
                  ? binanceStatus?.futuresMaxWithdraw ?? binanceStatus?.futuresUsdtAvailable ?? 0
                  : balanceUsd
              }
              totalEquityOverride={isRealModeActive ? liveEquitySnapshot.totalEquity : undefined}
              walletBalanceOverride={
                isRealModeActive ? binanceStatus?.futuresWalletBalance : undefined
              }
              positions={displayedPositions}
              closedTrades={displayedClosedTrades}
              performance={activePerformance}
              config={vaultConfig}
              tickers={tickers}
              binanceStatus={binanceStatus}
              binanceLoading={binanceLoading}
              preflightResult={preflightResult}
              preflightLoading={preflightLoading}
              executionTarget={executionTarget}
              todayPnlUsd={
                isRealModeActive
                  ? activePerformance.todayRealizedPnlUsd
                  : circuitMetrics.todayPnlUsd
              }
              todayPnlPct={circuitMetrics.todayPnlPct}
              consecutiveLosses={circuitMetrics.consecutiveLosses}
              breakerTrippedReason={circuitMetrics.trippedReason}
              onUnlockBreaker={() => {
                setBreakerBypassedAt(Date.now());
                setActionFeedback(
                  lang === 'ar'
                    ? 'تم إعادة فتح قاطع الأمان اليومي — يمكنك تفعيل الأتمتة الآن.'
                    : 'Daily Circuit Breaker unlocked — you may resume automation.'
                );
              }}
              onRunPreflight={runBinancePreflight}
              onSetExecutionTarget={handleSelectExecutionTarget}
              onRefreshBinance={() => {
                refreshBinanceStatus(true);
                refreshBinancePositions();
                refreshBinancePerformance(true);
              }}
              liveEpochStartMs={liveEpochStartMs}
              onSetLiveEpoch={handleSetLiveEpoch}
              onClearPaperHistory={handleClearPaperHistory}
              onUpdateConfig={(patch) => setVaultConfig((prev) => ({ ...prev, ...patch }))}
              onClosePosition={closePosition}
              onResetVault={(newCapitalUsd) => {
                setBalanceUsd(newCapitalUsd);
                setOrderMarginUsd(
                  Math.min(Math.max(10, Math.round(newCapitalUsd * 0.25)), newCapitalUsd)
                );
                setPositions([]);
                setClosedTrades([]);
                setBreakerBypassedAt(Date.now());
                setVaultConfig(DEFAULT_CONFIG);
              }}
            />
          </div>
        )}
      </main>

      {/* Native-Feel Fixed Mobile Bottom Tab Bar (Thumb-Zone Ergonomics) */}
      <nav
        aria-label={lang === 'ar' ? 'التنقل السريع' : 'Mobile navigation'}
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#040814]/92 backdrop-blur-xl border-t border-cyan-400/18 px-2 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))]"
      >
        <div className="grid grid-cols-4 gap-1">
          {(
            [
              ['terminal', lang === 'ar' ? 'المرصد' : 'Terminal', Activity],
              ['inception', lang === 'ar' ? 'الدورات' : 'History', History],
              ['research', lang === 'ar' ? 'الأبحاث' : 'Intel', Sparkles],
              ['vault', lang === 'ar' ? 'الخزنة' : 'Vault', Bot],
            ] as const
          ).map(([key, shortLabel, Icon]) => {
            const active = activeView === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActiveView(key)}
                className={`min-h-[44px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-cyan-500/15 text-cyan-200 font-semibold'
                    : 'text-slate-400 active:bg-white/5'
                }`}
              >
                <Icon className={`w-4 h-4 ${active ? 'text-cyan-300' : 'text-slate-400'}`} />
                <span className="truncate">{shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>
      </>
      )}

      {/* Dedicated Fullscreen Obsidian Cosmos Mode (Full-Power AmbientSpaceField + Dynamic Particle Balance + Floating Edge-Masked Chart & Open Trades) */}
      {obsidianTheaterOpen && (
        <ObsidianTheaterMode
          lang={lang}
          executionTarget={executionTarget}
          marketMode={marketMode}
          binanceConnected={Boolean(binanceStatus?.connected)}
          autoEnabled={vaultConfig.autoEnabled}
          totalEquityUsd={liveEquitySnapshot.totalEquity}
          availableUsd={liveEquitySnapshot.availableToTrade}
          positions={displayedPositions}
          tickers={top100Tickers.length > 0 ? top100Tickers : tickers}
          activeSymbol={symbol}
          activePrice={activeTicker.price}
          onSelectSymbol={setSymbol}
          onClosePosition={closePosition}
          onToggleAuto={toggleAutoEngine}
          onOpenMobileWidget={() => {
            setObsidianTheaterOpen(false);
            setObsidianWidgetOpen(true);
          }}
          onExit={() => setObsidianTheaterOpen(false)}
        />
      )}

      {/* Dedicated Obsidian Mobile Live Widget + Floating Picture-in-Picture (PiP) Home-Screen Mini-Window */}
      {obsidianWidgetOpen && (
        <ObsidianMobileWidget
          lang={lang}
          totalEquityUsd={liveEquitySnapshot.totalEquity}
          availableUsd={liveEquitySnapshot.availableToTrade}
          positions={displayedPositions}
          tickers={top100Tickers.length > 0 ? top100Tickers : tickers}
          isRealMode={isRealModeActive}
          autoEnabled={vaultConfig.autoEnabled}
          serverAutopilotEnabled={Boolean(serverAutopilot?.config.enabled)}
          onToggleAuto={toggleAutoEngine}
          onOpenFullObsidian={() => {
            setObsidianWidgetOpen(false);
            setObsidianTheaterOpen(true);
          }}
          onExitToTerminal={() => setObsidianWidgetOpen(false)}
          onClosePosition={closePosition}
        />
      )}

      {/* Obsidian Biometric Fingerprint / FaceID & Server Vault Shield Modal */}
      {pinModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#020307]/85 backdrop-blur-md">
          <div className="w-full max-w-sm rounded-3xl bg-[#060C1C]/95 border border-cyan-400/25 p-5 shadow-[0_24px_65px_-20px_rgba(34,211,238,0.35)] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {biometricEnrolled ? (
                  <Fingerprint className="w-5 h-5 text-cyan-300" />
                ) : (
                  <ShieldCheck className="w-5 h-5 text-cyan-300" />
                )}
                <h3 className="text-sm font-bold text-white">
                  {lang === 'ar'
                    ? biometricEnrolled
                      ? 'درع البصمة الحيوية (Biometric Vault)'
                      : 'درع حماية السيرفر (بصمة / PIN)'
                    : biometricEnrolled
                      ? 'Biometric Vault Shield'
                      : 'Server Vault Shield (Biometric / PIN)'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPinModalOpen(false);
                  setPinError(null);
                  setBiometricNotice(null);
                }}
                className="min-w-[36px] min-h-[36px] rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 flex items-center justify-center cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {vaultPinUnlocked ? (
              <div className="space-y-3.5">
                <div className="flex items-center gap-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-400/30 px-3.5 py-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                  <p className="text-xs text-emerald-200 font-medium">
                    {lang === 'ar'
                      ? 'درع التداول مفتوح حالياً ومُتحقّق منه على السيرفر.'
                      : 'Trading Shield is unlocked and server-verified.'}
                  </p>
                </div>

                {biometricEnrolled ? (
                  <div className="rounded-2xl bg-cyan-500/10 border border-cyan-400/25 p-3.5 space-y-2.5">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-cyan-500/20 border border-cyan-400/35 flex items-center justify-center shrink-0">
                        <Fingerprint className="w-5 h-5 text-cyan-300" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white">
                          {lang === 'ar' ? 'الدخول بالبصمة مفعّل ✓' : 'Fingerprint / FaceID Active ✓'}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {lang === 'ar'
                            ? 'مشفّر محلياً بمفتاح جهاز غير قابل للاستخراج'
                            : 'Encrypted locally with a non-extractable device key'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRemoveBiometric()}
                      className="w-full min-h-[38px] rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-400/25 text-rose-200 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        {lang === 'ar' ? 'إلغاء ربط البصمة من هذا الجهاز' : 'Unlink Fingerprint from this Device'}
                      </span>
                    </button>
                  </div>
                ) : biometricSupported ? (
                  <button
                    type="button"
                    disabled={biometricBusy}
                    onClick={() => void handleEnrollBiometricNow()}
                    className="w-full min-h-[52px] rounded-2xl bg-gradient-to-r from-cyan-400 to-emerald-400 hover:from-cyan-300 hover:to-emerald-300 disabled:opacity-50 text-slate-950 text-xs font-bold flex items-center justify-center gap-2 shadow-[0_10px_30px_-10px_rgba(34,211,238,0.65)] transition-all cursor-pointer"
                  >
                    <Fingerprint className="w-5 h-5" />
                    <span>
                      {biometricBusy
                        ? lang === 'ar'
                          ? 'ضع إصبعك على مستشعر البصمة...'
                          : 'Touch fingerprint sensor...'
                        : lang === 'ar'
                          ? 'تفعيل الدخول بالبصمة / FaceID الآن'
                          : 'Enable Fingerprint / FaceID Now'}
                    </span>
                  </button>
                ) : (
                  <p className="text-[11px] text-slate-400 leading-relaxed bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2.5">
                    {lang === 'ar'
                      ? 'الدخول بالبصمة / FaceID يعمل مباشرة عند فتح التطبيق من رابط Render المستقل أو من التطبيق المثبّت (PWA) على موبايل أو لابتوب يدعم البصمة.'
                      : 'Fingerprint / FaceID works directly when opened via your standalone Render URL or installed PWA on a biometric-capable device.'}
                  </p>
                )}

                {biometricNotice && (
                  <p className="text-xs text-cyan-200 bg-cyan-500/10 border border-cyan-400/25 rounded-xl px-3 py-2">
                    {biometricNotice}
                  </p>
                )}
                {pinError && (
                  <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-400/25 rounded-xl px-3 py-2">
                    {pinError}
                  </p>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleLockVaultNow}
                    className="flex-1 min-h-[40px] rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'قفل الدرع الآن' : 'Lock Shield Now'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPinModalOpen(false);
                      setPinError(null);
                      setBiometricNotice(null);
                    }}
                    className="flex-1 min-h-[40px] rounded-xl bg-cyan-400/15 hover:bg-cyan-400/25 border border-cyan-400/30 text-cyan-200 text-xs font-semibold cursor-pointer"
                  >
                    {lang === 'ar' ? 'تم' : 'Done'}
                  </button>
                </div>
              </div>
            ) : biometricEnrolled && !showManualPinInput ? (
              <div className="space-y-3.5">
                <p className="text-xs text-slate-400 leading-relaxed">
                  {lang === 'ar'
                    ? 'افتح درع التداول بلمسة بصمتك أو بصمة الوجه — بدون كتابة الرمز السري.'
                    : 'Unlock your Trading Shield with Fingerprint or FaceID — no password typing needed.'}
                </p>

                <button
                  type="button"
                  disabled={biometricBusy}
                  onClick={() => void handleUnlockWithBiometric()}
                  className="group w-full min-h-[124px] rounded-2xl bg-gradient-to-b from-cyan-500/18 via-cyan-500/8 to-emerald-500/10 border border-cyan-400/45 hover:border-cyan-300 disabled:opacity-60 flex flex-col items-center justify-center gap-2.5 p-4 shadow-[0_0_34px_-10px_rgba(34,211,238,0.5)] transition-all cursor-pointer"
                >
                  <span className="w-14 h-14 rounded-2xl bg-cyan-400/15 border border-cyan-300/40 flex items-center justify-center group-hover:scale-105 transition-transform">
                    <Fingerprint
                      className={`w-8 h-8 text-cyan-300 ${biometricBusy ? 'animate-pulse' : ''}`}
                    />
                  </span>
                  <span className="text-sm font-bold text-white">
                    {biometricBusy
                      ? lang === 'ar'
                        ? 'ضع إصبعك على المستشعر الآن...'
                        : 'Verify your Fingerprint / FaceID...'
                      : lang === 'ar'
                        ? 'اضغط للدخول بالبصمة / FaceID'
                        : 'Tap to Unlock with Fingerprint'}
                  </span>
                  <span className="text-[11px] text-cyan-200/75">
                    {lang === 'ar'
                      ? 'تحقق عتادي آمن · يتطابق مع السيرفر لحظياً'
                      : 'Hardware-verified · Instant server handshake'}
                  </span>
                </button>

                {pinError && (
                  <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-400/25 rounded-xl px-3 py-2">
                    {pinError}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowManualPinInput(true);
                      setPinError(null);
                    }}
                    className="text-xs text-slate-300 hover:text-cyan-300 underline underline-offset-4 cursor-pointer"
                  >
                    {lang === 'ar' ? 'أو إدخال الرمز السري يدوياً' : 'Or enter PIN manually'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRemoveBiometric()}
                    className="text-[11px] text-rose-300/80 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{lang === 'ar' ? 'إزالة البصمة' : 'Unlink'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-400 leading-relaxed">
                  {lang === 'ar'
                    ? biometricSupported && !biometricEnrolled
                      ? 'أدخل رمز APP_ACCESS_PIN مرة واحدة فقط لفتح الدرع وربط بصمة جهازك — بعدها ستدخل بالبصمة مباشرة.'
                      : 'أدخل رمز الحماية المضبوط في متغير APP_ACCESS_PIN على Render للسماح بتنفيذ أو إغلاق الصفقات وتعديل البوت السحابي.'
                    : biometricSupported && !biometricEnrolled
                      ? 'Enter APP_ACCESS_PIN once to unlock and link your device Fingerprint / FaceID for instant future access.'
                      : 'Enter the APP_ACCESS_PIN configured on your Render backend to authorize live trades and autopilot changes.'}
                </p>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleVerifyVaultPin();
                  }}
                  className="space-y-3"
                >
                  <input
                    type="password"
                    autoComplete="current-password"
                    autoFocus
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder={lang === 'ar' ? 'أدخل رمز الحماية...' : 'Enter Vault PIN...'}
                    className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#02050E] border border-cyan-400/25 focus:border-cyan-300 focus:outline-none text-sm font-mono-num text-white placeholder:text-slate-500"
                  />

                  {biometricSupported && !biometricEnrolled && (
                    <label className="flex items-center gap-2.5 rounded-2xl bg-cyan-500/10 border border-cyan-400/25 px-3 py-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={enrollBiometricAfterPin}
                        onChange={(e) => setEnrollBiometricAfterPin(e.target.checked)}
                        className="w-4 h-4 accent-cyan-400 rounded cursor-pointer"
                      />
                      <Fingerprint className="w-4 h-4 text-cyan-300 shrink-0" />
                      <span className="text-xs text-cyan-100 font-medium">
                        {lang === 'ar'
                          ? 'تفعيل الدخول بالبصمة / FaceID تلقائياً بعد الفتح'
                          : 'Enable Fingerprint / FaceID automatically after unlock'}
                      </span>
                    </label>
                  )}

                  {biometricNotice && (
                    <p className="text-xs text-cyan-200 bg-cyan-500/10 border border-cyan-400/25 rounded-xl px-3 py-2">
                      {biometricNotice}
                    </p>
                  )}

                  {pinError && (
                    <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-400/25 rounded-xl px-3 py-2">
                      {pinError}
                    </p>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={pinVerifying || biometricBusy || !pinInput.trim()}
                      className="flex-1 min-h-[44px] rounded-2xl bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      {biometricSupported && enrollBiometricAfterPin && !biometricEnrolled && (
                        <Fingerprint className="w-4 h-4" />
                      )}
                      <span>
                        {pinVerifying
                          ? lang === 'ar'
                            ? 'جاري التحقق...'
                            : 'Verifying...'
                          : biometricBusy
                            ? lang === 'ar'
                              ? 'ضع إصبعك على البصمة...'
                              : 'Touch Fingerprint...'
                            : biometricSupported && enrollBiometricAfterPin && !biometricEnrolled
                              ? lang === 'ar'
                                ? 'فتح الدرع وتفعيل البصمة'
                                : 'Unlock & Enable Fingerprint'
                              : lang === 'ar'
                                ? 'فتح درع التداول'
                                : 'Unlock Trading Shield'}
                      </span>
                    </button>
                  </div>

                  {biometricEnrolled && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowManualPinInput(false);
                        setPinError(null);
                      }}
                      className="w-full min-h-[38px] rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-cyan-200 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Fingerprint className="w-4 h-4" />
                      <span>
                        {lang === 'ar' ? 'العودة للدخول بالبصمة' : 'Back to Fingerprint Unlock'}
                      </span>
                    </button>
                  )}
                </form>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
