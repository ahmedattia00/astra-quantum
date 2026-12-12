import { useState } from 'react';
import { CheckCircle2, Loader2, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import type {
  BinanceBridgeStatus,
  BinancePreflightResult,
  Lang,
  TickerItem,
  TradePerformanceStats,
  VaultClosedTrade,
  VaultConfig,
  VaultPosition,
} from '../types/market';
import { formatPrice, tDict } from '../lib/i18n';

interface AutoVaultViewProps {
  lang: Lang;
  balanceUsd: number;
  totalEquityOverride?: number;
  walletBalanceOverride?: number;
  positions: VaultPosition[];
  closedTrades: VaultClosedTrade[];
  performance: TradePerformanceStats;
  config: VaultConfig;
  tickers: TickerItem[];
  binanceStatus: BinanceBridgeStatus | null;
  binanceLoading: boolean;
  preflightResult: BinancePreflightResult | null;
  preflightLoading: boolean;
  executionTarget: 'PAPER' | 'BINANCE';
  todayPnlUsd: number;
  todayPnlPct: number;
  consecutiveLosses: number;
  breakerTrippedReason: string | null;
  onUnlockBreaker: () => void;
  onRunPreflight: () => void;
  onSetExecutionTarget: (target: 'PAPER' | 'BINANCE') => void;
  onRefreshBinance: () => void;
  onUpdateConfig: (patch: Partial<VaultConfig>) => void;
  onClosePosition: (id: string, reason?: string) => void;
  onResetVault: (newCapitalUsd: number) => void;
  liveEpochStartMs?: number;
  onSetLiveEpoch?: (epochMs: number) => void;
  onClearPaperHistory?: () => void;
}

const CAPITAL_PRESETS = [10, 50, 100, 500, 1000, 25000];

export function AutoVaultView({
  lang,
  balanceUsd,
  totalEquityOverride,
  walletBalanceOverride,
  positions,
  closedTrades,
  performance,
  config,
  tickers,
  binanceStatus,
  binanceLoading,
  preflightResult,
  preflightLoading,
  executionTarget,
  todayPnlUsd,
  todayPnlPct,
  consecutiveLosses,
  breakerTrippedReason,
  onUnlockBreaker,
  onRunPreflight,
  onSetExecutionTarget,
  onRefreshBinance,
  onUpdateConfig,
  onClosePosition,
  onResetVault,
  liveEpochStartMs = 0,
  onSetLiveEpoch,
  onClearPaperHistory,
}: AutoVaultViewProps) {
  const t = tDict(lang);
  const [customCapital, setCustomCapital] = useState<number>(Math.max(10, Math.round(balanceUsd)));
  const priceMap = new Map(tickers.map((tk) => [tk.symbol, tk.price]));

  const calcUnrealized = (pos: VaultPosition) => {
    const livePrice =
      pos.isRealExchange && typeof pos.markPrice === 'number' && pos.markPrice > 0
        ? pos.markPrice
        : priceMap.get(pos.symbol) ?? pos.markPrice ?? pos.entryPrice;
    const pnl =
      pos.isRealExchange && typeof pos.unrealizedProfitUsd === 'number'
        ? pos.unrealizedProfitUsd
        : Math.max(
            -pos.marginUsd,
            ((pos.side === 'LONG'
              ? livePrice - pos.entryPrice
              : pos.entryPrice - livePrice) /
              Math.max(1e-9, pos.entryPrice)) *
              pos.notionalUsd
          );
    const roe = pos.marginUsd > 0 ? (pnl / pos.marginUsd) * 100 : 0;
    return { livePrice, pnl, roe };
  };

  const lockedMargin = positions.reduce((s, p) => s + p.marginUsd, 0);
  const totalUnrealized = positions.reduce((s, p) => s + calcUnrealized(p).pnl, 0);
  const totalRealized = performance.totalRealizedPnlUsd;
  const totalEquity =
    typeof totalEquityOverride === 'number' && totalEquityOverride > 0
      ? totalEquityOverride
      : balanceUsd + lockedMargin + totalUnrealized;
  const walletBal =
    typeof walletBalanceOverride === 'number' && walletBalanceOverride > 0
      ? walletBalanceOverride
      : Math.max(0, totalEquity - totalUnrealized);

  return (
    <div className="space-y-5">
      {/* Two Automation Modes: Virtual Live vs Real Binance Mainnet */}
      <div className="obsidian-surface overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            {binanceStatus?.connected ? (
              <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            )}
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                {lang === 'ar'
                  ? 'وضع الأتمتة: افتراضي حي أم حقيقي على باينانس (Mainnet)'
                  : 'Automation Mode: Virtual Live vs Real Binance Mainnet'}
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                {lang === 'ar'
                  ? 'اختر الوضع الافتراضي لمشاهدة الصفقات والأرباح الحية دون مخاطرة، أو الوضع الحقيقي لتنفيذ أوامر فعلية على حسابك في باينانس عبر مفاتيح الخادم (Settings > Secrets).'
                  : 'Run Virtual Mode for live-price execution with simulated funds, or switch to Real Binance Mainnet authenticated via Settings > Secrets.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onRefreshBinance}
              disabled={binanceLoading}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs border border-white/10 hover:border-cyan-500/60 text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${binanceLoading ? 'animate-spin' : ''}`} />
              <span>{lang === 'ar' ? 'فحص اتصال باينانس' : 'Verify Binance'}</span>
            </button>

            {binanceStatus?.connected && (
              <button
                type="button"
                onClick={onRunPreflight}
                disabled={preflightLoading}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-emerald-500/50 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 transition-colors cursor-pointer whitespace-nowrap"
              >
                {preflightLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                )}
                <span>
                  {lang === 'ar' ? 'اختبار جاهزية الأوامر (بدون خصم)' : 'Run Pre-Flight Test ($0)'}
                </span>
              </button>
            )}

            <div className="flex items-center bg-black/70 p-0.5 rounded-lg border border-white/10">
              <button
                type="button"
                onClick={() => onSetExecutionTarget('PAPER')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                  executionTarget === 'PAPER'
                    ? 'bg-cyan-500/20 text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {lang === 'ar' ? 'الوضع الافتراضي' : 'Virtual Mode'}
              </button>
              <button
                type="button"
                disabled={!binanceStatus?.connected}
                onClick={() => onSetExecutionTarget('BINANCE')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed ${
                  executionTarget === 'BINANCE'
                    ? 'bg-emerald-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {lang === 'ar' ? 'الوضع الحقيقي (باينانس)' : 'Real Binance'}
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-white/[0.06]">
          {/* Live Status Readout */}
          <div className="lg:col-span-5 p-4 grid grid-cols-2 gap-4 font-mono-num text-xs">
            <div>
              <div className="text-slate-500">{lang === 'ar' ? 'اتصال باينانس الحقيقي' : 'Real Binance Link'}</div>
              <div
                className={`text-sm font-semibold mt-1 ${
                  binanceStatus?.connected ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {binanceStatus?.connected
                  ? lang === 'ar'
                    ? 'متصل — حساب حقيقي'
                    : 'CONNECTED — MAINNET'
                  : lang === 'ar'
                    ? 'بانتظار المفاتيح'
                    : 'AWAITING SECRETS'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">{lang === 'ar' ? 'أقل هامش فيوتشر' : 'Min Futures Margin'}</div>
              <div className="text-sm font-semibold text-cyan-400 mt-1">$2.00+ USDT</div>
            </div>
            <div>
              <div className="text-slate-500">{lang === 'ar' ? 'رصيد المحفظة الفعلي' : 'Real Wallet USDT'}</div>
              <div className="text-sm font-semibold text-slate-100 mt-1" dir="ltr">
                ${(binanceStatus?.futuresWalletBalance ?? 0).toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">{lang === 'ar' ? 'المتاح للتداول / التحويل' : 'Futures Available'}</div>
              <div className="text-sm font-semibold text-emerald-300 mt-1" dir="ltr">
                ${(binanceStatus?.futuresMaxWithdraw ?? binanceStatus?.futuresUsdtAvailable ?? 0).toFixed(2)}
              </div>
            </div>
          </div>

          {/* Pre-Flight Verification Readout OR Setup Guide */}
          <div className="lg:col-span-7 p-4 bg-black/35 text-xs space-y-2.5">
            {preflightResult ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-semibold flex items-center gap-1.5 ${
                      preflightResult.ready ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    {preflightResult.ready
                      ? lang === 'ar'
                        ? 'نتيجة الفحص الشامل: الحساب جاهز 100% لفتح الصفقات والأوامر (بدون خصم)'
                        : 'Pre-Flight Passed: Account 100% Ready for Live Execution & Brackets ($0 spent)'
                      : lang === 'ar'
                        ? 'الفحص كشف تنبيهاً يجب مراجعته قبل التداول'
                        : 'Pre-Flight found items to review before live trading'}
                  </span>
                  <span className="font-mono-num text-[10px] text-slate-500">
                    {new Date(preflightResult.checkedAt).toLocaleTimeString()}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono-num text-[11px]">
                  <div className="obsidian-inset p-2">
                    <div className="text-slate-400">{lang === 'ar' ? 'صلاحية الفيوتشر' : 'Futures Perm'}</div>
                    <div className={preflightResult.canTradeFutures ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                      {preflightResult.canTradeFutures ? '✓ ENABLED' : '✕ DISABLED'}
                    </div>
                  </div>
                  <div className="obsidian-inset p-2">
                    <div className="text-slate-400">{lang === 'ar' ? 'اختبار توقيع الأوامر' : 'Signed Write Test'}</div>
                    <div className={preflightResult.writeAuthVerified ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                      {preflightResult.writeAuthVerified ? '✓ PASSED ($0)' : '✕ REJECTED'}
                    </div>
                  </div>
                  <div className="obsidian-inset p-2">
                    <div className="text-slate-400">{lang === 'ar' ? 'أوامر TP/SL السيرفر' : 'Bracket Orders'}</div>
                    <div className={preflightResult.bracketReady ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold'}>
                      {preflightResult.bracketReady ? '✓ READY' : '⚠ CHECK KEY'}
                    </div>
                  </div>
                </div>

                <div className="text-[11px] text-slate-300 font-mono-num">
                  {preflightResult.writeAuthDetail}
                </div>

                {preflightResult.tradablePairs.length > 0 && (
                  <div className="text-[11px] text-slate-300">
                    <span className="text-slate-400">
                      {lang === 'ar'
                        ? `العملات المتوافقة فوراً مع رصيد $${preflightResult.futuresAvailableUsd.toFixed(2)} (أقل حد على باينانس): `
                        : `Pairs immediately tradable with $${preflightResult.futuresAvailableUsd.toFixed(2)}: `}
                    </span>
                    <span className="font-mono-num text-emerald-300">
                      {preflightResult.tradablePairs
                        .slice(0, 8)
                        .map((p) => `${p.symbol.replace('USDT', '')} ($${p.minNotional})`)
                        .join(' · ')}
                    </span>
                  </div>
                )}

                {(lang === 'ar' ? preflightResult.warningsAr : preflightResult.warningsEn).map((w, idx) => (
                  <div key={idx} className="text-[11px] text-amber-300">
                    ⚠ {w}
                  </div>
                ))}
              </div>
            ) : (
              <>
                <div className="font-semibold text-slate-200">
                  {lang === 'ar'
                    ? 'طريقة تفعيل الوضع الحقيقي (Binance Mainnet) واختبار الجاهزية بأمان:'
                    : 'How to activate Real Binance Mainnet & verify order readiness safely:'}
                </div>
                <ol className="space-y-1.5 text-slate-400 list-decimal list-inside leading-relaxed">
                  <li>
                    {lang === 'ar'
                      ? 'أنشئ API Key في حسابك على Binance بصلاحية التداول فقط (Spot & Futures)، وتأكد أن صلاحية السحب (Withdrawals) مغلقة تماماً.'
                      : 'Create a Binance API key with Spot & Futures trading enabled only, keeping Withdrawals strictly DISABLED.'}
                  </li>
                  <li>
                    {lang === 'ar'
                      ? 'افتح Settings > Secrets وأضف: '
                      : 'Open Settings > Secrets and add: '}
                    <code className="font-mono-num text-cyan-300">BINANCE_API_KEY</code> ·{' '}
                    <code className="font-mono-num text-cyan-300">BINANCE_API_SECRET</code>
                  </li>
                  <li>
                    {lang === 'ar'
                      ? 'اضغط "اختبار جاهزية الأوامر (بدون خصم)" للتأكد من صلاحية تنفيذ الصفقات وأوامر TP/SL ومعرفة العملات المناسبة لرصيدك الحالي فوراً.'
                      : 'Click "Run Pre-Flight Test ($0)" to prove signed Futures execution, TP/SL brackets, and compatible pairs without spending a cent.'}
                  </li>
                </ol>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Portfolio KPI Header Strip + Flexible Capital ($10+) Calibration */}
      <div className="obsidian-surface overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">{t.vaultTitle}</h2>
            <p className="text-xs text-slate-400 mt-1">{t.vaultSubtitle}</p>
          </div>

          {/* Flexible Starting Capital Calibration ($10 minimum) */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-[#07090E] p-0.5 border border-slate-800 font-mono-num">
              {CAPITAL_PRESETS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => {
                    setCustomCapital(amt);
                    onResetVault(amt);
                  }}
                  className={`px-2 py-1 text-[11px] cursor-pointer transition-colors ${
                    Math.round(totalEquity) === amt
                      ? 'bg-cyan-500/20 text-cyan-300'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  ${amt.toLocaleString()}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              <input
                type="number"
                min={10}
                max={10000000}
                step={10}
                value={customCapital}
                onChange={(e) => setCustomCapital(Math.max(10, Number(e.target.value) || 10))}
                className="w-24 bg-[#07090E] border border-slate-800 px-2.5 py-1.5 text-xs font-mono-num text-slate-100 focus:outline-none focus:border-cyan-500"
              />
              <button
                type="button"
                onClick={() => onResetVault(Math.max(10, customCapital))}
                className="px-3 py-1.5 text-xs font-medium border border-cyan-500/60 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 transition-colors cursor-pointer whitespace-nowrap"
              >
                {lang === 'ar' ? 'ضبط رأس المال' : 'Set Capital'}
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-800/80 font-mono-num">
          <div className="p-4">
            <div className="text-xs text-slate-400">
              {executionTarget === 'BINANCE'
                ? lang === 'ar'
                  ? 'إجمالي المحفظة (رصيد الاقتراض)'
                  : 'Total Margin Balance'
                : t.totalEquity}
            </div>
            <div className="text-2xl font-semibold text-slate-100 mt-1" dir="ltr">
              ${totalEquity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            {executionTarget === 'BINANCE' && walletBal > 0 && (
              <div className="text-[11px] text-slate-400 mt-0.5" dir="ltr">
                {lang === 'ar' ? 'رصيد المحفظة:' : 'Wallet:'} ${walletBal.toFixed(2)}
              </div>
            )}
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-400">
              {executionTarget === 'BINANCE'
                ? lang === 'ar'
                  ? 'المتاح للتداول / للتحويل'
                  : 'Available for New Trades'
                : t.vaultBalance}
            </div>
            <div className="text-2xl font-semibold text-cyan-400 mt-1" dir="ltr">
              ${balanceUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-400">{t.unrealizedPnl}</div>
            <div
              dir="ltr"
              className={`text-2xl font-semibold mt-1 ${
                totalUnrealized >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {totalUnrealized >= 0 ? '+' : '-'}${Math.abs(totalUnrealized).toFixed(2)}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-400">{t.realizedPnl}</div>
            <div
              dir="ltr"
              className={`text-2xl font-semibold mt-1 ${
                totalRealized >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {totalRealized >= 0 ? '+' : '-'}${Math.abs(totalRealized).toFixed(2)}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5" dir="ltr">
              {lang === 'ar' ? 'اليوم:' : 'Today:'}{' '}
              <span className={performance.todayRealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                {performance.todayRealizedPnlUsd >= 0 ? '+' : '-'}$
                {Math.abs(performance.todayRealizedPnlUsd).toFixed(2)}
              </span>
            </div>
          </div>
        </div>

        {/* Performance Analytics Strip: Win Rate %, Average Win $, Average Loss $ */}
        <div className="grid grid-cols-3 divide-x divide-x-reverse divide-slate-800/80 border-t border-slate-800/80 bg-black/25 font-mono-num">
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">
              {lang === 'ar' ? 'نسبة الكسب (Win Rate)' : 'Win Rate'}
            </div>
            <div className="text-lg font-bold text-cyan-300 mt-0.5" dir="ltr">
              {performance.winRatePct.toFixed(1)}%{' '}
              <span className="text-xs font-normal text-slate-400">
                ({performance.wins}W / {performance.losses}L)
              </span>
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">
              {lang === 'ar' ? 'متوسط الربح' : 'Average Win'}
            </div>
            <div className="text-lg font-bold text-emerald-400 mt-0.5" dir="ltr">
              +${performance.avgWinUsd.toFixed(2)}
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">
              {lang === 'ar' ? 'متوسط الخسارة' : 'Average Loss'}
            </div>
            <div className="text-lg font-bold text-rose-400 mt-0.5" dir="ltr">
              -${performance.avgLossUsd.toFixed(2)}
            </div>
          </div>
        </div>
      </div>

      {/* Automation Strategy Calibration + Live Positions Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Automation Controls & Daily Circuit Breaker */}
        <div className="lg:col-span-4 obsidian-surface p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-white/[0.07] pb-3">
            <h3 className="text-sm font-semibold text-slate-100">{t.strategyRules}</h3>
            <span
              className={`text-xs font-mono-num ${
                breakerTrippedReason
                  ? 'text-amber-400'
                  : config.autoEnabled
                    ? 'text-emerald-400'
                    : 'text-slate-500'
              }`}
            >
              {breakerTrippedReason
                ? lang === 'ar'
                  ? '● قاطع الأمان مفعّل'
                  : '● BREAKER LOCKED'
                : config.autoEnabled
                  ? lang === 'ar'
                    ? '● نشط تلقائياً'
                    : '● AUTO ACTIVE'
                  : lang === 'ar'
                    ? 'متوقف'
                    : 'STANDBY'}
            </span>
          </div>

          <div className="space-y-2">
            <label className="block text-xs text-slate-400">{t.activeStrategy}</label>
            <div className="space-y-1.5">
              {(
                [
                  ['QUANT_CONFLUENCE', t.stratConfluence],
                  ['FUNDING_HARVEST', t.stratFunding],
                  ['CYCLE_SNIPER', t.stratCycle],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => onUpdateConfig({ activeStrategy: key })}
                  className={`w-full text-start px-3 py-2 rounded-lg text-xs border transition-colors cursor-pointer ${
                    config.activeStrategy === key
                      ? 'border-cyan-500/60 bg-cyan-500/10 text-cyan-300 font-medium'
                      : 'border-white/10 bg-black/60 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-4 pt-1">
            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-400">{t.minConviction}</span>
                <span className="font-mono-num text-cyan-400">{config.minConviction}%</span>
              </div>
              <input
                type="range"
                min={58}
                max={92}
                value={config.minConviction}
                onChange={(e) => onUpdateConfig({ minConviction: Number(e.target.value) })}
                className="w-full accent-cyan-500 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-400">{t.maxLevCap}</span>
                <span className="font-mono-num text-cyan-400">{config.maxLeverageCap}x</span>
              </div>
              <input
                type="range"
                min={1}
                max={50}
                value={config.maxLeverageCap}
                onChange={(e) => onUpdateConfig({ maxLeverageCap: Number(e.target.value) })}
                className="w-full accent-cyan-500 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-400">{t.riskPerTrade}</span>
                <span className="font-mono-num text-cyan-400">{config.riskPerTradePct}%</span>
              </div>
              <input
                type="range"
                min={5}
                max={100}
                value={config.riskPerTradePct}
                onChange={(e) => onUpdateConfig({ riskPerTradePct: Number(e.target.value) })}
                className="w-full accent-cyan-500 cursor-pointer"
              />
            </div>
          </div>

          {/* Daily Circuit Breaker Guardrails */}
          <div className="obsidian-inset p-3.5 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-white">
                {lang === 'ar' ? 'قاطع الأمان اليومي (Circuit Breaker)' : 'Daily Circuit Breaker'}
              </span>
              <span
                className={`font-mono-num text-[11px] ${
                  todayPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {lang === 'ar' ? 'اليوم:' : 'Today:'} {todayPnlUsd >= 0 ? '+' : ''}${todayPnlUsd.toFixed(2)} (
                {todayPnlPct >= 0 ? '+' : ''}
                {todayPnlPct.toFixed(1)}%)
              </span>
            </div>

            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-slate-400">
                  {lang === 'ar' ? 'أقصى خسارة يومية للإيقاف' : 'Daily Max Loss Stop'}
                </span>
                <span className="font-mono-num text-rose-400">-{config.dailyMaxLossPct}%</span>
              </div>
              <input
                type="range"
                min={2}
                max={25}
                value={config.dailyMaxLossPct}
                onChange={(e) => onUpdateConfig({ dailyMaxLossPct: Number(e.target.value) })}
                className="w-full accent-rose-500 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-slate-400">
                  {lang === 'ar' ? 'هدف الربح اليومي للتأمين' : 'Daily Profit Lock Target'}
                </span>
                <span className="font-mono-num text-emerald-400">+{config.dailyProfitTargetPct}%</span>
              </div>
              <input
                type="range"
                min={3}
                max={50}
                value={config.dailyProfitTargetPct}
                onChange={(e) => onUpdateConfig({ dailyProfitTargetPct: Number(e.target.value) })}
                className="w-full accent-emerald-500 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-slate-400">
                  {lang === 'ar' ? 'إيقاف بعد خسائر متتالية' : 'Max Consecutive Losses'}
                </span>
                <span className="font-mono-num text-amber-300">
                  {consecutiveLosses} / {config.maxConsecutiveLosses}
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={6}
                value={config.maxConsecutiveLosses}
                onChange={(e) => onUpdateConfig({ maxConsecutiveLosses: Number(e.target.value) })}
                className="w-full accent-amber-400 cursor-pointer"
              />
            </div>

            {breakerTrippedReason && (
              <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[11px]">
                <span className="text-amber-300">{breakerTrippedReason}</span>
                <button
                  type="button"
                  onClick={onUnlockBreaker}
                  className="px-2.5 py-1 rounded-md bg-amber-500/20 border border-amber-500/40 text-amber-200 hover:bg-amber-500/30 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {lang === 'ar' ? 'إعادة فتح' : 'Unlock'}
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 pt-2 border-t border-white/[0.07]">
            <button
              type="button"
              onClick={() => onUpdateConfig({ allowFutures: !config.allowFutures })}
              className={`flex items-center justify-between px-3 py-2 rounded-lg text-xs border cursor-pointer ${
                config.allowFutures
                  ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
                  : 'border-white/10 bg-black/60 text-slate-400'
              }`}
            >
              <span>{t.allowFutures}</span>
              <span className="font-mono-num">{config.allowFutures ? 'ON' : 'OFF'}</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdateConfig({ allowShorts: !config.allowShorts })}
              className={`flex items-center justify-between px-3 py-2 rounded-lg text-xs border cursor-pointer ${
                config.allowShorts
                  ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
                  : 'border-white/10 bg-black/60 text-slate-400'
              }`}
            >
              <span>{t.allowShorts}</span>
              <span className="font-mono-num">{config.allowShorts ? 'ON' : 'OFF'}</span>
            </button>
          </div>
        </div>

        {/* Active Positions & Closed Ledger */}
        <div className="lg:col-span-8 space-y-6">
          {/* Open Positions */}
          <div className="border border-slate-800/80 bg-[#0B0F17]">
            <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">{t.openPositions}</h3>
              <span className="font-mono-num text-xs text-slate-400">{positions.length}</span>
            </div>

            {positions.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">{t.noOpenPositions}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono-num">
                  <thead className="bg-[#090D14] text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-2.5 px-4 text-start">{lang === 'ar' ? 'الأصل' : 'Pair'}</th>
                      <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'الرافعة' : 'Lev'}</th>
                      <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'الهامش' : 'Margin'}</th>
                      <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'الدخول / الحي' : 'Entry / Mark'}</th>
                      <th className="py-2.5 px-4 text-end">SL / TP</th>
                      <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'الربح العائم' : 'Unrealized'}</th>
                      <th className="py-2.5 px-4 text-end"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {positions.map((pos) => {
                      const { livePrice, pnl, roe } = calcUnrealized(pos);
                      return (
                        <tr key={pos.id} className="hover:bg-slate-800/30">
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-100">{pos.symbol}</div>
                            <div
                              className={`text-[10px] ${
                                pos.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {pos.side} · {pos.mode} · {pos.interval}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-end text-cyan-300">{pos.leverage}x</td>
                          <td className="py-3 px-4 text-end text-slate-200" dir="ltr">
                            ${pos.marginUsd.toFixed(2)}
                          </td>
                          <td className="py-3 px-4 text-end" dir="ltr">
                            <div className="text-slate-300">${formatPrice(pos.entryPrice)}</div>
                            <div className="text-[11px] text-cyan-300">${formatPrice(livePrice)}</div>
                          </td>
                          <td className="py-3 px-4 text-end text-[11px]" dir="ltr">
                            <div className="text-rose-400">
                              {pos.stopLoss > 0 ? `$${formatPrice(pos.stopLoss)}` : '—'}
                            </div>
                            <div className="text-emerald-400">
                              {pos.takeProfit > 0 ? `$${formatPrice(pos.takeProfit)}` : '—'}
                            </div>
                          </td>
                          <td
                            className={`py-3 px-4 text-end font-semibold ${
                              pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                            dir="ltr"
                          >
                            <div>
                              {pnl >= 0 ? '+' : '-'}${Math.abs(pnl).toFixed(2)}
                            </div>
                            <div className="text-[11px]">
                              {roe >= 0 ? '+' : ''}
                              {roe.toFixed(1)}% ROE
                            </div>
                          </td>
                          <td className="py-3 px-4 text-end">
                            <button
                              type="button"
                              onClick={() => onClosePosition(pos.id, 'MANUAL_CLOSE')}
                              className="px-2.5 py-1 text-[11px] border border-slate-700 hover:border-rose-500 text-slate-300 hover:text-rose-300 cursor-pointer whitespace-nowrap"
                            >
                              {t.closePosition}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Closed Execution Ledger */}
          <div className="border border-slate-800/80 bg-[#0B0F17]">
            <div className="px-5 py-3.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-100">{t.closedHistory}</h3>
                <span
                  className={`text-[10px] font-mono-num px-2 py-0.5 rounded border ${
                    executionTarget === 'BINANCE'
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      : 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300'
                  }`}
                >
                  {executionTarget === 'BINANCE'
                    ? lang === 'ar'
                      ? 'باينانس الحقيقي فقط'
                      : 'REAL BINANCE ONLY'
                    : lang === 'ar'
                      ? 'المحاكاة الافتراضية فقط'
                      : 'PAPER SIM ONLY'}
                </span>
                <span className="font-mono-num text-xs text-slate-400">({closedTrades.length})</span>
              </div>

              <div className="flex items-center gap-2">
                {executionTarget === 'BINANCE' && onSetLiveEpoch ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onSetLiveEpoch(Date.now())}
                      className="px-2.5 py-1 rounded text-[11px] bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-200 cursor-pointer"
                    >
                      {lang === 'ar' ? 'بدء قياس نظيف من الآن' : 'Clean Epoch Now'}
                    </button>
                    {liveEpochStartMs > 0 && (
                      <button
                        type="button"
                        onClick={() => onSetLiveEpoch(0)}
                        className="px-2 py-1 rounded text-[11px] border border-slate-700 hover:border-slate-500 text-slate-300 cursor-pointer"
                      >
                        {lang === 'ar' ? 'كل السجل' : 'Show All'}
                      </button>
                    )}
                  </>
                ) : (
                  executionTarget === 'PAPER' &&
                  onClearPaperHistory && (
                    <button
                      type="button"
                      onClick={onClearPaperHistory}
                      className="px-2.5 py-1 rounded text-[11px] bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-200 cursor-pointer"
                    >
                      {lang === 'ar' ? 'مسح سجل المحاكاة' : 'Clear Paper Ledger'}
                    </button>
                  )
                )}
              </div>
            </div>

            {closedTrades.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">{t.noClosedTrades}</div>
            ) : (
              <div className="overflow-x-auto max-h-[260px] overflow-y-auto">
                <table className="w-full text-xs font-mono-num">
                  <thead className="bg-[#090D14] text-slate-400 border-b border-slate-800 sticky top-0">
                    <tr>
                      <th className="py-2.5 px-4 text-start">{lang === 'ar' ? 'الأصل' : 'Pair'}</th>
                      <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'الرافعة' : 'Lev'}</th>
                      <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'الدخول' : 'Entry'}</th>
                      <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'الإغلاق' : 'Close'}</th>
                      <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'العائد الصافي' : 'Realized PnL'}</th>
                      <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'السبب' : 'Reason'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {closedTrades.map((tr) => (
                      <tr key={tr.id} className="hover:bg-slate-800/30">
                        <td className="py-2.5 px-4">
                          <span className="text-slate-100 font-semibold">{tr.symbol}</span>{' '}
                          <span className={tr.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}>
                            {tr.side}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-end text-cyan-300">{tr.leverage}x</td>
                        <td className="py-2.5 px-4 text-end text-slate-300">${formatPrice(tr.entryPrice)}</td>
                        <td className="py-2.5 px-4 text-end text-slate-300">${formatPrice(tr.exitPrice)}</td>
                        <td
                          className={`py-2.5 px-4 text-end font-semibold ${
                            tr.pnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {tr.pnlUsd >= 0 ? '+' : ''}${tr.pnlUsd.toFixed(2)} ({tr.roePct >= 0 ? '+' : ''}
                          {tr.roePct.toFixed(1)}%)
                        </td>
                        <td className="py-2.5 px-4 text-end text-slate-400">{tr.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
