import { useEffect, useRef, useState } from 'react';
import { Search, Sparkles } from 'lucide-react';
import type { FuturesMetrics, Lang, MarketMode, TickerItem, Timeframe } from '../types/market';
import { formatCompactUsd, formatPrice, tDict } from '../lib/i18n';

interface ObsidianKineticStripProps {
  lang: Lang;
  activeTicker: TickerItem;
  futures: FuturesMetrics | null;
  executionTarget: 'PAPER' | 'BINANCE';
  marketMode: MarketMode;
  interval: Timeframe;
  timeframes: Timeframe[];
  pairSearch: string;
  totalEquityUsd: number;
  floatingPnlUsd: number;
  conviction: number | null;
  onPairSearchChange: (val: string) => void;
  onPairSearchSubmit: (e: React.FormEvent) => void;
  onSelectExecutionTarget: (target: 'PAPER' | 'BINANCE') => void;
  onSelectMarketMode: (mode: MarketMode) => void;
  onSelectInterval: (tf: Timeframe) => void;
  onToggleLang: () => void;
  onOpenObsidianMode: () => void;
}

interface KineticParticle {
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
  tint: 'cyan' | 'indigo' | 'white' | 'emerald' | 'rose';
}

// 5x7 crisp dot-matrix glyph map for live obsidian particle digits
const GLYPHS: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '$': ['00100', '01111', '10100', '01110', '00101', '11110', '00100'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '%': ['11001', '11010', '00100', '01000', '10110', '00110', '00000'],
};

function buildGlyphPoints(text: string, width: number, height: number): Array<{ x: number; y: number }> {
  const clean = text.slice(0, 10);
  const charCount = clean.length;
  if (charCount === 0) return [];
  const stepX = Math.min(3.1, (width - 12) / (charCount * 6 - 1));
  const stepY = Math.min(3.3, (height - 10) / 7);
  const totalW = (charCount * 6 - 1) * stepX;
  const totalH = 7 * stepY;
  const startX = (width - totalW) / 2;
  const startY = (height - totalH) / 2;

  const pts: Array<{ x: number; y: number }> = [];
  for (let c = 0; c < charCount; c++) {
    const glyph = GLYPHS[clean[c]];
    if (!glyph) continue;
    for (let r = 0; r < 7; r++) {
      for (let col = 0; col < 5; col++) {
        if (glyph[r][col] === '1') {
          pts.push({
            x: startX + (c * 6 + col) * stepX,
            y: startY + r * stepY,
          });
        }
      }
    }
  }
  return pts;
}

