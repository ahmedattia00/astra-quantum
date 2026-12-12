import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  Crosshair,
  Loader2,
  Play,
  ShieldCheck,
  Sparkles,
  Square,
  Wallet,
  Zap,
} from 'lucide-react';
import type {
  BinancePreflightResult,
  HarvestPace,
  Lang,
  TickerItem,
  TradePerformanceStats,
  VaultClosedTrade,
  VaultPosition,
} from '../types/market';
import { formatPrice } from '../lib/i18n';

export interface LiveBotEvent {
  id: string;
  time: number;
  kind: 'OPEN' | 'PROFIT' | 'LOSS' | 'TRAILING' | 'SCAN';
  textAr: string;
  textEn: string;
}

interface LiveAutoTradesDockProps {
  lang: Lang;
  autoEnabled: boolean;
  executionTarget: 'PAPER' | 'BINANCE';
  harvestPace: HarvestPace;
  positions: VaultPosition[];
  closedTrades: VaultClosedTrade[];
  performance: TradePerformanceStats;
  events: LiveBotEvent[];
  tickers: TickerItem[];
  activeSymbol: string;
  activePrice: number;
  virtualBalanceUsd: number;
  realFuturesUsd: number;
  realWalletUsd?: number;
  realMarginBalanceUsd?: number;
  realSpotUsd: number;
  rateLimitedUntil?: number | null;
  binanceConnected: boolean;
  preflightResult: BinancePreflightResult | null;
  preflightLoading: boolean;
  onRunPreflight: () => void;
  onSelectSymbol: (sym: string) => void;
  onClosePosition: (id: string, reason?: string) => void;
  onToggleAuto: () => void;
  onSetHarvestPace: (pace: HarvestPace) => void;
  onOpenObsidianMode: () => void;
}

