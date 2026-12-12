import { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2, Play, Square, X } from 'lucide-react';
import type { Lang, QuantAnalysis, TickerItem, VaultClosedTrade, VaultPosition } from '../types/market';
import { formatPrice } from '../lib/i18n';

interface ParticleConstellationHUDProps {
  lang: Lang;
  ticker: TickerItem;
  tickers: TickerItem[];
  analysis: QuantAnalysis | null;
  positions: VaultPosition[];
  closedTrades: VaultClosedTrade[];
  balanceUsd: number;
  autoEnabled: boolean;
  executionTarget: 'PAPER' | 'BINANCE';
  onSelectSymbol: (sym: string) => void;
  onClosePosition: (id: string, reason?: string) => void;
  onToggleAuto: () => void;
}

type ChannelKey = 'positions' | 'price' | 'target';

interface DotParticle {
  x: number;
  y: number;
  tx: number;
  ty: number;
  vx: number;
  vy: number;
  size: number;
  baseAlpha: number;
  hue: 'white' | 'indigo' | 'accent';
  twinkleOffset: number;
  isAmbient: boolean;
  orbitAngle: number;
  orbitRadius: number;
  orbitSpeed: number;
}

function formatCompactMoney(val: number): string {
  const sign = val >= 0 ? '+' : '-';
  const abs = Math.abs(val);
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}K`;
  if (abs >= 100) return `${sign}$${abs.toFixed(0)}`;
  return `${sign}$${abs.toFixed(2)}`;
}

function formatMatrixPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '---';
  if (price >= 100000) return `${(price / 1000).toFixed(0)}K`;
  if (price >= 10000) return `${(price / 1000).toFixed(1)}K`;
  if (price >= 1000) return price.toFixed(0);
  if (price >= 100) return price.toFixed(1);
  if (price >= 1) return price.toFixed(2);
  return price.toFixed(3);
}

function sampleGlyphPoints(
  text: string,
  width: number,
  height: number
): Array<{ x: number; y: number }> {
  const off = document.createElement('canvas');
  off.width = width;
  off.height = height;
  const ctx = off.getContext('2d');
  if (!ctx) return [];

  ctx.clearRect(0, 0, width, height);
  const len = text.length;
  const baseScale =
    len <= 3 ? 0.58 : len <= 5 ? 0.45 : len <= 6 ? 0.37 : 0.31;
  const fontSize = Math.floor(Math.min(height * baseScale, (width / Math.max(3, len)) * 1.32));

  ctx.font = `800 ${fontSize}px "JetBrains Mono", "Plus Jakarta Sans", monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(text, width / 2, height * 0.5);

  const img = ctx.getImageData(0, 0, width, height).data;
  const pts: Array<{ x: number; y: number }> = [];
  const step = width > 500 ? 6 : len >= 6 ? 4 : 5;

  for (let y = 10; y < height - 10; y += step) {
    for (let x = 10; x < width - 10; x += step) {
      if (img[(y * width + x) * 4 + 3] > 120) {
        pts.push({ x, y });
      }
    }
  }
  return pts;
}