export function ObsidianKineticStrip({
  lang,
  activeTicker,
  futures,
  executionTarget,
  marketMode,
  interval,
  timeframes,
  pairSearch,
  totalEquityUsd,
  floatingPnlUsd,
  conviction,
  onPairSearchChange,
  onPairSearchSubmit,
  onSelectExecutionTarget,
  onSelectMarketMode,
  onSelectInterval,
  onToggleLang,
  onOpenObsidianMode,
}: ObsidianKineticStripProps) {
  const t = tDict(lang);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const digitCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const prevPriceRef = useRef<number>(activeTicker.price);
  const pulseDirRef = useRef<'up' | 'down' | 'flat'>('flat');
  const shockwaveRef = useRef<number>(0);
  const [tickFlash, setTickFlash] = useState<'up' | 'down' | null>(null);

  // Trigger kinetic obsidian shockwave & directional flash on every live price tick
  useEffect(() => {
    const prev = prevPriceRef.current;
    const curr = activeTicker.price;
    if (prev > 0 && curr > 0 && curr !== prev) {
      const dir = curr > prev ? 'up' : 'down';
      pulseDirRef.current = dir;
      shockwaveRef.current = 1;
      setTickFlash(dir);
      const timer = window.setTimeout(() => setTickFlash(null), 650);
      prevPriceRef.current = curr;
      return () => window.clearTimeout(timer);
    }
    prevPriceRef.current = curr;
  }, [activeTicker.price]);

  // 60FPS Living Obsidian Particle Stream running across the telemetry ribbon
  useEffect(() => {
    const canvas = bgCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = canvas.parentElement?.clientWidth ?? 1100;
    let height = canvas.parentElement?.clientHeight ?? 62;

    const particles: KineticParticle[] = Array.from({ length: 92 }, (_, i) => {
      const hx = ((i * 73) % 100) / 100;
      const hy = ((i * 37) % 100) / 100;
      const tint: KineticParticle['tint'] =
        i % 5 === 0 ? 'cyan' : i % 7 === 0 ? 'indigo' : i % 11 === 0 ? 'emerald' : 'white';
      return {
        x: hx * width,
        y: hy * height,
        homeX: hx,
        homeY: hy,
        vx: (0.28 + (i % 5) * 0.14) * (i % 2 === 0 ? 1 : -1),
        vy: 0,
        size: i % 8 === 0 ? 1.9 : 1.15,
        phase: i * 0.55,
        tint,
      };
    });

    const syncSize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = parent.clientWidth || 1000;
      height = parent.clientHeight || 62;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    let rafId = 0;
    let frame = 0;

    const draw = () => {
      if (!reducedMotion) frame += 1;
      ctx.clearRect(0, 0, width, height);

      // Decay live tick shockwave smoothly
      const shock = shockwaveRef.current;
      if (shock > 0.005) {
        shockwaveRef.current *= 0.94;
      } else {
        shockwaveRef.current = 0;
      }

      // Directional kinetic shockwave sweep on live price ticks
      if (shock > 0.02) {
        const waveX = (1 - shock) * width;
        const grad = ctx.createRadialGradient(waveX, height * 0.5, 4, waveX, height * 0.5, 220);
        const rgb = pulseDirRef.current === 'down' ? '255, 46, 99' : '0, 245, 184';
        grad.addColorStop(0, `rgba(${rgb}, ${shock * 0.24})`);
        grad.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      // Flowing obsidian data constellation particles
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const speedBoost = 1 + shock * 2.8;
        if (!reducedMotion) {
          p.x += p.vx * speedBoost;
          if (p.x > width + 10) p.x = -10;
          if (p.x < -10) p.x = width + 10;
        }
        const waveY =
          p.homeY * height +
          Math.sin(frame * 0.032 + p.phase + p.x * 0.012) * (6 + shock * 7);
        p.y = waveY;

        const alpha = 0.28 + 0.35 * (0.5 + 0.5 * Math.sin(frame * 0.04 + p.phase)) + shock * 0.25;
        let rgb = '226, 232, 240';
        if (shock > 0.18) {
          rgb = pulseDirRef.current === 'down' ? '251, 113, 133' : '0, 245, 184';
        } else if (p.tint === 'cyan') {
          rgb = '56, 189, 248';
        } else if (p.tint === 'indigo') {
          rgb = '129, 140, 248';
        } else if (p.tint === 'emerald') {
          rgb = '52, 211, 153';
        }

        ctx.fillStyle = `rgba(${rgb}, ${Math.min(0.9, alpha)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size + shock * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Connect nearby luminous nodes along the top live stream
      ctx.lineWidth = 0.55;
      for (let i = 0; i < particles.length; i += 2) {
        for (let j = i + 2; j < Math.min(particles.length, i + 12); j += 2) {
          const dx = particles[i].x - particles[j].x;
          const dy = particles[i].y - particles[j].y;
          const dist = Math.hypot(dx, dy);
          if (dist < 62) {
            const lineAlpha = (1 - dist / 62) * (0.14 + shock * 0.14);
            ctx.strokeStyle =
              shock > 0.2
                ? pulseDirRef.current === 'down'
                  ? `rgba(255, 46, 99, ${lineAlpha})`
                  : `rgba(0, 245, 184, ${lineAlpha})`
                : `rgba(56, 189, 248, ${lineAlpha})`;
            ctx.beginPath();
            ctx.moveTo(particles[i].x, particles[i].y);
            ctx.lineTo(particles[j].x, particles[j].y);
            ctx.stroke();
          }
        }
      }

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  // Video-Signature Morphing Obsidian Dot-Matrix Live Price Readout!
  const priceString = `$${formatPrice(activeTicker.price)}`;
  const priceStringRef = useRef(priceString);
  priceStringRef.current = priceString;
  const isUpRef = useRef(activeTicker.change24h >= 0);
  isUpRef.current = activeTicker.change24h >= 0;

  useEffect(() => {
    const canvas = digitCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 186;
    const H = 34;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const POOL_SIZE = 185;
    const dots = Array.from({ length: POOL_SIZE }, (_, i) => ({
      x: W / 2 + Math.cos(i * 1.7) * 40,
      y: H / 2 + Math.sin(i * 1.3) * 14,
      tx: W / 2,
      ty: H / 2,
      active: false,
      phase: i * 0.4,
    }));

    let lastRenderedText = '';
    let rafId = 0;
    let tick = 0;

    const assignTargets = (text: string) => {
      const targets = buildGlyphPoints(text, W, H);
      for (let i = 0; i < POOL_SIZE; i++) {
        if (i < targets.length) {
          dots[i].tx = targets[i].x;
          dots[i].ty = targets[i].y;
          dots[i].active = true;
        } else {
          // Orbit gently around the perimeter like the reference video's obsidian halo!
          const angle = (i / POOL_SIZE) * Math.PI * 2;
          dots[i].tx = W * 0.5 + Math.cos(angle) * (W * 0.47);
          dots[i].ty = H * 0.5 + Math.sin(angle) * (H * 0.44);
          dots[i].active = false;
        }
      }
    };

    const draw = () => {
      tick += 1;
      if (priceStringRef.current !== lastRenderedText) {
        lastRenderedText = priceStringRef.current;
        assignTargets(lastRenderedText);
      }

      ctx.clearRect(0, 0, W, H);

      const isUp = isUpRef.current;
      const shock = shockwaveRef.current;
      const coreRgb =
        shock > 0.25
          ? pulseDirRef.current === 'down'
            ? '255, 86, 128'
            : '0, 255, 200'
          : isUp
            ? '103, 232, 249'
            : '253, 164, 175';

      for (let i = 0; i < POOL_SIZE; i++) {
        const d = dots[i];
        const ease = reducedMotion ? 1 : d.active ? 0.16 : 0.06;
        d.x += (d.tx - d.x) * ease;
        d.y += (d.ty - d.y) * ease;

        const jitter = d.active
          ? Math.sin(tick * 0.09 + d.phase) * (0.28 + shock * 0.85)
          : Math.sin(tick * 0.04 + d.phase) * 1.4;

        if (d.active) {
          ctx.fillStyle = `rgba(${coreRgb}, ${0.88 + 0.12 * Math.sin(tick * 0.1 + d.phase)})`;
          ctx.beginPath();
          ctx.arc(d.x, d.y + jitter, 1.32, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = `rgba(129, 140, 248, ${0.18 + 0.16 * Math.sin(tick * 0.06 + d.phase)})`;
          ctx.beginPath();
          ctx.arc(d.x + jitter, d.y, 0.85, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    draw();
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);

  return (
    <div className="px-3 lg:px-5 pt-2.5 lg:pt-3">
      <div className="relative obsidian-surface overflow-hidden px-3 lg:px-4 py-2 lg:py-2.5 flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-2 lg:gap-3">
        {/* Living Obsidian Kinetic Particle Stream Layer */}
        <canvas
          ref={bgCanvasRef}
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none opacity-85"
        />

        {/* Row 1: Pair Identity + Live Price + Quick Mobile Triggers */}
        <div className="relative z-10 flex items-center justify-between lg:justify-start gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm sm:text-base font-bold font-mono-num text-white tracking-tight whitespace-nowrap">
              {activeTicker.baseAsset}/USDT
            </span>

            {/* Video-Signature Morphing Obsidian Dot-Matrix Live Price (Tablet/Desktop) */}
            <div
              className={`hidden sm:flex items-center rounded-lg border px-1.5 py-0.5 transition-colors duration-300 ${
                tickFlash === 'up'
                  ? 'border-emerald-400/55 bg-emerald-500/10'
                  : tickFlash === 'down'
                    ? 'border-rose-400/55 bg-rose-500/10'
                    : 'border-cyan-400/25 bg-slate-950/35'
              }`}
              title={priceString}
            >
              <canvas ref={digitCanvasRef} aria-label={priceString} />
            </div>

            {/* Crisp Live Numeric Price on Mobile */}
            <span
              className={`sm:hidden text-base font-mono-num font-bold truncate ${
                tickFlash === 'up'
                  ? 'text-emerald-300 obsidian-tick-up'
                  : tickFlash === 'down'
                    ? 'text-rose-300 obsidian-tick-down'
                    : 'text-cyan-300'
              }`}
            >
              {priceString}
            </span>

            <span
              dir="ltr"
              className={`text-xs font-mono-num font-semibold whitespace-nowrap ${
                activeTicker.change24h >= 0 ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              {activeTicker.change24h >= 0 ? '+' : ''}
              {activeTicker.change24h.toFixed(2)}%
            </span>
          </div>

          {/* Mobile Compact Quick Triggers (Obsidian + Controls Drawer) */}
          <div className="flex lg:hidden items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenObsidianMode}
              className="min-h-[38px] px-2.5 rounded-lg text-[11px] font-semibold border border-cyan-400/45 bg-cyan-500/18 text-cyan-100 flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
              <span>{lang === 'ar' ? 'أوبسيدن' : 'Obsidian'}</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileToolsOpen((v) => !v)}
              className={`min-h-[38px] px-2.5 rounded-lg text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                mobileToolsOpen
                  ? 'border-cyan-400/50 bg-cyan-500/20 text-white'
                  : 'border-white/12 bg-slate-950/45 text-slate-300'
              }`}
            >
              {mobileToolsOpen
                ? lang === 'ar'
                  ? 'إغلاق'
                  : 'Done'
                : lang === 'ar'
                  ? 'فلاتر'
                  : 'Filters'}
            </button>
          </div>

          {/* Desktop Unboxed Equity & Edge Telemetry */}
          <div className="hidden xl:flex items-center gap-3.5 text-xs text-slate-300/90 font-mono-num border-s border-white/10 ps-4">
            <span>
              {lang === 'ar' ? 'الرصيد:' : 'Equity:'}{' '}
              <strong className="text-white font-semibold">
                ${totalEquityUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </strong>
            </span>
            <span aria-hidden="true" className="text-cyan-500/50">·</span>
            <span>
              {lang === 'ar' ? 'العائم:' : 'PnL:'}{' '}
              <strong className={floatingPnlUsd >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                {floatingPnlUsd >= 0 ? '+' : ''}${floatingPnlUsd.toFixed(2)}
              </strong>
            </span>
            {conviction !== null && (
              <>
                <span aria-hidden="true" className="text-cyan-500/50">·</span>
                <span>
                  {lang === 'ar' ? 'اليقين:' : 'Edge:'}{' '}
                  <strong className="text-cyan-300">{conviction}%</strong>
                </span>
              </>
            )}
            <span className="hidden 2xl:inline text-cyan-500/50" aria-hidden="true">·</span>
            <span className="hidden 2xl:inline">
              {t.vol24h}: <strong className="text-slate-100 font-medium">{formatCompactUsd(activeTicker.volume24h)}</strong>
            </span>
            {futures && (
              <>
                <span className="hidden 2xl:inline text-cyan-500/50" aria-hidden="true">·</span>
                <span className="hidden 2xl:inline">
                  {t.funding8h}:{' '}
                  <strong className={futures.fundingRate >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                    {(futures.fundingRate * 100).toFixed(4)}%
                  </strong>
                </span>
              </>
            )}
          </div>
        </div>

        {/* Mobile Always-Accessible Single-Line Timeframes + Equity Readout (Zero Wrapping Clutter) */}
        <div className="relative z-10 flex lg:hidden items-center justify-between gap-2 overflow-x-auto no-scrollbar pt-0.5">
          <div className="flex items-center bg-slate-950/40 p-0.5 rounded-lg border border-white/10 font-mono-num shrink-0">
            {timeframes.slice(0, 6).map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onSelectInterval(tf)}
                className={`min-h-[32px] px-2.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  interval === tf
                    ? 'bg-cyan-400/25 text-cyan-200'
                    : 'text-slate-400'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <div dir="ltr" className="text-[11px] font-mono-num text-slate-300 whitespace-nowrap shrink-0">
            <span className="text-white font-semibold">${totalEquityUsd.toFixed(2)}</span>
            <span className="text-slate-600 mx-1">·</span>
            <span className={floatingPnlUsd >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
              {floatingPnlUsd >= 0 ? '+' : ''}${floatingPnlUsd.toFixed(2)}
            </span>
          </div>
        </div>

        {/* Collapsible Mobile Controls Drawer + Inline Desktop Controls */}
        <div
          className={`relative z-10 ${
            mobileToolsOpen ? 'flex' : 'hidden'
          } lg:flex flex-wrap items-center gap-2 pt-1.5 lg:pt-0 border-t border-white/[0.07] lg:border-t-0`}
        >
          <button
            type="button"
            onClick={onOpenObsidianMode}
            className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold border border-cyan-400/50 bg-gradient-to-r from-indigo-500/25 via-cyan-500/20 to-indigo-500/25 hover:from-indigo-500/40 hover:via-cyan-400/35 hover:to-indigo-500/40 text-cyan-100 shadow-[0_0_18px_-6px_rgba(34,211,238,0.65)] transition-all cursor-pointer whitespace-nowrap shrink-0"
            title={
              lang === 'ar'
                ? 'فتح وضع أوبسيدن الفضائي (الخلفية الكونية + الرصيد والصفقات المفتوحة فقط)'
                : 'Open Fullscreen Obsidian Mode (Cosmos + Dynamic Balance & Live Trades Only)'
            }
          >
            <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
            <span>{lang === 'ar' ? 'وضع أوبسيدن' : 'Obsidian Mode'}</span>
          </button>

          <div className="flex items-center bg-slate-950/35 p-0.5 rounded-lg border border-white/12">
            <button
              type="button"
              onClick={() => onSelectExecutionTarget('PAPER')}
              className={`min-h-[34px] lg:min-h-0 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                executionTarget === 'PAPER'
                  ? 'bg-cyan-500/25 text-cyan-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {lang === 'ar' ? 'افتراضي' : 'Virtual'}
            </button>
            <button
              type="button"
              onClick={() => onSelectExecutionTarget('BINANCE')}
              className={`min-h-[34px] lg:min-h-0 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                executionTarget === 'BINANCE'
                  ? 'bg-emerald-400 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {lang === 'ar' ? 'حقيقي' : 'Real'}
            </button>
          </div>

          <form onSubmit={onPairSearchSubmit} className="relative flex items-center flex-1 sm:flex-none">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 pointer-events-none" />
            <input
              type="text"
              value={pairSearch}
              onChange={(e) => onPairSearchChange(e.target.value)}
              placeholder={t.searchPairPlaceholder}
              className="w-full sm:w-44 min-h-[36px] lg:min-h-0 bg-slate-950/35 rounded-lg border border-white/12 ps-8 pe-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-cyan-400/70"
            />
          </form>

          <div className="flex items-center bg-slate-950/35 p-0.5 rounded-lg border border-white/12">
            <button
              type="button"
              onClick={() => onSelectMarketMode('SPOT')}
              className={`min-h-[34px] lg:min-h-0 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                marketMode === 'SPOT'
                  ? 'bg-white/15 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.spot}
            </button>
            <button
              type="button"
              onClick={() => onSelectMarketMode('FUTURES')}
              className={`min-h-[34px] lg:min-h-0 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                marketMode === 'FUTURES'
                  ? 'bg-white/15 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.futures}
            </button>
          </div>

          <div className="hidden lg:flex items-center bg-slate-950/35 p-0.5 rounded-lg border border-white/12 font-mono-num">
            {timeframes.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onSelectInterval(tf)}
                className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  interval === tf
                    ? 'bg-cyan-400/25 text-cyan-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleLang}
            className="min-h-[36px] lg:min-h-0 px-2.5 py-1.5 rounded-lg text-xs font-mono-num border border-white/12 bg-slate-950/35 text-slate-200 hover:border-cyan-400/45 cursor-pointer whitespace-nowrap shrink-0"
          >
            {lang === 'ar' ? 'EN' : 'عربي'}
          </button>
        </div>
      </div>
    </div>
  );
}
