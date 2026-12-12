import { useMemo, useState } from 'react';
import type { Candle, InceptionArchive, Lang, MarketMode } from '../types/market';
import { formatCompactUsd, formatPrice, tDict } from '../lib/i18n';
import { runHistoricalBacktest } from '../lib/quantEngine';

interface InceptionBacktestViewProps {
  archive: InceptionArchive | null;
  activeCandles: Candle[];
  symbol: string;
  lang: Lang;
  loading: boolean;
}

export function InceptionBacktestView({
  archive,
  activeCandles,
  symbol,
  lang,
  loading,
}: InceptionBacktestViewProps) {
  const t = tDict(lang);
  const [logScale, setLogScale] = useState(true);
  const [datasetScope, setDatasetScope] = useState<'weekly_inception' | 'active_tf'>('weekly_inception');
  const [initialCapital, setInitialCapital] = useState(25000);
  const [btMode, setBtMode] = useState<MarketMode>('FUTURES');
  const [maxLevCap, setMaxLevCap] = useState(15);
  const [minConviction, setMinConviction] = useState(72);
  const [allowShorts, setAllowShorts] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const btCandles = useMemo(() => {
    if (datasetScope === 'weekly_inception' && archive && archive.weekly.length >= 70) {
      return archive.weekly;
    }
    return activeCandles;
  }, [datasetScope, archive, activeCandles]);

  const backtest = useMemo(() => {
    return runHistoricalBacktest(btCandles, {
      initialCapital,
      mode: btMode,
      maxLeverageCap: btMode === 'SPOT' ? 1 : maxLevCap,
      minConviction,
      allowShorts,
    });
  }, [btCandles, initialCapital, btMode, maxLevCap, minConviction, allowShorts]);

  // Build Inception SVG path
  const inceptionPath = useMemo(() => {
    if (!archive || archive.monthly.length < 2) return null;
    const data = archive.monthly;
    const w = 900;
    const h = 230;
    const padX = 12;
    const padY = 18;
    const vals = data.map((c) => (logScale ? Math.log10(Math.max(c.close, 0.0001)) : c.close));
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV || 1;

    const coords = data.map((c, idx) => {
      const x = padX + (idx / (data.length - 1)) * (w - padX * 2);
      const y = h - padY - ((vals[idx] - minV) / span) * (h - padY * 2);
      return { x, y, candle: c };
    });

    const line = coords.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const area = `${line} L${coords[coords.length - 1].x.toFixed(1)},${h - padY} L${coords[0].x.toFixed(1)},${h - padY} Z`;
    return { w, h, coords, line, area };
  }, [archive, logScale]);

  // Build Backtest Equity vs Buy-Hold SVG paths
  const equityChart = useMemo(() => {
    const curve = backtest.equityCurve;
    if (curve.length < 2) return null;
    const w = 900;
    const h = 210;
    const padX = 12;
    const padY = 16;
    const allVals = curve.flatMap((p) => [p.equity, p.benchmark]);
    const minV = Math.min(...allVals);
    const maxV = Math.max(...allVals);
    const span = maxV - minV || 1;

    const toPt = (idx: number, val: number) => {
      const x = padX + (idx / (curve.length - 1)) * (w - padX * 2);
      const y = h - padY - ((val - minV) / span) * (h - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    };

    const stratLine = curve.map((p, i) => `${i === 0 ? 'M' : 'L'}${toPt(i, p.equity)}`).join(' ');
    const benchLine = curve.map((p, i) => `${i === 0 ? 'M' : 'L'}${toPt(i, p.benchmark)}`).join(' ');
    return { w, h, stratLine, benchLine, minV, maxV };
  }, [backtest.equityCurve]);

  const hoveredMonth =
    hoverIdx !== null && inceptionPath?.coords[hoverIdx] ? inceptionPath.coords[hoverIdx] : null;

  return (
    <div className="space-y-5">
      {/* Header summary strip */}
      <div className="obsidian-surface overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">{t.inceptionTitle}</h2>
            <p className="text-xs text-slate-400 mt-1">{t.inceptionSubtitle}</p>
          </div>
          <div className="flex items-center gap-1 bg-[#07090E] p-0.5 rounded border border-slate-800">
            <button
              type="button"
              onClick={() => setLogScale(true)}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                logScale ? 'bg-slate-800 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Log Scale
            </button>
            <button
              type="button"
              onClick={() => setLogScale(false)}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                !logScale ? 'bg-slate-800 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Linear
            </button>
          </div>
        </div>

        {/* 4-Column Inception KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-800/80">
          <div className="p-4">
            <div className="text-xs text-slate-400">{t.sinceYear}</div>
            <div className="text-2xl font-mono-num font-semibold text-slate-100 mt-1">
              {archive ? archive.inceptionYear : '—'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 font-mono-num">{symbol}</div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-400">{t.athLabel}</div>
            <div className="text-2xl font-mono-num font-semibold text-emerald-400 mt-1">
              {archive ? `$${formatPrice(archive.allTimeHigh)}` : '—'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {lang === 'ar' ? 'أعلى قمة تاريخية مسجلة' : 'Historical peak price'}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-400">{t.atlLabel}</div>
            <div className="text-2xl font-mono-num font-semibold text-amber-400 mt-1">
              {archive ? `$${formatPrice(archive.allTimeLow)}` : '—'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {lang === 'ar' ? 'قاع الدورة التاريخي' : 'Inception cycle floor'}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-400">{t.monthsAnalyzed}</div>
            <div className="text-2xl font-mono-num font-semibold text-cyan-400 mt-1">
              {archive ? `${archive.totalMonthsAnalyzed}M / ${archive.totalWeeksAnalyzed}W` : '—'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {symbol === 'BTCUSDT'
                ? lang === 'ar'
                  ? 'أرشيف النشأة 2010 + المنصة الحية'
                  : '2010 Genesis + Live Exchange'
                : lang === 'ar'
                  ? 'كامل سجل الإدراج الحي'
                  : 'Full exchange listing archive'}
            </div>
          </div>
        </div>

        {/* Full-History Logarithmic Trajectory SVG */}
        <div className="p-5 border-t border-slate-800/80 bg-[#07090E] terminal-grid-bg">
          <div className="flex items-center justify-between mb-2 text-xs font-mono-num">
            <span className="text-slate-400">
              {symbol} · {logScale ? 'Log10 Power-Law Trajectory' : 'Linear Price Trajectory'}
            </span>
            {hoveredMonth ? (
              <span className="text-cyan-300">
                {new Date(hoveredMonth.candle.time * 1000).toISOString().slice(0, 7)} · Close: $
                {formatPrice(hoveredMonth.candle.close)} · High: ${formatPrice(hoveredMonth.candle.high)}
              </span>
            ) : (
              <span className="text-slate-500">
                {lang === 'ar' ? 'مرر المؤشر لفحص كل شهر تاريخي' : 'Hover chart to inspect historical months'}
              </span>
            )}
          </div>

          {loading && !inceptionPath ? (
            <div className="h-[230px] flex items-center justify-center text-xs text-slate-500 font-mono-num">
              {lang === 'ar' ? 'جارٍ تجميع بيانات النشأة التاريخية...' : 'Compiling historical inception dataset...'}
            </div>
          ) : inceptionPath ? (
            <svg
              viewBox={`0 0 ${inceptionPath.w} ${inceptionPath.h}`}
              className="w-full h-[230px] cursor-crosshair"
              onMouseLeave={() => setHoverIdx(null)}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = (e.clientX - rect.left) / rect.width;
                const idx = Math.min(
                  inceptionPath.coords.length - 1,
                  Math.max(0, Math.round(ratio * (inceptionPath.coords.length - 1)))
                );
                setHoverIdx(idx);
              }}
            >
              <defs>
                <linearGradient id="inceptionGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#06B6D4" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              <path d={inceptionPath.area} fill="url(#inceptionGrad)" />
              <path d={inceptionPath.line} fill="none" stroke="#06B6D4" strokeWidth={1.75} />
              {hoveredMonth && (
                <>
                  <line
                    x1={hoveredMonth.x}
                    y1={10}
                    x2={hoveredMonth.x}
                    y2={inceptionPath.h - 10}
                    stroke="#38BDF8"
                    strokeDasharray="3 3"
                    strokeWidth={1}
                  />
                  <circle
                    cx={hoveredMonth.x}
                    cy={hoveredMonth.y}
                    r={4}
                    fill="#06B6D4"
                    stroke="#07090E"
                    strokeWidth={1.5}
                  />
                </>
              )}
            </svg>
          ) : null}
        </div>
      </div>

      {/* 12-Month Seasonality Heatmap Matrix */}
      {archive && (
        <div className="obsidian-surface p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-100">{t.seasonalityTitle}</h3>
            <span className="text-xs font-mono-num text-slate-400">
              {archive.inceptionYear} – {new Date().getUTCFullYear()}
            </span>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-12 gap-1.5">
            {archive.seasonality.map((m) => {
              const intensity = Math.min(1, Math.abs(m.avgReturnPct) / 25);
              const bgStyle =
                m.avgReturnPct >= 0
                  ? `rgba(16, 185, 129, ${(0.08 + intensity * 0.28).toFixed(2)})`
                  : `rgba(239, 68, 68, ${(0.08 + intensity * 0.28).toFixed(2)})`;
              return (
                <div
                  key={m.monthIndex}
                  className="p-3 border border-slate-800/70 flex flex-col justify-between"
                  style={{ backgroundColor: bgStyle }}
                >
                  <div className="text-[11px] text-slate-300 font-medium">
                    {t.monthsShort[m.monthIndex]}
                  </div>
                  <div
                    className={`text-sm font-mono-num font-semibold mt-2 ${
                      m.avgReturnPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {m.avgReturnPct >= 0 ? '+' : ''}
                    {m.avgReturnPct.toFixed(1)}%
                  </div>
                  <div className="text-[10px] font-mono-num text-slate-400 mt-1">
                    WR {m.winRatePct.toFixed(0)}% · n={m.samples}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Walk-Forward Quantitative Backtester */}
      <div className="obsidian-surface overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-100">{t.backtestTitle}</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {lang === 'ar'
                ? 'اختبار حقيقي متسلسل على الشموع التاريخية مع احتساب العمولات والتصفية والرافعة المشروطة باليقين'
                : 'Sequential simulation on real historical klines including taker fees, liquidation checks, and conviction-gated leverage'}
            </p>
          </div>
          <div className="flex items-center gap-1 bg-[#07090E] p-0.5 rounded border border-slate-800">
            <button
              type="button"
              onClick={() => setDatasetScope('weekly_inception')}
              className={`px-3 py-1 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                datasetScope === 'weekly_inception'
                  ? 'bg-slate-800 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {lang === 'ar' ? 'الأسبوعي منذ الإدراج' : 'Weekly Since Listing'}
            </button>
            <button
              type="button"
              onClick={() => setDatasetScope('active_tf')}
              className={`px-3 py-1 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                datasetScope === 'active_tf'
                  ? 'bg-slate-800 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {lang === 'ar' ? 'الفريم النشط الحالي' : 'Active Timeframe'}
            </button>
          </div>
        </div>

        {/* Parameter Control Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 p-5 border-b border-slate-800/80 bg-[#090D14]">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1.5">{t.initialCapital} (USDT)</label>
            <input
              type="number"
              min={10}
              max={10000000}
              step={10}
              value={initialCapital}
              onChange={(e) => setInitialCapital(Math.max(10, Number(e.target.value) || 10))}
              className="w-full bg-[#07090E] border border-slate-800 px-3 py-2 text-xs font-mono-num text-slate-100 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1.5">
              {lang === 'ar' ? 'نوع السوق' : 'Execution Market'}
            </label>
            <div className="grid grid-cols-2 gap-1 bg-[#07090E] p-0.5 border border-slate-800">
              <button
                type="button"
                onClick={() => setBtMode('SPOT')}
                className={`py-1.5 text-xs font-medium cursor-pointer ${
                  btMode === 'SPOT' ? 'bg-slate-800 text-cyan-300' : 'text-slate-400'
                }`}
              >
                {t.spot} (1x)
              </button>
              <button
                type="button"
                onClick={() => setBtMode('FUTURES')}
                className={`py-1.5 text-xs font-medium cursor-pointer ${
                  btMode === 'FUTURES' ? 'bg-slate-800 text-cyan-300' : 'text-slate-400'
                }`}
              >
                {t.futures}
              </button>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-[11px] text-slate-400 mb-1.5">
              <span>{t.maxLevCap}</span>
              <span className="font-mono-num text-cyan-400">{btMode === 'SPOT' ? '1x' : `${maxLevCap}x`}</span>
            </div>
            <input
              type="range"
              min={2}
              max={50}
              disabled={btMode === 'SPOT'}
              value={maxLevCap}
              onChange={(e) => setMaxLevCap(Number(e.target.value))}
              className="w-full accent-cyan-500 cursor-pointer disabled:opacity-40"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px] text-slate-400 mb-1.5">
              <span>{t.minConviction}</span>
              <span className="font-mono-num text-cyan-400">{minConviction}%</span>
            </div>
            <input
              type="range"
              min={55}
              max={90}
              value={minConviction}
              onChange={(e) => setMinConviction(Number(e.target.value))}
              className="w-full accent-cyan-500 cursor-pointer"
            />
          </div>

          <div className="flex items-end">
            <button
              type="button"
              onClick={() => setAllowShorts((v) => !v)}
              disabled={btMode === 'SPOT'}
              className={`w-full py-2 px-3 text-xs font-medium border transition-colors cursor-pointer disabled:opacity-40 ${
                allowShorts && btMode === 'FUTURES'
                  ? 'border-cyan-500/60 bg-cyan-500/10 text-cyan-300'
                  : 'border-slate-800 bg-[#07090E] text-slate-400'
              }`}
            >
              {t.allowShorts}: {allowShorts && btMode === 'FUTURES' ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>

        {/* Backtest Performance Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 divide-x divide-x-reverse divide-slate-800/80 border-b border-slate-800/80 font-mono-num">
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">{t.finalEquity}</div>
            <div className="text-base font-semibold text-slate-100 mt-1">
              {formatCompactUsd(backtest.finalEquity)}
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">{t.totalReturn}</div>
            <div
              className={`text-base font-semibold mt-1 ${
                backtest.totalReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {backtest.totalReturnPct >= 0 ? '+' : ''}
              {backtest.totalReturnPct}%
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">{t.buyHold}</div>
            <div className="text-base font-semibold text-slate-300 mt-1">
              {backtest.buyHoldReturnPct >= 0 ? '+' : ''}
              {backtest.buyHoldReturnPct}%
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">{t.alphaEdge}</div>
            <div
              className={`text-base font-semibold mt-1 ${
                backtest.alphaPct >= 0 ? 'text-cyan-400' : 'text-amber-400'
              }`}
            >
              {backtest.alphaPct >= 0 ? '+' : ''}
              {backtest.alphaPct}%
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">{t.winRate}</div>
            <div className="text-base font-semibold text-slate-100 mt-1">{backtest.winRatePct}%</div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">{t.maxDrawdown}</div>
            <div className="text-base font-semibold text-rose-400 mt-1">-{backtest.maxDrawdownPct}%</div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">{t.profitFactor}</div>
            <div className="text-base font-semibold text-emerald-400 mt-1">{backtest.profitFactor}</div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-400">{t.liquidations}</div>
            <div
              className={`text-base font-semibold mt-1 ${
                backtest.liquidations === 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {backtest.liquidations}
            </div>
          </div>
        </div>

        {/* Dual Equity Curve Chart */}
        {equityChart && (
          <div className="p-5 border-b border-slate-800/80 bg-[#07090E]">
            <div className="flex items-center justify-between mb-2 text-xs font-mono-num">
              <div className="flex items-center gap-5">
                <span className="text-cyan-400">
                  — {lang === 'ar' ? 'منحنى الاستراتيجية الكمية' : 'Quant Strategy Equity'}
                </span>
                <span className="text-slate-500">
                  -- {lang === 'ar' ? 'الشراء والاحتفاظ (Buy & Hold)' : 'Buy & Hold Benchmark'}
                </span>
              </div>
              <span className="text-slate-400">
                Sharpe {backtest.sharpeRatio} · {backtest.totalTrades}{' '}
                {lang === 'ar' ? 'صفقة' : 'trades'} · Avg {backtest.avgLeverage}x
              </span>
            </div>
            <svg viewBox={`0 0 ${equityChart.w} ${equityChart.h}`} className="w-full h-[210px]">
              <path
                d={equityChart.benchLine}
                fill="none"
                stroke="#475569"
                strokeWidth={1.25}
                strokeDasharray="4 4"
              />
              <path d={equityChart.stratLine} fill="none" stroke="#06B6D4" strokeWidth={2} />
            </svg>
          </div>
        )}

        {/* Historical Trade Ledger */}
        <div className="overflow-x-auto max-h-[300px] overflow-y-auto">
          <table className="w-full text-xs font-mono-num">
            <thead className="bg-[#090D14] text-slate-400 sticky top-0 border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-4 text-start">#</th>
                <th className="py-2.5 px-4 text-start">{lang === 'ar' ? 'الاتجاه' : 'Side'}</th>
                <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'الرافعة' : 'Lev'}</th>
                <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'اليقين' : 'Conv'}</th>
                <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'الدخول' : 'Entry'}</th>
                <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'الخروج' : 'Exit'}</th>
                <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'الربح/الخسارة' : 'Net PnL'}</th>
                <th className="py-2.5 px-4 text-end">{lang === 'ar' ? 'السبب' : 'Exit Type'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {backtest.trades.slice(0, 40).map((tr) => (
                <tr key={tr.id} className="hover:bg-slate-800/30">
                  <td className="py-2 px-4 text-slate-500">{tr.id}</td>
                  <td
                    className={`py-2 px-4 font-semibold ${
                      tr.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {tr.side} · {tr.mode}
                  </td>
                  <td className="py-2 px-4 text-end text-cyan-300">{tr.leverage}x</td>
                  <td className="py-2 px-4 text-end text-slate-300">{tr.conviction}%</td>
                  <td className="py-2 px-4 text-end text-slate-200">${formatPrice(tr.entryPrice)}</td>
                  <td className="py-2 px-4 text-end text-slate-200">${formatPrice(tr.exitPrice)}</td>
                  <td
                    className={`py-2 px-4 text-end font-semibold ${
                      tr.pnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {tr.pnlUsd >= 0 ? '+' : ''}
                    ${tr.pnlUsd.toFixed(0)} ({tr.returnPct >= 0 ? '+' : ''}
                    {tr.returnPct.toFixed(1)}%)
                  </td>
                  <td className="py-2 px-4 text-end text-slate-400">{tr.exitReason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