export function LiveAutoTradesDock({
  lang,
  autoEnabled,
  executionTarget,
  harvestPace,
  positions,
  closedTrades,
  performance,
  events,
  tickers,
  activeSymbol,
  activePrice,
  virtualBalanceUsd,
  realFuturesUsd,
  realWalletUsd = 0,
  realMarginBalanceUsd = 0,
  realSpotUsd,
  rateLimitedUntil = null,
  binanceConnected,
  preflightResult,
  preflightLoading,
  onRunPreflight,
  onSelectSymbol,
  onClosePosition,
  onToggleAuto,
  onSetHarvestPace,
  onOpenObsidianMode,
}: LiveAutoTradesDockProps) {
  const priceMap = new Map(tickers.map((tk) => [tk.symbol, tk.price]));

  const liveRows = positions.map((pos) => {
    const hasRealMark = pos.isRealExchange && typeof pos.markPrice === 'number' && pos.markPrice > 0;
    const livePrice = hasRealMark
      ? (pos.markPrice as number)
      : priceMap.get(pos.symbol) ??
        (pos.symbol === activeSymbol && activePrice > 0 ? activePrice : pos.entryPrice);

    const pnl =
      pos.isRealExchange && typeof pos.unrealizedProfitUsd === 'number'
        ? pos.unrealizedProfitUsd
        : Math.max(
            -pos.marginUsd,
            ((pos.side === 'LONG' ? livePrice - pos.entryPrice : pos.entryPrice - livePrice) /
              pos.entryPrice) *
              pos.notionalUsd
          );
    const roe = pos.marginUsd > 0 ? (pnl / pos.marginUsd) * 100 : 0;

    // Progress percentage from SL (0%) through Entry (35%) to TP (100%)
    const span = Math.abs(pos.takeProfit - pos.stopLoss) || 1;
    const progress =
      pos.side === 'LONG'
        ? ((livePrice - pos.stopLoss) / span) * 100
        : ((pos.stopLoss - livePrice) / span) * 100;
    const clampedProgress = Math.min(100, Math.max(0, progress));

    return { pos, livePrice, pnl, roe, progress: clampedProgress };
  });

  const lockedMargin = positions.reduce((s, p) => s + p.marginUsd, 0);
  const totalUnrealized = liveRows.reduce((s, r) => s + r.pnl, 0);
  const totalRealized = performance.totalRealizedPnlUsd;
  const winRate = performance.winRatePct;
  const winsCount = performance.wins;
  const totalClosedCount = performance.totalTrades;

  const isRealMode = executionTarget === 'BINANCE' && binanceConnected;
  const totalAccountBalance = isRealMode
    ? realMarginBalanceUsd > 0
      ? realMarginBalanceUsd + realSpotUsd
      : realWalletUsd > 0
        ? realWalletUsd + totalUnrealized + realSpotUsd
        : realFuturesUsd + realSpotUsd + lockedMargin + totalUnrealized
    : virtualBalanceUsd + lockedMargin + totalUnrealized;
  const walletBalanceDisplay = isRealMode
    ? realWalletUsd > 0
      ? realWalletUsd
      : Math.max(0, totalAccountBalance - totalUnrealized)
    : virtualBalanceUsd + lockedMargin;
  const availableFreeUsd = isRealMode ? realFuturesUsd : virtualBalanceUsd;
  const cooldownMin =
    rateLimitedUntil && rateLimitedUntil > Date.now()
      ? Math.max(1, Math.ceil((rateLimitedUntil - Date.now()) / 60_000))
      : 0;

  return (
    <div className="obsidian-surface overflow-hidden">
      {/* Header Control Bar */}
      <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Zap className={`w-4 h-4 ${autoEnabled ? 'text-emerald-400' : 'text-slate-500'}`} />
            <h3 className="text-sm font-semibold text-white">
              {lang === 'ar' ? 'الصفقات الحية والرصيد الإجمالي المباشر' : 'Live Account Balance & Automated Trades'}
            </h3>
          </div>

          <span
            className={`text-[11px] font-mono-num font-semibold ${
              isRealMode ? 'text-emerald-400' : 'text-cyan-300'
            }`}
          >
            {isRealMode
              ? lang === 'ar'
                ? '● حقيقي (Binance Mainnet)'
                : '● REAL Binance Mainnet'
              : lang === 'ar'
                ? '● افتراضي حي'
                : '● Virtual Live'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenObsidianMode}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-indigo-400/45 bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-100 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
            <span>{lang === 'ar' ? 'عرض أوبسيدن' : 'Obsidian View'}</span>
          </button>

          {isRealMode && (
            <button
              type="button"
              onClick={onRunPreflight}
              disabled={preflightLoading}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-cyan-500/45 bg-cyan-500/12 hover:bg-cyan-500/20 text-cyan-200 transition-colors cursor-pointer whitespace-nowrap"
            >
              {preflightLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-cyan-300" />
              )}
              <span>{lang === 'ar' ? 'اختبار الجاهزية ($0)' : 'Pre-Flight Test ($0)'}</span>
            </button>
          )}

          {/* Harvest Strategy Pace Switch: Auto-Adaptive / A+ Sniper 10x–15x / Scalp / Swing */}
          <div className="flex items-center bg-slate-950/35 p-0.5 rounded-lg border border-white/[0.1] text-[11px] overflow-x-auto max-w-full">
            <button
              type="button"
              onClick={() => onSetHarvestPace('AUTO')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                harvestPace === 'AUTO'
                  ? 'bg-emerald-500/20 text-emerald-200 font-semibold border border-emerald-400/35'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title={
                lang === 'ar'
                  ? 'ذكي تلقائي: يختار لكل عملة تلقائياً بين قناص 15x أو تأرجح كمي أو قنص سريع حسب التحليل واليقين'
                  : 'Auto-Adaptive: dynamically picks Sniper 15x, Quant Swing, or Quick Scalp per coin'
              }
            >
              <Cpu className="w-3 h-3 text-emerald-300" />
              <span>{lang === 'ar' ? 'ذكي تلقائي' : 'Auto'}</span>
            </button>
            <button
              type="button"
              onClick={() => onSetHarvestPace('SNIPER_15X')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                harvestPace === 'SNIPER_15X'
                  ? 'bg-amber-500/20 text-amber-200 font-semibold border border-amber-400/35'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title={
                lang === 'ar'
                  ? 'قناص A+ برافعة 10x–15x: توافق ثلاثي 5m+15m+1h + دفتر أوامر حقيقي + جني 50% سريع'
                  : 'A+ Sniper 10x–15x: 5m+15m+1h alignment + real orderbook + 50% quick partial TP'
              }
            >
              <Crosshair className="w-3 h-3 text-amber-300" />
              <span>{lang === 'ar' ? 'قناص 15x' : 'Sniper 15x'}</span>
            </button>
            <button
              type="button"
              onClick={() => onSetHarvestPace('SCALP')}
              className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                harvestPace === 'SCALP'
                  ? 'bg-cyan-500/20 text-cyan-300 font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {lang === 'ar' ? 'قنص سريع' : 'Scalp'}
            </button>
            <button
              type="button"
              onClick={() => onSetHarvestPace('SWING')}
              className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                harvestPace === 'SWING'
                  ? 'bg-cyan-500/20 text-cyan-300 font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {lang === 'ar' ? 'تأرجح كمي' : 'Swing'}
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleAuto}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              autoEnabled
                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/40 hover:bg-rose-500/25'
                : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
            }`}
          >
            {autoEnabled ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            <span>
              {autoEnabled
                ? lang === 'ar'
                  ? 'إيقاف البوت'
                  : 'Stop Bot'
                : lang === 'ar'
                  ? 'تشغيل فوري'
                  : 'Launch Auto'}
            </span>
          </button>
        </div>
      </div>

      {/* Prominent Total Balance & Live PnL Strip Directly Under The Chart (with living obsidian energy sweep) */}
      <div className="relative px-4 py-2.5 bg-slate-950/25 border-b border-white/[0.08] grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono-num overflow-hidden">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[1px] obsidian-live-beam" />
        <div>
          <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
            <Wallet className="w-3 h-3 text-cyan-400" />
            <span>
              {isRealMode
                ? lang === 'ar'
                  ? 'رصيد الاقتراض (الإجمالي الفعلي)'
                  : 'Total Margin Balance'
                : lang === 'ar'
                  ? 'إجمالي الرصيد الافتراضي'
                  : 'Total Virtual Equity'}
            </span>
          </div>
          <div className="flex items-baseline gap-2 mt-0.5" dir="ltr">
            <span className="text-base font-bold text-white">
              ${totalAccountBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
            {isRealMode && walletBalanceDisplay > 0 && (
              <span className="text-[10px] text-slate-400">
                ({lang === 'ar' ? 'المحفظة' : 'Wallet'} ${walletBalanceDisplay.toFixed(2)})
              </span>
            )}
          </div>
        </div>

        <div>
          <div className="text-[10px] text-slate-400">
            {isRealMode
              ? lang === 'ar'
                ? 'متاح للتداول / التحويل'
                : 'Available for New Trades'
              : lang === 'ar'
                ? 'المتاح للتداول / المحجوز'
                : 'Available / In Margin'}
          </div>
          <div className="text-sm font-semibold text-cyan-300 mt-0.5" dir="ltr">
            ${availableFreeUsd.toFixed(2)}{' '}
            <span className="text-[11px] text-slate-400 font-normal">
              {isRealMode ? `· Spot $${realSpotUsd.toFixed(2)}` : `/ $${lockedMargin.toFixed(2)}`}
            </span>
          </div>
        </div>

        <div>
          <div className="text-[10px] text-slate-400">
            {lang === 'ar' ? 'الربح العائم الآن' : 'Live Floating PnL'}
          </div>
          <div
            dir="ltr"
            className={`text-sm font-bold mt-0.5 ${
              totalUnrealized >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {totalUnrealized >= 0 ? '+' : '-'}${Math.abs(totalUnrealized).toFixed(2)}
            <span className="text-[10px] text-slate-500 font-normal ms-1.5">
              ({positions.length} {lang === 'ar' ? 'مفتوحة' : 'open'})
            </span>
          </div>
        </div>

        <div>
          <div className="text-[10px] text-slate-400">
            {lang === 'ar' ? 'الأرباح المحققة (اليوم / الإجمالي)' : 'Realized PnL (Today / Total)'}
          </div>
          <div
            dir="ltr"
            className={`text-sm font-semibold mt-0.5 ${
              totalRealized >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {totalRealized >= 0 ? '+' : '-'}${Math.abs(totalRealized).toFixed(2)}
            <span
              className={`text-[10px] ms-1.5 font-normal ${
                performance.todayRealizedPnlUsd >= 0 ? 'text-emerald-300/90' : 'text-rose-300/90'
              }`}
            >
              ({lang === 'ar' ? 'اليوم' : 'Today'}{' '}
              {performance.todayRealizedPnlUsd >= 0 ? '+' : '-'}$
              {Math.abs(performance.todayRealizedPnlUsd).toFixed(2)})
            </span>
          </div>
        </div>
      </div>

      {/* Quantitative Performance Strip: Win Rate %, Average Win $, Average Loss $ */}
      <div className="px-4 py-2 border-b border-white/[0.07] bg-slate-950/35 grid grid-cols-3 gap-3 font-mono-num text-xs">
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.025] border border-white/[0.05]">
          <span className="text-[10px] text-slate-400">
            {lang === 'ar' ? 'نسبة الكسب' : 'Win Rate'}
          </span>
          <span dir="ltr" className="font-semibold text-cyan-300">
            {winRate.toFixed(1)}%{' '}
            <span className="text-[10px] text-slate-500 font-normal">
              ({winsCount}/{totalClosedCount || closedTrades.length})
            </span>
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.025] border border-white/[0.05]">
          <span className="text-[10px] text-slate-400">
            {lang === 'ar' ? 'متوسط الربح' : 'Avg Win'}
          </span>
          <span dir="ltr" className="font-semibold text-emerald-400">
            +${performance.avgWinUsd.toFixed(2)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.025] border border-white/[0.05]">
          <span className="text-[10px] text-slate-400">
            {lang === 'ar' ? 'متوسط الخسارة' : 'Avg Loss'}
          </span>
          <span dir="ltr" className="font-semibold text-rose-400">
            -${performance.avgLossUsd.toFixed(2)}
          </span>
        </div>
      </div>

      {/* Binance Temporary Rate-Limit Protection Notice (only shown if cooling down) */}
      {isRealMode && cooldownMin > 0 && (
        <div className="px-4 py-2 border-b border-amber-400/20 bg-amber-500/10 text-[11px] text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>
            {lang === 'ar'
              ? `باينانس فرض تهدئة مؤقتة للـ IP (متبقي ~${cooldownMin} دقيقة) — تم تفعيل الوضع الاقتصادي الخفيف وسيتم تحديث الرصيد والصفقات تلقائياً فور انتهاء المهلة، وصفقاتك المفتوحة محمية بالفعل بـ TP/SL على سيرفر باينانس.`
              : `Binance IP rate-limit cooldown (~${cooldownMin}m left) — low-weight mode active; live sync resumes automatically and your open trades remain TP/SL protected on Binance.`}
          </span>
        </div>
      )}

      {/* Inline Zero-Cost Binance Pre-Flight Result Ribbon (when tested in Real Mode) */}
      {isRealMode && preflightResult && (
        <div
          className={`px-4 py-2 border-b border-white/[0.07] text-[11px] flex flex-wrap items-center justify-between gap-2 ${
            preflightResult.ready
              ? 'bg-emerald-500/10 text-emerald-200'
              : 'bg-amber-500/10 text-amber-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {preflightResult.ready ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            )}
            <span className="font-medium">
              {preflightResult.ready
                ? lang === 'ar'
                  ? `✓ حساب باينانس جاهز 100% لفتح الصفقات وأوامر TP/SL (${preflightResult.tradablePairs.length} عملة مناسبة لرصيد $${preflightResult.futuresAvailableUsd.toFixed(2)} — بدون خصم)`
                  : `✓ Binance Ready 100% for Live Orders + TP/SL Brackets (${preflightResult.tradablePairs.length} pairs fit $${preflightResult.futuresAvailableUsd.toFixed(2)} — $0 spent)`
                : (lang === 'ar' ? preflightResult.warningsAr[0] : preflightResult.warningsEn[0]) ||
                  preflightResult.writeAuthDetail}
            </span>
          </div>
          {preflightResult.tradablePairs.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap font-mono-num">
              {preflightResult.tradablePairs.slice(0, 6).map((p) => (
                <button
                  key={p.symbol}
                  type="button"
                  onClick={() => onSelectSymbol(p.symbol)}
                  className="px-1.5 py-0.5 rounded bg-slate-950/35 border border-emerald-400/35 text-[10px] text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                >
                  {p.symbol.replace('USDT', '')} (${p.minNotional})
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main Split: Active Live Trades (Left/Start) + Live Activity & Harvest Feed (Right/End) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-white/[0.06]">
        {/* Active Open Trades Grid */}
        <div className="lg:col-span-8 p-3.5">
          {liveRows.length === 0 ? (
            <div className="py-7 px-4 text-center">
              <div className="text-xs text-slate-300 font-medium">
                {autoEnabled
                  ? lang === 'ar'
                    ? 'الماسح الكمي يقرأ السيولة الحية عبر الأسواق لاقتناص أول فرصة متوافقة...'
                    : 'Quant scanner is monitoring live orderflow across markets for the next entry...'
                  : lang === 'ar'
                    ? 'اضغط "تشغيل فوري" ليبدأ المحرك المؤتمت بفتح وإدارة الصفقات وجني الأرباح مباشرة أمامك.'
                    : 'Click "Launch Auto" to watch the automated engine open, manage, and harvest trades live.'}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {liveRows.map(({ pos, livePrice, pnl, roe, progress }) => {
                const isProfit = pnl >= 0;
                const isLong = pos.side === 'LONG';
                return (
                  <div
                    key={pos.id}
                    className="obsidian-inset p-3.5 flex flex-col justify-between gap-2.5 hover:border-white/[0.14] transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectSymbol(pos.symbol)}
                        className="text-start group cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5 font-mono-num">
                          <span className="text-sm font-bold text-slate-100 group-hover:text-cyan-300 transition-colors">
                            {pos.symbol.replace('USDT', '')}/USDT
                          </span>
                          <span
                            className={`text-[11px] font-semibold flex items-center ${
                              isLong ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {isLong ? (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowDownRight className="w-3.5 h-3.5" />
                            )}
                            {pos.side} {pos.leverage}x
                          </span>
                        </div>
                        <div className="text-[10px] font-mono-num text-slate-500 mt-0.5">
                          {pos.mode} · ${pos.marginUsd.toFixed(2)} · {pos.conviction}%
                        </div>
                      </button>

                      <div dir="ltr" className="text-end font-mono-num">
                        <div
                          className={`text-base font-bold ${
                            isProfit ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {isProfit ? '+' : '-'}${Math.abs(pnl).toFixed(2)}
                        </div>
                        <div
                          className={`text-[11px] ${
                            isProfit ? 'text-emerald-300/90' : 'text-rose-300/90'
                          }`}
                        >
                          {isProfit ? '+' : ''}
                          {roe.toFixed(2)}% ROE
                        </div>
                      </div>
                    </div>

                    {/* Live Price Trajectory Progress Bar (SL -> Live -> TP) */}
                    <div className="space-y-1">
                      <div dir="ltr" className="flex justify-between text-[10px] font-mono-num text-slate-400">
                        <span className="text-rose-400/90">SL ${formatPrice(pos.stopLoss)}</span>
                        <span className="text-slate-200">
                          Mark ${formatPrice(livePrice)}
                        </span>
                        <span className="text-emerald-400/90">TP ${formatPrice(pos.takeProfit)}</span>
                      </div>
                      <div className="h-1.5 w-full bg-white/[0.06] rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all duration-300 rounded-full ${
                            isProfit ? 'bg-emerald-400' : 'bg-rose-400'
                          }`}
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                    </div>

                    {/* Footer actions */}
                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px] font-mono-num">
                      <div className="flex flex-wrap items-center gap-2">
                        <span dir="ltr" className="text-slate-400">
                          Entry: <strong className="text-slate-200">${formatPrice(pos.entryPrice)}</strong>
                        </span>
                        {pos.partialTpTaken && (
                          <span className="text-[10px] font-semibold text-amber-300">
                            {lang === 'ar' ? '✓ تم حجز 50% ربح' : '✓ 50% Banked'}
                          </span>
                        )}
                        {!pos.partialTpTaken && pos.partialTpPrice && (
                          <span dir="ltr" className="text-[10px] text-amber-300/80">
                            TP1(50%) ${formatPrice(pos.partialTpPrice)}
                          </span>
                        )}
                        {pos.isRealExchange && (
                          <span
                            className={`text-[10px] font-medium ${
                              pos.bracketProtected ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {pos.bracketProtected
                              ? lang === 'ar'
                                ? '✓ SL/TP مؤمّن على باينانس'
                                : '✓ SL/TP Live on Binance'
                              : lang === 'ar'
                                ? '⟳ جاري تأمين SL/TP...'
                                : '⟳ Arming SL/TP...'}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onClosePosition(pos.id, isProfit ? 'MANUAL_TP' : 'MANUAL_CLOSE')}
                        className={`px-2.5 py-1 rounded-md border transition-colors cursor-pointer ${
                          isProfit
                            ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-300 hover:bg-emerald-500/20'
                            : 'border-white/10 bg-white/[0.04] text-slate-300 hover:border-rose-500/40 hover:text-rose-300'
                        }`}
                      >
                        {isProfit
                          ? lang === 'ar'
                            ? 'جني الربح الآن'
                            : 'Take Profit'
                          : lang === 'ar'
                            ? 'إغلاق الصفقة'
                            : 'Close'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Live Automated Execution Event Stream */}
        <div className="lg:col-span-4 p-3.5 flex flex-col max-h-[265px]">
          <div className="flex items-center justify-between text-[11px] text-slate-400 pb-2 border-b border-white/[0.06]">
            <span className="font-medium text-slate-200">
              {lang === 'ar' ? 'سجل التنفيذ الآلي المباشر' : 'Live Bot Execution Feed'}
            </span>
            <span className="font-mono-num">{events.length}</span>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05] mt-1">
            {events.length === 0 ? (
              <div className="py-6 text-center text-[11px] text-slate-500">
                {lang === 'ar'
                  ? 'ستظهر هنا حركة فتح الصفقات وتأمين وجني الأرباح لحظة بلحظة.'
                  : 'Live auto-entries, trailing locks, and profit harvests appear here.'}
              </div>
            ) : (
              events.slice(0, 18).map((ev) => (
                <div key={ev.id} className="py-2 flex items-start justify-between gap-2 text-[11px]">
                  <div className="flex items-start gap-1.5 min-w-0">
                    {ev.kind === 'PROFIT' && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    )}
                    <span
                      className={
                        ev.kind === 'PROFIT'
                          ? 'text-emerald-300 font-medium'
                          : ev.kind === 'LOSS'
                            ? 'text-rose-300'
                            : ev.kind === 'OPEN'
                              ? 'text-cyan-300'
                              : ev.kind === 'TRAILING'
                                ? 'text-amber-300'
                                : 'text-slate-400'
                      }
                    >
                      {lang === 'ar' ? ev.textAr : ev.textEn}
                    </span>
                  </div>
                  <span className="font-mono-num text-[10px] text-slate-500 shrink-0">
                    {new Date(ev.time).toTimeString().slice(0, 8)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
