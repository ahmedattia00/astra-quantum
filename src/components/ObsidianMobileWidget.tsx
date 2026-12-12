import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  LayoutGrid,
  Orbit,
  Pause,
  PictureInPicture2,
  Play,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { Lang, TickerItem, VaultPosition } from '../types/market';
import { formatPrice } from '../lib/i18n';

interface ObsidianMobileWidgetProps {
  lang: Lang;
  totalEquityUsd: number;
  availableUsd: number;
  positions: VaultPosition[];
  tickers: TickerItem[];
  isRealMode: boolean;
  autoEnabled: boolean;
  onToggleAuto: () => void;
  onOpenFullObsidian: () => void;
  onExitToTerminal: () => void;
  onClosePosition: (id: string, reason: 'MANUAL_TP' | 'MANUAL_CLOSE') => void;
}

export function ObsidianMobileWidget({
  lang,
  totalEquityUsd,
  availableUsd,
  positions,
  tickers,
  isRealMode,
  autoEnabled,
  onToggleAuto,
  onOpenFullObsidian,
  onExitToTerminal,
  onClosePosition,
}: ObsidianMobileWidgetProps) {
  const pipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);
  const [pipActive, setPipActive] = useState(false);
  const [pipNote, setPipNote] = useState<string | null>(null);

  const tickerMap = useMemo(() => new Map(tickers.map((t) => [t.symbol, t])), [tickers]);
  const btcTicker = tickerMap.get('BTCUSDT');

  const liveRows = useMemo(() => {
    return positions.map((pos) => {
      const tk = tickerMap.get(pos.symbol);
      const livePrice = tk?.price && tk.price > 0 ? tk.price : pos.entryPrice;
      const pnl =
        pos.isRealExchange && typeof pos.unrealizedProfitUsd === 'number'
          ? pos.unrealizedProfitUsd
          : (() => {
              const rawPct =
                pos.side === 'LONG'
                  ? (livePrice - pos.entryPrice) / pos.entryPrice
                  : (pos.entryPrice - livePrice) / pos.entryPrice;
              return Math.max(-pos.marginUsd, rawPct * pos.notionalUsd);
            })();
      const roe = pos.marginUsd > 0 ? (pnl / pos.marginUsd) * 100 : 0;
      const span = Math.abs(pos.takeProfit - pos.stopLoss) || 1;
      const progress =
        pos.side === 'LONG'
          ? Math.min(100, Math.max(0, ((livePrice - pos.stopLoss) / span) * 100))
          : Math.min(100, Math.max(0, ((pos.stopLoss - livePrice) / span) * 100));
      return { pos, livePrice, pnl, roe, progress, tk };
    });
  }, [positions, tickerMap]);

  const totalFloatingPnl = useMemo(
    () => liveRows.reduce((sum, r) => sum + r.pnl, 0),
    [liveRows]
  );

  // Latest snapshot ref for live PiP stream rendering
  const snapRef = useRef({
    totalEquityUsd,
    availableUsd,
    totalFloatingPnl,
    isRealMode,
    autoEnabled,
    btcPrice: btcTicker?.price ?? 0,
    btcChange: btcTicker?.change24h ?? 0,
    rows: liveRows,
  });
  snapRef.current = {
    totalEquityUsd,
    availableUsd,
    totalFloatingPnl,
    isRealMode,
    autoEnabled,
    btcPrice: btcTicker?.price ?? 0,
    btcChange: btcTicker?.change24h ?? 0,
    rows: liveRows,
  };

  // Continuously draw live Obsidian Widget Canvas whenever PiP floating mini-window is active
  useEffect(() => {
    if (!pipActive) return;
    const canvas = pipCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let tick = 0;

    const drawFrame = () => {
      tick += 1;
      const W = canvas.width;
      const H = canvas.height;
      const s = snapRef.current;

      // Deep space obsidian gradient backdrop
      const grad = ctx.createRadialGradient(W * 0.5, H * 0.35, 10, W * 0.5, H * 0.5, W * 0.72);
      grad.addColorStop(0, '#0D1730');
      grad.addColorStop(0.6, '#060A16');
      grad.addColorStop(1, '#02040A');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      // Animated subtle starfield dots
      for (let i = 0; i < 24; i++) {
        const sx = ((i * 89 + tick * 0.18) % W);
        const sy = (i * 53) % H;
        const a = 0.25 + 0.35 * Math.sin(tick * 0.05 + i);
        ctx.fillStyle = `rgba(103, 232, 249, ${a})`;
        ctx.beginPath();
        ctx.arc(sx, sy, i % 4 === 0 ? 1.6 : 1, 0, Math.PI * 2);
        ctx.fill();
      }

      // Header row
      ctx.font = '700 15px "JetBrains Mono", monospace';
      ctx.fillStyle = '#67E8F9';
      ctx.fillText('ASTRAL OBSIDIAN LIVE', 20, 30);

      ctx.font = '600 12px "JetBrains Mono", monospace';
      ctx.fillStyle = s.isRealMode ? '#34D399' : '#38BDF8';
      ctx.fillText(s.isRealMode ? 'BINANCE REAL' : 'VIRTUAL LIVE', W - 125, 30);

      // Big live Balance + Floating PnL
      ctx.font = '700 40px "JetBrains Mono", monospace';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(`$${s.totalEquityUsd.toFixed(2)}`, 20, 86);

      const pnlPos = s.totalFloatingPnl >= 0;
      ctx.font = '700 22px "JetBrains Mono", monospace';
      ctx.fillStyle = pnlPos ? '#34D399' : '#FB7185';
      ctx.fillText(
        `${pnlPos ? '+' : '-'}$${Math.abs(s.totalFloatingPnl).toFixed(2)}`,
        20,
        118
      );

      if (s.btcPrice > 0) {
        ctx.font = '600 13px "JetBrains Mono", monospace';
        ctx.fillStyle = s.btcChange >= 0 ? '#5EEAD4' : '#FDA4AF';
        ctx.fillText(
          `BTC $${formatPrice(s.btcPrice)} (${s.btcChange >= 0 ? '+' : ''}${s.btcChange.toFixed(2)}%)`,
          W - 228,
          115
        );
      }

      // Divider
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(20, 136);
      ctx.lineTo(W - 20, 136);
      ctx.stroke();

      // Active positions rows (up to 3)
      if (s.rows.length === 0) {
        ctx.font = '500 14px "JetBrains Mono", monospace';
        ctx.fillStyle = '#94A3B8';
        ctx.fillText(
          s.autoEnabled ? 'AUTO SCANNER HUNTING LIVE SETUPS...' : 'NO OPEN POSITIONS · BOT PAUSED',
          20,
          178
        );
      } else {
        s.rows.slice(0, 3).forEach((row, idx) => {
          const y = 166 + idx * 34;
          const up = row.pnl >= 0;
          ctx.font = '700 15px "JetBrains Mono", monospace';
          ctx.fillStyle = '#F8FAFC';
          ctx.fillText(
            `${row.pos.symbol.replace('USDT', '')} ${row.pos.side} ${row.pos.leverage}x`,
            20,
            y
          );
          ctx.fillStyle = up ? '#34D399' : '#FB7185';
          ctx.fillText(
            `${up ? '+' : '-'}$${Math.abs(row.pnl).toFixed(2)} (${up ? '+' : ''}${row.roe.toFixed(1)}%)`,
            W - 185,
            y
          );
        });
      }

      rafId = window.requestAnimationFrame(drawFrame);
    };

    drawFrame();
    return () => window.cancelAnimationFrame(rafId);
  }, [pipActive]);

  const handleToggleFloatingPiP = async () => {
    setPipNote(null);
    const video = pipVideoRef.current;
    const canvas = pipCanvasRef.current;
    if (!video || !canvas) return;

    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        setPipActive(false);
        return;
      }

      if (!('pictureInPictureEnabled' in document) || !document.pictureInPictureEnabled) {
        setPipNote(
          lang === 'ar'
            ? 'النافذة العائمة (PiP) مدعومة على Android Chrome وكمبيوتر Chrome/Edge. على آيفون يمكنك تثبيت هذه الشاشة كاختصار مباشر على الشاشة الرئيسية.'
            : 'Floating PiP Widget is supported on Android Chrome & Desktop Chrome/Edge. On iPhone, add this Obsidian Widget page directly to your Home Screen.'
        );
        return;
      }

      setPipActive(true);
      const stream = canvas.captureStream(12);
      video.srcObject = stream;
      await video.play();
      await video.requestPictureInPicture();

      const onLeave = () => {
        setPipActive(false);
        video.removeEventListener('leavepictureinpicture', onLeave);
      };
      video.addEventListener('leavepictureinpicture', onLeave);
    } catch {
      setPipActive(false);
      setPipNote(
        lang === 'ar'
          ? 'تعذّر فتح الويدجت العائم في هذا المتصفح — يمكنك إبقاء شاشة ويدجت أوبسيدن هذه مثبتة مباشرة على شاشة موبايلك.'
          : 'Floating PiP is restricted in this browser — pin this Obsidian Widget view directly to your home screen.'
      );
    }
  };

  const isPositivePnl = totalFloatingPnl >= 0;

  return (
    <div className="fixed inset-0 z-40 flex flex-col items-center justify-between px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] overflow-y-auto bg-[#030611]/88 backdrop-blur-md">
      {/* Offscreen Canvas + Video strictly for Live Floating Picture-in-Picture Widget */}
      <canvas ref={pipCanvasRef} width={480} height={270} className="hidden" />
      <video ref={pipVideoRef} muted playsInline className="hidden" />

      {/* Clean Single-Row Widget Top Bar */}
      <div className="w-full max-w-md flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-cyan-300" />
          <span className="text-sm font-bold text-white tracking-tight">
            {lang === 'ar' ? 'ويدجت أوبسيدن الحي' : 'Obsidian Live Widget'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenFullObsidian}
            className="min-h-[40px] px-3 rounded-xl border border-cyan-400/35 bg-cyan-500/12 text-cyan-100 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Orbit className="w-3.5 h-3.5 text-cyan-300" />
            <span>{lang === 'ar' ? 'المجرة' : 'Cosmos'}</span>
          </button>
          <button
            type="button"
            onClick={onExitToTerminal}
            className="min-h-[40px] min-w-[40px] rounded-xl border border-white/12 bg-white/5 text-slate-200 flex items-center justify-center cursor-pointer"
            title={lang === 'ar' ? 'العودة للمنصة' : 'Back to Terminal'}
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Centerpiece Obsidian Live Balance & Positions Card */}
      <div className="w-full max-w-md my-auto py-4 space-y-3.5">
        <div className="rounded-3xl bg-gradient-to-b from-[#0A1328]/85 to-[#050914]/92 border border-cyan-400/25 p-5 shadow-[0_20px_60px_-20px_rgba(34,211,238,0.28)] space-y-4">
          <div className="flex items-center justify-between text-xs font-mono-num text-slate-400">
            <span className={isRealMode ? 'text-emerald-300 font-semibold' : 'text-cyan-300'}>
              {isRealMode ? 'Binance Mainnet' : 'Virtual Live'}
            </span>
            {btcTicker && (
              <span dir="ltr" className={btcTicker.change24h >= 0 ? 'text-teal-300' : 'text-rose-300'}>
                BTC ${formatPrice(btcTicker.price)} ({btcTicker.change24h >= 0 ? '+' : ''}
                {btcTicker.change24h.toFixed(1)}%)
              </span>
            )}
          </div>

          <div className="text-center py-2 space-y-1">
            <div className="text-[11px] text-slate-400">
              {lang === 'ar' ? 'إجمالي الرصيد الحي' : 'Live Total Equity'}
            </div>
            <div dir="ltr" className="text-4xl font-bold font-mono-num text-white tracking-tight">
              ${totalEquityUsd.toFixed(2)}
            </div>
            <div className="flex items-center justify-center gap-3 text-xs font-mono-num pt-1">
              <span className={isPositivePnl ? 'text-emerald-300 font-semibold' : 'text-rose-300 font-semibold'}>
                {lang === 'ar' ? 'العائم:' : 'PnL:'}{' '}
                <span dir="ltr">
                  {isPositivePnl ? '+' : '-'}${Math.abs(totalFloatingPnl).toFixed(2)}
                </span>
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className="text-slate-300">
                {lang === 'ar' ? 'المتاح:' : 'Free:'} <span dir="ltr">${availableUsd.toFixed(2)}</span>
              </span>
            </div>
          </div>

          {/* Floating PiP Home-Screen Mini-Widget Trigger + Bot Toggle */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleToggleFloatingPiP}
              className={`min-h-[44px] px-3 rounded-2xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-colors cursor-pointer ${
                pipActive
                  ? 'border-cyan-400 bg-cyan-400/25 text-white'
                  : 'border-cyan-400/35 bg-cyan-500/12 text-cyan-100 hover:bg-cyan-500/22'
              }`}
            >
              <PictureInPicture2 className="w-4 h-4 text-cyan-300 shrink-0" />
              <span className="truncate">
                {pipActive
                  ? lang === 'ar'
                    ? 'إغلاق العائم'
                    : 'Close PiP'
                  : lang === 'ar'
                    ? 'ويدجت عائم'
                    : 'Floating PiP'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleAuto}
              className={`min-h-[44px] px-3 rounded-2xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-colors cursor-pointer ${
                autoEnabled
                  ? 'border-emerald-400/45 bg-emerald-500/18 text-emerald-200'
                  : 'border-white/15 bg-white/8 text-white'
              }`}
            >
              {autoEnabled ? <Pause className="w-4 h-4 shrink-0" /> : <Play className="w-4 h-4 shrink-0" />}
              <span className="truncate">
                {autoEnabled
                  ? lang === 'ar'
                    ? 'البوت نشط'
                    : 'Bot Active'
                  : lang === 'ar'
                    ? 'تشغيل البوت'
                    : 'Start Bot'}
              </span>
            </button>
          </div>

          {pipNote && (
            <p className="text-[11px] text-amber-200/90 leading-relaxed bg-amber-500/10 border border-amber-400/25 rounded-xl px-3 py-2">
              {pipNote}
            </p>
          )}
        </div>

        {/* Glanceable Active Positions List */}
        <div className="space-y-2">
          {liveRows.length === 0 ? (
            <div className="rounded-2xl bg-[#070C1A]/80 border border-white/10 px-4 py-3.5 text-center text-xs text-slate-400">
              {lang === 'ar'
                ? 'لا توجد صفقات مفتوحة حالياً — المحرك يراقب فرص الاختراق وهدف D'
                : 'No active trades — scanner monitoring breakout & Harmonic D setups'}
            </div>
          ) : (
            liveRows.map(({ pos, livePrice, pnl, roe, progress, tk }) => {
              const up = pnl >= 0;
              const isLong = pos.side === 'LONG';
              const beSecured =
                pos.stopLoss > 0 &&
                (isLong ? pos.stopLoss >= pos.entryPrice * 0.9999 : pos.stopLoss <= pos.entryPrice * 1.0001);
              return (
                <div
                  key={pos.id}
                  className="rounded-2xl bg-[#070C1A]/85 border border-white/12 px-4 py-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 font-mono-num">
                    <div className="flex items-center gap-2 min-w-0">
                      {tk?.logoUrl && (
                        <img
                          src={tk.logoUrl}
                          alt={pos.symbol}
                          className="w-6 h-6 rounded-full shrink-0 bg-white/10"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-sm font-bold text-white">
                          <span>{pos.symbol.replace('USDT', '')}</span>
                          <span className={`text-[11px] flex items-center ${isLong ? 'text-emerald-300' : 'text-rose-300'}`}>
                            {isLong ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                            {pos.leverage}x
                          </span>
                        </div>
                        <div dir="ltr" className="text-[10px] text-slate-400 text-start">
                          ${formatPrice(pos.entryPrice)} → ${formatPrice(livePrice)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div dir="ltr" className="text-end">
                        <div className={`text-sm font-bold ${up ? 'text-emerald-300' : 'text-rose-300'}`}>
                          {up ? '+' : '-'}${Math.abs(pnl).toFixed(2)}
                        </div>
                        <div className={`text-[10px] ${up ? 'text-emerald-300/80' : 'text-rose-300/80'}`}>
                          {up ? '+' : ''}
                          {roe.toFixed(1)}%
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onClosePosition(pos.id, up ? 'MANUAL_TP' : 'MANUAL_CLOSE')}
                        className="min-w-[36px] min-h-[36px] rounded-xl bg-white/8 hover:bg-emerald-400 hover:text-slate-950 text-slate-200 flex items-center justify-center cursor-pointer"
                        aria-label="Close position"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div dir="ltr" className="flex items-center justify-between text-[10px] font-mono-num">
                    <span className={beSecured ? 'text-teal-300 flex items-center gap-1' : 'text-rose-300/85'}>
                      {beSecured && <ShieldCheck className="w-3 h-3" />}
                      {beSecured ? 'BE SL' : 'SL'} ${formatPrice(pos.stopLoss)}
                    </span>
                    <span className="text-emerald-300/90">TP ${formatPrice(pos.takeProfit)}</span>
                  </div>
                  <div className="h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${up ? 'bg-emerald-400' : 'bg-rose-400'}`}
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Subtle Home-Screen Pin Tip */}
      <div className="w-full max-w-md text-center text-[11px] text-slate-400">
        {lang === 'ar'
          ? 'يمكنك تثبيت هذه الصفحة مباشرة على شاشة موبايلك للوصول الفوري لويدجت أوبسيدن.'
          : 'Add this page to your Home Screen for one-tap Obsidian Widget access.'}
      </div>
    </div>
  );
}
