import { useState } from 'react';
import {
  BrainCircuit,
  ChevronDown,
  CloudCog,
  Fingerprint,
  Flame,
  Lock,
  LockOpen,
  Percent,
  Power,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { HarvestPace, Lang, ServerAutopilotState } from '../types/market';
import type { SelfLearningProfile } from '../lib/learningEngine';

interface LearningAndAutopilotPanelProps {
  lang: Lang;
  learningProfile: SelfLearningProfile;
  serverAutopilot: ServerAutopilotState | null;
  autopilotBusy: boolean;
  makerFirstEntry: boolean;
  harvestPace: HarvestPace;
  executionTarget: 'PAPER' | 'BINANCE';
  binanceConnected: boolean;
  liveEpochStartMs: number;
  vaultPinRequired?: boolean;
  vaultPinUnlocked?: boolean;
  biometricEnrolled?: boolean;
  onOpenPinModal?: () => void;
  onToggleServerAutopilot: () => void;
  onToggleMakerFirst: () => void;
  onSetLiveEpoch: (epochMs: number) => void;
  onClearPaperHistory: () => void;
}

function paceShortLabel(pace: HarvestPace, lang: Lang): string {
  if (pace === 'AUTO') return lang === 'ar' ? 'ذكي تلقائي' : 'Auto-Adaptive';
  if (pace === 'SNIPER_15X') return lang === 'ar' ? 'قناص 15x' : 'Sniper 15x';
  if (pace === 'SCALP') return lang === 'ar' ? 'قنص سريع' : 'Quick Scalp';
  return lang === 'ar' ? 'تأرجح كمّي' : 'Quant Swing';
}

export function LearningAndAutopilotPanel({
  lang,
  learningProfile,
  serverAutopilot,
  autopilotBusy,
  makerFirstEntry,
  harvestPace,
  executionTarget,
  binanceConnected,
  liveEpochStartMs,
  vaultPinRequired = false,
  vaultPinUnlocked = true,
  biometricEnrolled = false,
  onOpenPinModal,
  onToggleServerAutopilot,
  onToggleMakerFirst,
  onSetLiveEpoch,
  onClearPaperHistory,
}: LearningAndAutopilotPanelProps) {
  const [logsExpanded, setLogsExpanded] = useState(false);

  const serverEnabled = Boolean(serverAutopilot?.config.enabled);
  const useServerLearning =
    executionTarget === 'BINANCE' &&
    Boolean(serverAutopilot?.learning) &&
    (serverAutopilot?.learning.totalSampleTrades ?? 0) >= learningProfile.totalSampleTrades;

  const sampleTrades = useServerLearning
    ? serverAutopilot!.learning.totalSampleTrades
    : learningProfile.totalSampleTrades;
  const maturity = useServerLearning
    ? serverAutopilot!.learning.maturity
    : learningProfile.maturity;
  const sessionLabel = useServerLearning
    ? lang === 'ar'
      ? serverAutopilot!.learning.currentSessionLabelAr
      : serverAutopilot!.learning.currentSessionLabelEn
    : lang === 'ar'
      ? learningProfile.currentSessionLabelAr
      : learningProfile.currentSessionLabelEn;
  const slMultiplier = useServerLearning
    ? serverAutopilot!.learning.slMultiplier
    : learningProfile.slMultiplier;
  const partialTpMultiplier = useServerLearning
    ? serverAutopilot!.learning.partialTpMultiplier
    : learningProfile.partialTpMultiplier;
  const streakSizeMultiplier = useServerLearning
    ? serverAutopilot!.learning.streakSizeMultiplier
    : learningProfile.streakSizeMultiplier;
  const winRatePct = useServerLearning
    ? serverAutopilot!.learning.overallWinRatePct
    : learningProfile.overallWinRatePct;
  const profitFactor = useServerLearning
    ? serverAutopilot!.learning.overallProfitFactor
    : learningProfile.overallProfitFactor;
  const topSymbols = useServerLearning
    ? serverAutopilot!.learning.topSymbols
    : learningProfile.topSymbols;
  const frozenSymbols = useServerLearning
    ? serverAutopilot!.learning.frozenSymbols
    : learningProfile.frozenSymbols;
  const notes = useServerLearning
    ? lang === 'ar'
      ? serverAutopilot!.learning.calibrationNotesAr
      : serverAutopilot!.learning.calibrationNotesEn
    : lang === 'ar'
      ? learningProfile.calibrationNotesAr
      : learningProfile.calibrationNotesEn;

  const maturityLabel =
    maturity === 'CALIBRATED'
      ? lang === 'ar'
        ? 'مُعاير بدقة'
        : 'Calibrated'
      : maturity === 'LEARNING'
        ? lang === 'ar'
          ? 'يتعلّم ويتكيّف'
          : 'Learning'
        : lang === 'ar'
          ? 'طور المعايرة'
          : 'Warming Up';

  const maturityColor =
    maturity === 'CALIBRATED'
      ? 'text-emerald-400'
      : maturity === 'LEARNING'
        ? 'text-cyan-300'
        : 'text-amber-300';

  const makerFills = serverAutopilot?.makerFillsCount ?? 0;
  const marketFallbacks = serverAutopilot?.marketFallbackCount ?? 0;
  const feesSavedUsd = serverAutopilot?.estimatedFeesSavedUsd ?? 0;
  const serverLogs = serverAutopilot?.logs ?? [];

  return (
    <section className="obsidian-surface p-3.5 lg:p-4 space-y-3">
      {/* Header + Action Toggles */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.07] pb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-cyan-500/12 border border-cyan-400/25 flex items-center justify-center shrink-0">
            <BrainCircuit className="w-4 h-4 text-cyan-300" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs sm:text-sm font-semibold text-white truncate">
                {lang === 'ar'
                  ? 'التعلّم الذاتي والتحجيم الذكي + التشغيل السحابي 24/7'
                  : 'Self-Learning Engine & 24/7 Cloud Autopilot'}
              </h2>
              <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-300">
                {paceShortLabel(serverEnabled && serverAutopilot ? serverAutopilot.config.pace : harvestPace, lang)}
              </span>
              <span
                className={`text-[10px] font-mono-num px-1.5 py-0.5 rounded border ${
                  executionTarget === 'BINANCE'
                    ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                    : 'bg-cyan-500/12 border-cyan-400/30 text-cyan-300'
                }`}
              >
                {executionTarget === 'BINANCE'
                  ? lang === 'ar'
                    ? 'سجل حقيقي معزول'
                    : 'Real Binance Ledger'
                  : lang === 'ar'
                    ? 'سجل محاكاة معزول'
                    : 'Paper Sim Ledger'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate mt-0.5">
              {lang === 'ar'
                ? `${sessionLabel} · معايرة بايزية ضد التشتت · دخول Maker أقل عمولة 60%`
                : `${sessionLabel} · Bayesian anti-overfit calibration · Maker-First -60% fees`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Optional Render Vault PIN Lock Control (only visible when APP_ACCESS_PIN is configured on server) */}
          {vaultPinRequired && onOpenPinModal && (
            <button
              type="button"
              onClick={onOpenPinModal}
              className={`min-h-[34px] px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors flex items-center gap-1.5 cursor-pointer ${
                vaultPinUnlocked
                  ? 'bg-emerald-500/12 border-emerald-400/35 text-emerald-300 hover:bg-emerald-500/20'
                  : 'bg-amber-500/15 border-amber-400/40 text-amber-200 hover:bg-amber-500/25'
              }`}
              title={
                lang === 'ar'
                  ? biometricEnrolled
                    ? 'إدارة درع البصمة الحيوية للتداول'
                    : 'حماية أوامر التداول على السيرفر بالبصمة أو رمز PIN'
                  : biometricEnrolled
                    ? 'Manage Biometric Trading Shield'
                    : 'Server trade execution Biometric / PIN shield'
              }
            >
              {biometricEnrolled ? (
                <Fingerprint className="w-3.5 h-3.5" />
              ) : vaultPinUnlocked ? (
                <LockOpen className="w-3.5 h-3.5" />
              ) : (
                <Lock className="w-3.5 h-3.5" />
              )}
              <span>
                {vaultPinUnlocked
                  ? lang === 'ar'
                    ? biometricEnrolled
                      ? 'درع البصمة مفتوح'
                      : 'درع PIN مفتوح'
                    : biometricEnrolled
                      ? 'Biometric Open'
                      : 'PIN Unlocked'
                  : lang === 'ar'
                    ? biometricEnrolled
                      ? 'دخول بالبصمة'
                      : 'فك قفل الدرع'
                    : biometricEnrolled
                      ? 'Unlock Biometric'
                      : 'Unlock Shield'}
              </span>
            </button>
          )}

          {/* Maker-First Toggle */}
          <button
            type="button"
            onClick={onToggleMakerFirst}
            className={`min-h-[34px] px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors flex items-center gap-1.5 cursor-pointer ${
              makerFirstEntry
                ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300 hover:bg-emerald-500/25'
                : 'bg-white/[0.04] border-white/10 text-slate-400 hover:text-white'
            }`}
            title={
              lang === 'ar'
                ? 'دخول بأمر Limit Post-Only لتوفير ~60% من العمولة، مع تحوّل تلقائي لـ Market بعد 3 ثوانٍ إذا لم يُنفّذ'
                : 'Post-Only Limit entry saving ~60% fee, auto-fallback to Market after 3s if unfilled'
            }
          >
            <Percent className="w-3.5 h-3.5" />
            <span>
              {makerFirstEntry
                ? lang === 'ar'
                  ? 'Maker-First (-60% عمولة)'
                  : 'Maker-First (-60% fee)'
                : lang === 'ar'
                  ? 'دخول Market فوري'
                  : 'Instant Market'}
            </span>
          </button>

          {/* 24/7 Server-Side Autopilot Toggle */}
          <button
            type="button"
            disabled={autopilotBusy || (!binanceConnected && !serverEnabled)}
            onClick={onToggleServerAutopilot}
            className={`min-h-[34px] px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              serverEnabled
                ? 'bg-cyan-400 text-slate-950 border-cyan-300 hover:bg-cyan-300'
                : 'bg-white/[0.07] text-slate-100 border-white/15 hover:bg-white/[0.12]'
            }`}
            title={
              !binanceConnected && !serverEnabled
                ? lang === 'ar'
                  ? 'يتطلب ربط حساب باينانس الحقيقي على السيرفر لتفعيل التشغيل السحابي 24/7'
                  : 'Requires connected real Binance server credentials for 24/7 Cloud Autopilot'
                : lang === 'ar'
                  ? 'تشغيل القناص والتعلّم الذاتي مباشرة من السيرفر 24/7 حتى عند إغلاق الهاتف أو المتصفح'
                  : 'Run autonomous scanner & self-learning directly on server 24/7 even when phone/browser is closed'
            }
          >
            <Power className="w-3.5 h-3.5" />
            <span>
              {autopilotBusy
                ? lang === 'ar'
                  ? 'جارٍ التحديث...'
                  : 'Updating...'
                : serverEnabled
                  ? lang === 'ar'
                    ? 'السيرفر 24/7: نشط'
                    : '24/7 Cloud: ON'
                  : lang === 'ar'
                    ? 'تشغيل السيرفر 24/7'
                    : 'Enable 24/7 Cloud'}
            </span>
          </button>
        </div>
      </div>

      {/* 4-Card Compact Quantitative Calibration Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 font-mono-num text-xs">
        <div className="obsidian-inset p-2.5">
          <div className="text-[10px] text-slate-400 flex items-center justify-between">
            <span>{lang === 'ar' ? 'نضج التعلّم الذاتي' : 'Learning State'}</span>
            <Sparkles className="w-3 h-3 text-cyan-400" />
          </div>
          <div className={`text-sm font-bold mt-1 ${maturityColor}`}>{maturityLabel}</div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            {sampleTrades}{' '}
            {lang === 'ar' ? 'صفقة' : 'trades'} · WR {winRatePct}% · PF {profitFactor}
          </div>
        </div>

        <div className="obsidian-inset p-2.5">
          <div className="text-[10px] text-slate-400 flex items-center justify-between">
            <span>{lang === 'ar' ? 'التحجيم الديناميكي' : 'Dynamic Sizing'}</span>
            <Flame className="w-3 h-3 text-amber-400" />
          </div>
          <div
            className={`text-sm font-bold mt-1 ${
              streakSizeMultiplier < 1
                ? 'text-amber-300'
                : streakSizeMultiplier > 1
                  ? 'text-emerald-400'
                  : 'text-white'
            }`}
          >
            {Math.round(streakSizeMultiplier * 100)}%
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            {lang === 'ar' ? 'A++ (120%) · B (65%)' : 'A++ (120%) · B (65%)'}
          </div>
        </div>

        <div className="obsidian-inset p-2.5">
          <div className="text-[10px] text-slate-400">
            {lang === 'ar' ? 'معايرة SL / حجز 50%' : 'Auto SL / TP1'}
          </div>
          <div className="text-sm font-bold text-slate-100 mt-1">
            SL {slMultiplier.toFixed(2)}x · TP1 {partialTpMultiplier.toFixed(2)}x
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            {lang === 'ar' ? 'تعديل تلقائي ضد الذيول' : 'Auto wick protection'}
          </div>
        </div>

        <div className="obsidian-inset p-2.5">
          <div className="text-[10px] text-slate-400 flex items-center justify-between">
            <span>{lang === 'ar' ? 'توفير Maker السحابي' : 'Maker Fee Savings'}</span>
            <CloudCog className="w-3 h-3 text-emerald-400" />
          </div>
          <div className="text-sm font-bold text-emerald-400 mt-1">
            ${feesSavedUsd.toFixed(3)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            Maker {makerFills} · Market {marketFallbacks}
          </div>
        </div>
      </div>

      {/* Boosted Winners & Auto-Frozen Coins Row */}
      {(topSymbols.length > 0 || frozenSymbols.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-num">
          {topSymbols.map((sym) => (
            <span
              key={`top-${sym.key}`}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-emerald-500/10 border border-emerald-400/25 text-emerald-300"
            >
              <span className="font-semibold">{sym.key.replace('USDT', '')}</span>
              <span className="text-[10px] text-emerald-200/80">
                WR {sym.winRatePct}% ({sym.scoreDelta >= 0 ? `+${sym.scoreDelta}` : sym.scoreDelta})
              </span>
            </span>
          ))}
          {frozenSymbols.map((sym) => (
            <span
              key={`frz-${sym.key}`}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-rose-500/10 border border-rose-400/25 text-rose-300"
            >
              <ShieldAlert className="w-3 h-3 shrink-0" />
              <span className="font-semibold">{sym.key.replace('USDT', '')}</span>
              <span className="text-[10px] text-rose-200/80">
                {lang === 'ar' ? `تجميد (${sym.consecutiveLosses} خسائر)` : `Frozen (${sym.consecutiveLosses}L)`}
              </span>
            </span>
          ))}
        </div>
      )}

      {/* Isolated Ledger Epoch Control Bar (Separates Paper Sim & Pre-Upgrade History from Fresh Real Binance Runs) */}
      <div className="obsidian-inset px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2">
        <div className="text-slate-300">
          {executionTarget === 'BINANCE' ? (
            liveEpochStartMs > 0 ? (
              <span>
                {lang === 'ar' ? 'نقطة قياس وتعلّم الحقيقي منذ: ' : 'Clean Real Epoch since: '}
                <strong className="text-emerald-300 font-mono-num">
                  {new Date(liveEpochStartMs).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US', {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </strong>
              </span>
            ) : (
              <span>
                {lang === 'ar'
                  ? 'السجل الحقيقي معزول 100% عن المحاكاة الافتراضية · يمكنك تصفير نقطة البداية لتجاهل صفقات باينانس القديمة'
                  : 'Real Binance ledger is 100% isolated from Paper Sim · set a clean start epoch to ignore older manual Binance trades'}
              </span>
            )
          ) : (
            <span>
              {lang === 'ar'
                ? 'وضع المحاكاة الافتراضية معزول 100% — لا يختلط بسجل باينانس الحقيقي'
                : 'Virtual Paper ledger is 100% isolated from Real Binance'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {executionTarget === 'BINANCE' ? (
            <>
              <button
                type="button"
                disabled={autopilotBusy}
                onClick={() => onSetLiveEpoch(Date.now())}
                className="px-2.5 py-1 rounded-md text-[10px] font-medium bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-200 transition-colors cursor-pointer disabled:opacity-50"
              >
                {lang === 'ar' ? 'بدء قياس نظيف من الآن' : 'Start Clean Epoch Now'}
              </button>
              {liveEpochStartMs > 0 && (
                <button
                  type="button"
                  disabled={autopilotBusy}
                  onClick={() => onSetLiveEpoch(0)}
                  className="px-2 py-1 rounded-md text-[10px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-300 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {lang === 'ar' ? 'عرض كل باينانس' : 'All Binance'}
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={onClearPaperHistory}
              className="px-2.5 py-1 rounded-md text-[10px] font-medium bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-rose-200 transition-colors cursor-pointer"
            >
              {lang === 'ar' ? 'مسح سجل المحاكاة فقط' : 'Clear Paper History'}
            </button>
          )}
        </div>
      </div>

      {/* Calibration Notes + Collapsible 24/7 Server Feed */}
      <div className="obsidian-inset px-3 py-2 text-[11px] space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-slate-300 min-w-0 flex-1 truncate">
            {serverEnabled && serverAutopilot
              ? lang === 'ar'
                ? serverAutopilot.lastDecisionAr
                : serverAutopilot.lastDecisionEn
              : notes[0] ??
                (lang === 'ar'
                  ? 'المحرك جاهز لمعايرة الصفقات وتقليص المخاطر تلقائياً.'
                  : 'Calibration engine ready to adapt risk & targets automatically.')}
          </div>

          {serverLogs.length > 0 && (
            <button
              type="button"
              onClick={() => setLogsExpanded((v) => !v)}
              className="inline-flex items-center gap-1 text-[10px] text-cyan-300 hover:text-cyan-200 shrink-0 cursor-pointer"
            >
              <span>
                {lang === 'ar'
                  ? `سجل السيرفر (${serverLogs.length})`
                  : `Cloud Log (${serverLogs.length})`}
              </span>
              <ChevronDown
                className={`w-3 h-3 transition-transform ${logsExpanded ? 'rotate-180' : ''}`}
              />
            </button>
          )}
        </div>

        {notes.length > 1 && (
          <div className="text-[10px] text-slate-400">
            {notes.slice(1, 3).join(' · ')}
          </div>
        )}

        {logsExpanded && serverLogs.length > 0 && (
          <div className="pt-2 mt-1.5 border-t border-white/[0.06] space-y-1 max-h-36 overflow-y-auto font-mono-num text-[10px]">
            {serverLogs.slice(0, 8).map((item) => (
              <div key={item.id} className="flex items-start justify-between gap-2 text-slate-300">
                <span className="truncate">
                  {lang === 'ar' ? item.textAr : item.textEn}
                </span>
                <span className="text-slate-500 shrink-0">
                  {new Date(item.time).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