export function ParticleConstellationHUD({
  lang,
  ticker,
  tickers,
  analysis,
  positions,
  closedTrades,
  balanceUsd,
  autoEnabled,
  executionTarget,
  onSelectSymbol,
  onClosePosition,
  onToggleAuto,
}: ParticleConstellationHUDProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<DotParticle[]>([]);
  const [channel, setChannel] = useState<ChannelKey>('positions');
  const [focusedPosId, setFocusedPosId] = useState<string>('ALL');
  const [isFullscreen, setIsFullscreen] = useState(false);

  // ESC exits fullscreen smoothly
  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  // Reset focusedPosId if that position closed
  useEffect(() => {
    if (focusedPosId !== 'ALL' && !positions.some((p) => p.id === focusedPosId)) {
      setFocusedPosId('ALL');
    }
  }, [positions, focusedPosId]);

  const priceMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const tk of tickers) map.set(tk.symbol, tk.price);
    map.set(ticker.symbol, ticker.price);
    return map;
  }, [tickers, ticker]);

  // Enriched Live Positions with exact real-time PnL (100% synced from Binance Futures when real!)
  const livePositions = useMemo(() => {
    return positions.map((pos) => {
      const hasRealMark = pos.isRealExchange && typeof pos.markPrice === 'number' && pos.markPrice > 0;
      const mark = hasRealMark ? (pos.markPrice as number) : priceMap.get(pos.symbol) ?? pos.entryPrice;

      let netUsd: number;
      if (pos.isRealExchange && typeof pos.unrealizedProfitUsd === 'number') {
        netUsd = pos.unrealizedProfitUsd;
      } else {
        const rawPct =
          pos.side === 'LONG'
            ? (mark - pos.entryPrice) / pos.entryPrice
            : (pos.entryPrice - mark) / pos.entryPrice;
        const feeEst = pos.notionalUsd * (pos.mode === 'FUTURES' ? 0.001 : 0.002);
        const grossUsd = rawPct * pos.notionalUsd;
        netUsd = Math.max(-pos.marginUsd, grossUsd - feeEst);
      }
      const roePct = pos.marginUsd > 0 ? (netUsd / pos.marginUsd) * 100 : 0;

      const span = Math.abs(pos.takeProfit - pos.stopLoss) || 1;
      const progressPct = Math.max(
        0,
        Math.min(
          100,
          pos.side === 'LONG'
            ? ((mark - pos.stopLoss) / span) * 100
            : ((pos.stopLoss - mark) / span) * 100
        )
      );

      const trailingArmed =
        pos.side === 'LONG' ? pos.stopLoss > pos.entryPrice : pos.stopLoss < pos.entryPrice;

      return { pos, mark, netUsd, roePct, progressPct, trailingArmed };
    });
  }, [positions, priceMap]);

  const totalFloatingUsd = useMemo(
    () => livePositions.reduce((sum, item) => sum + item.netUsd, 0),
    [livePositions]
  );
  const totalMarginInUse = useMemo(
    () => livePositions.reduce((sum, item) => sum + item.pos.marginUsd, 0),
    [livePositions]
  );
  const totalFloatingRoe =
    totalMarginInUse > 0 ? (totalFloatingUsd / totalMarginInUse) * 100 : 0;

  const realizedPnlUsd = useMemo(
    () => closedTrades.reduce((sum, tr) => sum + tr.pnlUsd, 0),
    [closedTrades]
  );
  const winCount = useMemo(
    () => closedTrades.filter((tr) => tr.pnlUsd > 0).length,
    [closedTrades]
  );
  const winRate = closedTrades.length > 0 ? Math.round((winCount / closedTrades.length) * 100) : 0;

  // Build 100% REAL LIVE Constellation Readout
  const display = useMemo(() => {
    if (channel === 'positions' && livePositions.length > 0) {
      if (focusedPosId !== 'ALL') {
        const picked = livePositions.find((x) => x.pos.id === focusedPosId);
        if (picked) {
          return {
            glyph: formatCompactMoney(picked.netUsd),
            accentRgb: picked.netUsd >= 0 ? '52, 211, 153' : '251, 113, 133',
            title: `${picked.pos.symbol.replace('USDT', '')} · ${picked.pos.side} ${picked.pos.leverage}x · ROE ${picked.roePct >= 0 ? '+' : ''}${picked.roePct.toFixed(1)}%`,
            subtitle:
              lang === 'ar'
                ? `دخول $${formatPrice(picked.pos.entryPrice)} ← حي $${formatPrice(picked.mark)} · هدف $${formatPrice(picked.pos.takeProfit)}`
                : `Entry $${formatPrice(picked.pos.entryPrice)} → Mark $${formatPrice(picked.mark)} · TP $${formatPrice(picked.pos.takeProfit)}`,
          };
        }
      }

      return {
        glyph: formatCompactMoney(totalFloatingUsd),
        accentRgb: totalFloatingUsd >= 0 ? '52, 211, 153' : '251, 113, 133',
        title:
          lang === 'ar'
            ? `${livePositions.length} صفقات حية مفتوحة · ROE ${totalFloatingRoe >= 0 ? '+' : ''}${totalFloatingRoe.toFixed(1)}%`
            : `${livePositions.length} Live Open Trades · ROE ${totalFloatingRoe >= 0 ? '+' : ''}${totalFloatingRoe.toFixed(1)}%`,
        subtitle:
          lang === 'ar'
            ? `هامش نشط $${totalMarginInUse.toFixed(0)} · ربح محقق ${realizedPnlUsd >= 0 ? '+' : ''}$${realizedPnlUsd.toFixed(2)}`
            : `Active Margin $${totalMarginInUse.toFixed(0)} · Realized ${realizedPnlUsd >= 0 ? '+' : ''}$${realizedPnlUsd.toFixed(2)}`,
      };
    }

    if (channel === 'target' && analysis) {
      const m = analysis.patterns.measuredMovePct;
      return {
        glyph: `${m >= 0 ? '+' : ''}${m.toFixed(1)}%`,
        accentRgb: analysis.patterns.patternBias === 'BEARISH' ? '251, 113, 133' : '52, 211, 153',
        title: lang === 'ar' ? analysis.patterns.patternNameAr : analysis.patterns.patternNameEn,
        subtitle:
          lang === 'ar'
            ? `هدف كلاسيكي $${formatPrice(analysis.patterns.breakoutTargetPrice)} · يقين ${analysis.conviction}%`
            : `Classical Target $${formatPrice(analysis.patterns.breakoutTargetPrice)} · Conviction ${analysis.conviction}%`,
      };
    }

    // Fallback when no open positions yet or Price channel selected
    return {
      glyph: formatMatrixPrice(ticker.price),
      accentRgb: ticker.change24h >= 0 ? '52, 211, 153' : '251, 113, 133',
      title: `${ticker.baseAsset}/USDT · $${formatPrice(ticker.price)}`,
      subtitle:
        lang === 'ar'
          ? `تغير 24س: ${ticker.change24h >= 0 ? '+' : ''}${ticker.change24h.toFixed(2)}% · ${autoEnabled ? 'المحرك يبحث عن دخول مؤكد' : 'اضغط تشغيل لفتح الصفقات'}`
          : `24h: ${ticker.change24h >= 0 ? '+' : ''}${ticker.change24h.toFixed(2)}% · ${autoEnabled ? 'Engine scanning confirmed entries' : 'Start engine to open trades'}`,
    };
  }, [
    channel,
    livePositions,
    focusedPosId,
    totalFloatingUsd,
    totalFloatingRoe,
    totalMarginInUse,
    realizedPnlUsd,
    analysis,
    ticker,
    lang,
    autoEnabled,
  ]);

  const accentRef = useRef(display.accentRgb);
  accentRef.current = display.accentRgb;

  const canvasDims = useMemo(
    () => (isFullscreen ? { width: 760, height: 270 } : { width: 340, height: 168 }),
    [isFullscreen]
  );

  // Re-sample particle targets whenever glyph or fullscreen canvas dimensions change
  useEffect(() => {
    const { width, height } = canvasDims;
    const glyphPts = sampleGlyphPoints(display.glyph, width, height);
    const totalCount = isFullscreen ? 1280 : 860;
    const cx = width / 2;
    const cy = height * 0.5;

    if (particlesRef.current.length !== totalCount) {
      const init: DotParticle[] = [];
      for (let i = 0; i < totalCount; i++) {
        const angle = (i / totalCount) * Math.PI * 2 * 10;
        const radius = (isFullscreen ? 115 : 52) + (i % 70) * (isFullscreen ? 3.2 : 1.75);
        const x = cx + Math.cos(angle) * radius;
        const y = cy + Math.sin(angle) * radius * 0.58;
        init.push({
          x,
          y,
          tx: x,
          ty: y,
          vx: 0,
          vy: 0,
          size: i % 5 === 0 ? (isFullscreen ? 2.1 : 1.65) : isFullscreen ? 1.45 : 1.2,
          baseAlpha: 0.35 + (i % 7) * 0.09,
          hue: i % 7 === 0 ? 'indigo' : i % 10 === 0 ? 'accent' : 'white',
          twinkleOffset: i * 0.37,
          isAmbient: true,
          orbitAngle: angle,
          orbitRadius: radius,
          orbitSpeed: (i % 2 === 0 ? 1 : -1) * (0.0012 + (i % 5) * 0.0004),
        });
      }
      particlesRef.current = init;
    }

    const particles = particlesRef.current;
    const glyphCount = Math.min(glyphPts.length, Math.floor(totalCount * 0.7));

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (i < glyphCount && glyphPts.length > 0) {
        const target = glyphPts[Math.floor((i / glyphCount) * glyphPts.length)];
        p.tx = target.x;
        p.ty = target.y;
        p.isAmbient = false;
      } else {
        const ringFrac = (i - glyphCount) / Math.max(1, particles.length - glyphCount);
        const angle = ringFrac * Math.PI * 2 * 7 + (i % 13) * 0.19;
        const radius =
          (isFullscreen ? 125 : 60) +
          Math.pow(((i * 19) % 100) / 100, 0.85) * (isFullscreen ? 235 : 112);
        p.orbitAngle = angle;
        p.orbitRadius = radius;
        p.isAmbient = true;
        p.tx = cx + Math.cos(angle) * radius;
        p.ty = cy + Math.sin(angle) * radius * 0.58;
      }
    }
  }, [display.glyph, canvasDims, isFullscreen]);

  // 60FPS Obsidian Particle Spring Physics & Top Rim Glow Renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { width, height } = canvasDims;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;

    let rafId = 0;
    let tick = 0;

    const render = () => {
      tick += 0.025;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      ctx.fillStyle = '#020307';
      ctx.fillRect(0, 0, width, height);

      // Video signature top-left cool indigo + top-right warm amber rim glow
      const leftGlow = ctx.createRadialGradient(width * 0.1, 0, 6, width * 0.1, 0, width * 0.45);
      leftGlow.addColorStop(0, 'rgba(67, 97, 238, 0.25)');
      leftGlow.addColorStop(1, 'rgba(2, 3, 7, 0)');
      ctx.fillStyle = leftGlow;
      ctx.fillRect(0, 0, width, height);

      const rightGlow = ctx.createRadialGradient(width * 0.9, 0, 6, width * 0.9, 0, width * 0.44);
      rightGlow.addColorStop(0, 'rgba(245, 130, 32, 0.22)');
      rightGlow.addColorStop(1, 'rgba(2, 3, 7, 0)');
      ctx.fillStyle = rightGlow;
      ctx.fillRect(0, 0, width, height);

      const cx = width / 2;
      const cy = height * 0.5;
      const accent = accentRef.current;

      for (const p of particlesRef.current) {
        if (p.isAmbient) {
          p.orbitAngle += p.orbitSpeed;
          const breathe = 1 + Math.sin(tick * 0.9 + p.twinkleOffset) * 0.045;
          p.tx = cx + Math.cos(p.orbitAngle) * p.orbitRadius * breathe;
          p.ty = cy + Math.sin(p.orbitAngle) * p.orbitRadius * 0.58 * breathe;
        }

        const dx = p.tx - p.x;
        const dy = p.ty - p.y;
        p.vx = (p.vx + dx * 0.095) * 0.74;
        p.vy = (p.vy + dy * 0.095) * 0.74;
        p.x += p.vx;
        p.y += p.vy;

        const twinkle = 0.68 + 0.32 * Math.sin(tick * 2.1 + p.twinkleOffset);
        const alpha = p.isAmbient
          ? p.baseAlpha * 0.5 * twinkle
          : Math.min(0.98, (p.baseAlpha + 0.25) * twinkle);

        if (p.hue === 'indigo') {
          ctx.fillStyle = `rgba(129, 140, 248, ${alpha.toFixed(3)})`;
        } else if (p.hue === 'accent') {
          ctx.fillStyle = `rgba(${accent}, ${alpha.toFixed(3)})`;
        } else {
          ctx.fillStyle = `rgba(236, 242, 255, ${alpha.toFixed(3)})`;
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.isAmbient ? p.size * 0.85 : p.size, 0, Math.PI * 2);
        ctx.fill();
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [canvasDims]);

  const channels: Array<{ key: ChannelKey; labelAr: string; labelEn: string }> = [
    { key: 'positions', labelAr: 'الصفقات', labelEn: 'Trades' },
    { key: 'price', labelAr: 'السعر', labelEn: 'Price' },
    { key: 'target', labelAr: 'الهدف', labelEn: 'Target' },
  ];

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-[#020307]/98 backdrop-blur-2xl p-4 lg:p-8 flex flex-col gap-5 overflow-y-auto'
          : 'obsidian-surface overflow-hidden p-2.5 flex flex-col gap-2.5'
      }
    >
      {/* Fullscreen Top Command Header */}
      {isFullscreen && (
        <div className="max-w-[1360px] w-full mx-auto flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5">
          <div>
            <h2 className="text-base lg:text-lg font-bold text-white">
              {lang === 'ar'
                ? 'داشبورد أوبسيديان للصفقات المفتوحة لايف'
                : 'Obsidian Live Open Positions Command Dashboard'}
            </h2>
            <div className="text-xs font-mono-num text-slate-400 mt-0.5 flex flex-wrap items-center gap-3">
              <span>
                {executionTarget === 'BINANCE'
                  ? lang === 'ar'
                    ? 'الوضع الحقيقي (باينانس)'
                    : 'REAL BINANCE'
                  : lang === 'ar'
                    ? 'الوضع الافتراضي الحي'
                    : 'LIVE VIRTUAL'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {lang === 'ar' ? 'المتاح:' : 'Free:'}{' '}
                <strong className="text-slate-100">${balanceUsd.toFixed(2)}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {lang === 'ar' ? 'الربح المحقق:' : 'Realized:'}{' '}
                <strong className={realizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {realizedPnlUsd >= 0 ? '+' : ''}${realizedPnlUsd.toFixed(2)}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {lang === 'ar' ? 'نسبة النجاح:' : 'Win Rate:'}{' '}
                <strong className="text-cyan-300">{winRate}%</strong>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleAuto}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                autoEnabled
                  ? 'bg-rose-500/15 border border-rose-500/40 text-rose-300'
                  : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
              }`}
            >
              {autoEnabled ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>
                {autoEnabled
                  ? lang === 'ar'
                    ? 'إيقاف البوت'
                    : 'Pause Bot'
                  : lang === 'ar'
                    ? 'تشغيل الأتمتة'
                    : 'Start Auto'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setIsFullscreen(false)}
              className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs text-white flex items-center gap-1.5 cursor-pointer"
              title={lang === 'ar' ? 'خروج من ملء الشاشة (ESC)' : 'Exit Fullscreen (ESC)'}
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'تصغير' : 'Exit'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Obsidian Particle Constellation Canvas Stage */}
      <div
        className={`relative rounded-xl overflow-hidden border border-white/[0.08] bg-[#020307] ${
          isFullscreen ? 'max-w-[1360px] w-full mx-auto' : ''
        }`}
      >
        <canvas
          ref={canvasRef}
          className={`w-full block ${isFullscreen ? 'h-[260px] lg:h-[300px]' : 'h-[164px]'}`}
          aria-label={display.title}
        />

        {/* Top HUD overlay inside Obsidian card */}
        <div className="absolute top-2 inset-x-2.5 flex items-center justify-between gap-2">
          <span className="text-[10px] font-mono-num uppercase tracking-wider text-slate-400">
            {livePositions.length > 0
              ? `${livePositions.length} ${lang === 'ar' ? 'مفتوحة' : 'OPEN'}`
              : `${ticker.baseAsset} · OBSIDIAN`}
          </span>

          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-0.5 bg-black/70 backdrop-blur-md rounded-md p-0.5 border border-white/10">
              {channels.map((ch) => (
                <button
                  key={ch.key}
                  type="button"
                  onClick={() => setChannel(ch.key)}
                  className={`px-1.5 py-0.5 rounded text-[10px] transition-colors cursor-pointer whitespace-nowrap ${
                    channel === ch.key
                      ? 'bg-white/15 text-white font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {lang === 'ar' ? ch.labelAr : ch.labelEn}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              className="p-1.5 rounded-md bg-black/70 hover:bg-white/15 border border-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer"
              title={
                isFullscreen
                  ? lang === 'ar'
                    ? 'تصغير الشاشة'
                    : 'Exit Fullscreen'
                  : lang === 'ar'
                    ? 'ملء الشاشة لداشبورد الصفقات'
                    : 'Fullscreen Positions Dashboard'
              }
              aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
            >
              {isFullscreen ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Video-inspired sleek obsidian caption capsule */}
      <div
        className={`rounded-xl bg-slate-950/35 border border-white/[0.1] px-3 py-2 flex items-center justify-between gap-2.5 ${
          isFullscreen ? 'max-w-[1360px] w-full mx-auto' : ''
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-5 h-5 rounded-md bg-white/[0.06] border border-white/10 flex items-center justify-center text-cyan-300 text-xs shrink-0"
            aria-hidden="true"
          >
            ✦
          </span>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">{display.title}</div>
            <div className="text-[10px] font-mono-num text-slate-400 truncate">
              {display.subtitle}
            </div>
          </div>
        </div>

        {livePositions.length === 0 && (
          <button
            type="button"
            onClick={onToggleAuto}
            className={`px-2.5 py-1 rounded-md text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              autoEnabled
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
            }`}
          >
            {autoEnabled
              ? lang === 'ar'
                ? 'البوت نشط'
                : 'Bot Active'
              : lang === 'ar'
                ? 'تشغيل'
                : 'Start'}
          </button>
        )}
      </div>

      {/* LIVE OPEN POSITIONS DASHBOARD INSIDE OBSIDIAN CARD */}
      <div
        className={`space-y-2 ${
          isFullscreen
            ? 'max-w-[1360px] w-full mx-auto'
            : 'max-h-[210px] overflow-y-auto pe-0.5'
        }`}
      >
        {livePositions.length > 0 && (
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setChannel('positions');
                  setFocusedPosId('ALL');
                }}
                className={`px-2 py-0.5 rounded text-[10px] font-mono-num cursor-pointer ${
                  focusedPosId === 'ALL'
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                    : 'bg-white/[0.04] text-slate-400 hover:text-slate-200 border border-white/[0.06]'
                }`}
              >
                {lang === 'ar' ? 'الكل' : 'ALL'} ({livePositions.length})
              </button>
              {livePositions.map(({ pos }) => (
                <button
                  key={pos.id}
                  type="button"
                  onClick={() => {
                    setChannel('positions');
                    setFocusedPosId(pos.id);
                    onSelectSymbol(pos.symbol);
                  }}
                  className={`px-2 py-0.5 rounded text-[10px] font-mono-num cursor-pointer ${
                    focusedPosId === pos.id
                      ? 'bg-white/15 text-white border border-white/25'
                      : 'bg-white/[0.04] text-slate-400 hover:text-slate-200 border border-white/[0.06]'
                  }`}
                >
                  {pos.symbol.replace('USDT', '')} {pos.leverage}x
                </button>
              ))}
            </div>
          </div>
        )}

        {livePositions.length === 0 ? (
          <div className="rounded-xl bg-slate-950/28 border border-white/[0.08] p-3 text-center text-[11px] text-slate-300">
            {lang === 'ar'
              ? 'لا توجد صفقات مفتوحة حالياً — عند تفعيل الأتمتة ستظهر كل صفقة حية هنا مع ربحها الفوري.'
              : 'No open trades yet — activate Auto Engine to monitor live positions and PnL here.'}
          </div>
        ) : (
          <div
            className={
              isFullscreen
                ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3'
                : 'space-y-1.5'
            }
          >
            {livePositions.map(({ pos, mark, netUsd, roePct, progressPct, trailingArmed }) => {
              const isWin = netUsd >= 0;
              const isFocused = focusedPosId === pos.id;
              return (
                <div
                  key={pos.id}
                  onClick={() => {
                    setChannel('positions');
                    setFocusedPosId(pos.id);
                    onSelectSymbol(pos.symbol);
                  }}
                  className={`rounded-xl border p-2.5 transition-colors cursor-pointer ${
                    isFocused
                      ? 'bg-cyan-500/10 border-cyan-400/45'
                      : 'bg-slate-950/30 border-white/[0.09] hover:border-white/20'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-mono-num">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-bold text-white">
                        {pos.symbol.replace('USDT', '')}
                      </span>
                      <span
                        className={`text-[10px] font-semibold ${
                          pos.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {pos.side} {pos.leverage}x
                      </span>
                      {pos.isRealExchange && (
                        <span className="text-[9px] text-emerald-300">
                          {pos.bracketProtected ? '● REAL TP/SL' : '● REAL'}
                        </span>
                      )}
                      {trailingArmed && !pos.isRealExchange && (
                        <span className="text-[9px] text-cyan-300">● TRAIL</span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="text-end">
                        <span
                          className={`font-bold ${
                            isWin ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {isWin ? '+' : ''}${netUsd.toFixed(2)}
                        </span>
                        <span
                          className={`ms-1 text-[10px] ${
                            isWin ? 'text-emerald-300/80' : 'text-rose-300/80'
                          }`}
                        >
                          ({isWin ? '+' : ''}
                          {roePct.toFixed(1)}%)
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onClosePosition(pos.id, isWin ? 'MANUAL_PROFIT_HARVEST' : 'MANUAL_CLOSE');
                        }}
                        className="p-1 rounded bg-white/[0.07] hover:bg-emerald-500 hover:text-slate-950 text-slate-300 transition-colors cursor-pointer"
                        title={
                          isWin
                            ? lang === 'ar'
                              ? 'جني الربح الآن'
                              : 'Take Profit Now'
                            : lang === 'ar'
                              ? 'إغلاق الصفقة'
                              : 'Close Trade'
                        }
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Live Price & SL-to-TP Progress Bar */}
                  <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono-num text-slate-500">
                    <span>
                      ${formatPrice(pos.entryPrice)} →{' '}
                      <strong className="text-slate-200">${formatPrice(mark)}</strong>
                    </span>
                    <span>TP ${formatPrice(pos.takeProfit)}</span>
                  </div>
                  <div className="mt-1 h-1 w-full bg-white/[0.08] rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        isWin ? 'bg-emerald-400' : 'bg-rose-400'
                      }`}
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
