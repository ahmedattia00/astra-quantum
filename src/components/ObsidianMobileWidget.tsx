import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Cloud,
  LayoutGrid,
  MoonStar,
  Orbit,
  Pause,
  PictureInPicture2,
  Play,
  Radar,
  ShieldCheck,
  Sparkles,
  SunMedium,
  X,
} from 'lucide-react';
import type { Lang, TickerItem, VaultPosition } from '../types/market';
import { formatPrice } from '../lib/i18n';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
}

interface ObsidianMobileWidgetProps {
  lang: Lang;
  totalEquityUsd: number;
  availableUsd: number;
  positions: VaultPosition[];
  tickers: TickerItem[];
  isRealMode: boolean;
  autoEnabled: boolean;
  serverAutopilotEnabled?: boolean;
  onToggleAuto: () => void;
  onOpenFullObsidian: () => void;
  onExitToTerminal: () => void;
  onClosePosition: (id: string, reason: 'MANUAL_TP' | 'MANUAL_CLOSE') => void;
}

// Identical 5x7 glyph geometry to ObsidianTheaterMode for signature Atomic Particle Assembly
const ATOMIC_GLYPHS: Record<string, string[]> = {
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
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '$': ['00100', '01111', '10100', '01110', '00101', '11110', '00100'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ',': ['00000', '00000', '00000', '00000', '00100', '00100', '01000'],
  '%': ['11001', '11010', '00100', '01000', '10110', '00110', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

interface AtomicDot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  tx: number;
  ty: number;
  active: boolean;
  orbitAngle: number;
  orbitRadius: number;
  orbitSpeed: number;
  size: number;
  phase: number;
}

interface StarParticle {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  phase: number;
  hue: 'cyan' | 'emerald' | 'white' | 'indigo';
}

function sampleAtomicGlyphPoints(
  text: string,
  centerX: number,
  centerY: number,
  maxWidth: number,
  maxHeight: number,
  subCluster: 2 | 4 = 4,
  maxCell = 18
): Array<{ x: number; y: number }> {
  const clean = text.slice(0, 12);
  const chars = clean.length;
  if (chars === 0) return [];

  const colsPerChar = 6;
  const totalCols = chars * colsPerChar - 1;
  const cell = Math.min(maxCell, maxWidth / totalCols, maxHeight / 7);

  const totalW = totalCols * cell;
  const totalH = 7 * cell;
  const startX = centerX - totalW / 2;
  const startY = centerY - totalH / 2;
  const sub = cell * 0.34;

  const pts: Array<{ x: number; y: number }> = [];
  for (let c = 0; c < chars; c++) {
    const glyph = ATOMIC_GLYPHS[clean[c]];
    if (!glyph) continue;
    for (let r = 0; r < 7; r++) {
      for (let col = 0; col < 5; col++) {
        if (glyph[r][col] !== '1') continue;
        const bx = startX + (c * colsPerChar + col) * cell;
        const by = startY + r * cell;
        if (subCluster === 4) {
          pts.push({ x: bx - sub, y: by - sub });
          pts.push({ x: bx + sub, y: by - sub });
          pts.push({ x: bx - sub, y: by + sub });
          pts.push({ x: bx + sub, y: by + sub });
        } else {
          pts.push({ x: bx - sub * 0.65, y: by - sub * 0.45 });
          pts.push({ x: bx + sub * 0.65, y: by + sub * 0.45 });
        }
      }
    }
  }
  return pts;
}

function createAtomicPool(poolSize: number, cx: number, cy: number, maxOrbit: number): AtomicDot[] {
  return Array.from({ length: poolSize }, (_, i) => ({
    x: cx + Math.cos(i * 2.39996) * maxOrbit * 0.85,
    y: cy + Math.sin(i * 2.39996) * maxOrbit * 0.52,
    vx: 0,
    vy: 0,
    tx: cx,
    ty: cy,
    active: false,
    orbitAngle: i * 2.39996,
    orbitRadius: maxOrbit * 0.48 + (i % 8) * (maxOrbit * 0.08),
    orbitSpeed: 0.0028 + (i % 5) * 0.0008,
    size: i % 6 === 0 ? 2.1 : 1.5,
    phase: i * 0.37,
  }));
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

// Genuine Spring-Physics Atomic Particle Assembly Sculpture (identical craft to ObsidianTheaterMode)
function AtomicSculptureBeacon({
  text,
  tone,
  size = 'widget',
}: {
  text: string;
  tone: 'emerald' | 'rose' | 'cyan';
  size?: 'widget' | 'screensaver';
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textRef = useRef(text);
  const toneRef = useRef(tone);
  const shockRef = useRef(0.75);

  useEffect(() => {
    if (textRef.current !== text || toneRef.current !== tone) {
      textRef.current = text;
      toneRef.current = tone;
      shockRef.current = 0.92;
    }
  }, [text, tone]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isLarge = size === 'screensaver';
    const POOL = isLarge ? 760 : 560;
    let cssW = canvas.clientWidth || (isLarge ? 560 : 340);
    let cssH = canvas.clientHeight || (isLarge ? 200 : 112);
    const dots = createAtomicPool(
      POOL,
      cssW * 0.5,
      cssH * 0.5,
      Math.min(cssW * 0.45, isLarge ? 245 : 155)
    );
    let lastAssignedText = '';
    let lastW = 0;

    const assignTargets = (targetText: string) => {
      const pts = sampleAtomicGlyphPoints(
        targetText,
        cssW * 0.5,
        cssH * 0.5,
        cssW - (isLarge ? 42 : 28),
        cssH - (isLarge ? 32 : 22),
        4,
        isLarge ? 24 : 18
      );
      for (let i = 0; i < POOL; i++) {
        const d = dots[i];
        if (i < pts.length) {
          d.active = true;
          d.tx = pts[i].x;
          d.ty = pts[i].y;
        } else {
          d.active = false;
        }
      }
    };

    let rafId = 0;
    let t = 0;

    const draw = () => {
      t += 1;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cssW = canvas.clientWidth || (isLarge ? 560 : 340);
      cssH = canvas.clientHeight || (isLarge ? 200 : 112);
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      if (textRef.current !== lastAssignedText || Math.abs(cssW - lastW) > 4) {
        lastAssignedText = textRef.current;
        lastW = cssW;
        assignTargets(lastAssignedText);
      }

      const shock = shockRef.current;
      if (shock > 0.005) shockRef.current *= 0.93;
      else shockRef.current = 0;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const cx = cssW * 0.5;
      const cy = cssH * 0.5;
      const moodRgb =
        toneRef.current === 'emerald'
          ? '0, 245, 184'
          : toneRef.current === 'rose'
            ? '255, 46, 99'
            : '56, 189, 248';

      // Ambient cosmic nebula aura
      const aura = ctx.createRadialGradient(cx, cy, 8, cx, cy, cssW * (0.44 + shock * 0.1));
      aura.addColorStop(0, `rgba(${moodRgb}, ${0.18 + shock * 0.15})`);
      aura.addColorStop(0.55, `rgba(99, 102, 241, ${0.06 + shock * 0.05})`);
      aura.addColorStop(1, 'rgba(2, 3, 7, 0)');
      ctx.fillStyle = aura;
      ctx.fillRect(0, 0, cssW, cssH);

      // Morph shockwave ring when value updates
      if (shock > 0.025) {
        const ringR = (1 - shock) * cssW * 0.42 + 18;
        ctx.strokeStyle = `rgba(${moodRgb}, ${shock * 0.45})`;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }

      for (let i = 0; i < POOL; i++) {
        const d = dots[i];
        if (d.active) {
          const dx = d.tx - d.x;
          const dy = d.ty - d.y;
          d.vx = (d.vx + dx * 0.085) * 0.77;
          d.vy = (d.vy + dy * 0.085) * 0.77;
          d.x += d.vx;
          d.y += d.vy;

          const shimmer = 0.8 + 0.2 * Math.sin(t * 0.085 + d.phase);
          const jx = Math.cos(t * 0.055 + d.phase) * (0.4 + shock * 1.8);
          const jy = Math.sin(t * 0.065 + d.phase) * (0.4 + shock * 1.8);

          if (i % 5 === 0) {
            ctx.fillStyle = `rgba(${moodRgb}, ${Math.min(1, shimmer)})`;
          } else if (i % 7 === 0) {
            ctx.fillStyle = `rgba(165, 180, 252, ${shimmer * 0.94})`;
          } else {
            ctx.fillStyle = `rgba(248, 250, 252, ${shimmer * 0.96})`;
          }

          ctx.beginPath();
          ctx.arc(d.x + jx, d.y + jy, d.size + shock * 0.35, 0, Math.PI * 2);
          ctx.fill();

          if (i % 9 === 0 && shimmer > 0.86) {
            ctx.fillStyle = `rgba(${moodRgb}, ${0.24 * shimmer})`;
            ctx.beginPath();
            ctx.arc(d.x + jx, d.y + jy, 4.4, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          // Orbiting stardust atoms around the sculpture
          const ang = d.orbitAngle + t * d.orbitSpeed;
          const curve = 1 + 0.18 * Math.cos(ang * 4 - t * 0.01);
          const ox = cx + Math.cos(ang) * d.orbitRadius * curve;
          const oy = cy + Math.sin(ang) * d.orbitRadius * 0.38 * curve;
          d.x += (ox - d.x) * 0.065;
          d.y += (oy - d.y) * 0.065;

          const tw = 0.45 + 0.45 * Math.sin(t * 0.055 + d.phase);
          ctx.fillStyle =
            i % 3 === 0
              ? `rgba(${moodRgb}, ${0.32 * tw})`
              : `rgba(165, 180, 252, ${0.24 * tw})`;
          ctx.beginPath();
          ctx.arc(d.x, d.y, 1.0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(draw);
    };

    draw();
    return () => window.cancelAnimationFrame(rafId);
  }, [size]);

  return (
    <canvas
      ref={canvasRef}
      aria-label={text}
      className={
        size === 'screensaver'
          ? 'w-full h-[155px] sm:h-[210px] lg:h-[240px] block select-none'
          : 'w-full h-[108px] sm:h-[124px] block select-none'
      }
    />
  );
}

export function ObsidianMobileWidget({
  lang,
  totalEquityUsd,
  availableUsd,
  positions,
  tickers,
  isRealMode,
  autoEnabled,
  serverAutopilotEnabled = false,
  onToggleAuto,
  onOpenFullObsidian,
  onExitToTerminal,
  onClosePosition,
}: ObsidianMobileWidgetProps) {
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });
  const ripplesRef = useRef<Array<{ x: number; y: number; r: number; alpha: number }>>([]);
  const [pipActive, setPipActive] = useState(false);
  const [pipNote, setPipNote] = useState<string | null>(null);
  const [heroMode, setHeroMode] = useState<'AUTO' | 'EQUITY' | 'PNL'>('AUTO');
  const [screensaverMode, setScreensaverMode] = useState<boolean>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('screensaver') === '1';
    } catch {
      return false;
    }
  });
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [amoledDim, setAmoledDim] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [clockNow, setClockNow] = useState<Date>(() => new Date());
  const [pixelShift, setPixelShift] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [ssCycleIndex, setSsCycleIndex] = useState(0);
  const hideControlsTimerRef = useRef<number | null>(null);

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
      const beSecured =
        pos.stopLoss > 0 &&
        (pos.side === 'LONG'
          ? pos.stopLoss >= pos.entryPrice * 0.9999
          : pos.stopLoss <= pos.entryPrice * 1.0001);
      return { pos, livePrice, pnl, roe, progress, beSecured, tk };
    });
  }, [positions, tickerMap]);

  const totalFloatingPnl = useMemo(
    () => liveRows.reduce((sum, r) => sum + r.pnl, 0),
    [liveRows]
  );

  const isPositivePnl = totalFloatingPnl >= 0;
  const showingPnlHero =
    heroMode === 'PNL' || (heroMode === 'AUTO' && liveRows.length > 0);
  const heroMatrixText = showingPnlHero
    ? `${isPositivePnl ? '+' : '-'}$${Math.abs(totalFloatingPnl).toFixed(2)}`
    : `$${totalEquityUsd.toFixed(2)}`;
  const heroTone: 'emerald' | 'rose' | 'cyan' = showingPnlHero
    ? isPositivePnl
      ? 'emerald'
      : 'rose'
    : 'cyan';

  // Full-viewport 60fps Living Cosmic Obsidian Backdrop Canvas
  const bgPolarityRef = useRef({ isPositivePnl, hasPositions: liveRows.length > 0 });
  bgPolarityRef.current = { isPositivePnl, hasPositions: liveRows.length > 0 };

  useEffect(() => {
    const canvas = bgCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let tick = 0;
    const stars: StarParticle[] = Array.from({ length: 82 }, (_, idx) => {
      const hues: StarParticle['hue'][] = ['cyan', 'white', 'emerald', 'indigo'];
      return {
        x: Math.random(),
        y: Math.random(),
        r: 0.65 + (idx % 5) * 0.34,
        vx: (Math.random() - 0.5) * 0.00018,
        vy: -0.00008 - Math.random() * 0.00016,
        phase: Math.random() * Math.PI * 2,
        hue: hues[idx % hues.length],
      };
    });

    const drawBackdrop = () => {
      tick += 1;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = window.innerWidth;
      const H = window.innerHeight;
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const { isPositivePnl: posPnl, hasPositions } = bgPolarityRef.current;
      const focalX = W * 0.5;
      const focalY = Math.min(H * 0.32, 270);

      const nebula = ctx.createRadialGradient(
        focalX,
        focalY,
        14,
        focalX,
        focalY,
        Math.max(W, H) * 0.65
      );
      if (hasPositions && !posPnl) {
        nebula.addColorStop(0, 'rgba(255, 46, 99, 0.14)');
        nebula.addColorStop(0.35, 'rgba(30, 27, 75, 0.16)');
        nebula.addColorStop(1, 'rgba(2, 3, 7, 0)');
      } else {
        nebula.addColorStop(
          0,
          hasPositions ? 'rgba(0, 245, 184, 0.15)' : 'rgba(56, 189, 248, 0.14)'
        );
        nebula.addColorStop(0.36, 'rgba(14, 116, 144, 0.11)');
        nebula.addColorStop(1, 'rgba(2, 3, 7, 0)');
      }
      ctx.fillStyle = nebula;
      ctx.fillRect(0, 0, W, H);

      const rings = [118, 195, 290, 410];
      rings.forEach((radius, rIdx) => {
        ctx.save();
        ctx.translate(focalX, focalY);
        ctx.rotate(tick * (rIdx % 2 === 0 ? 0.00055 : -0.00038) + rIdx * 1.1);

        ctx.beginPath();
        ctx.strokeStyle =
          rIdx === 0 ? 'rgba(103, 232, 249, 0.15)' : 'rgba(148, 163, 184, 0.07)';
        ctx.lineWidth = rIdx === 0 ? 1.1 : 0.85;
        ctx.setLineDash(rIdx % 2 === 1 ? [4, 9] : []);
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        const nodeAngle = rIdx * 2.1;
        const nx = Math.cos(nodeAngle) * radius;
        const ny = Math.sin(nodeAngle) * radius;
        ctx.beginPath();
        ctx.fillStyle =
          hasPositions && !posPnl
            ? 'rgba(255, 46, 99, 0.78)'
            : rIdx % 2 === 0
              ? 'rgba(0, 245, 184, 0.82)'
              : 'rgba(103, 232, 249, 0.82)';
        ctx.arc(nx, ny, rIdx === 0 ? 2.4 : 1.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });

      for (const s of stars) {
        s.x = (s.x + s.vx + 1) % 1;
        s.y = (s.y + s.vy + 1) % 1;
        let sx = s.x * W;
        let sy = s.y * H;

        // Subtle interactive gravitational attraction toward user touch/pointer
        if (pointerRef.current.active) {
          const dx = pointerRef.current.x - sx;
          const dy = pointerRef.current.y - sy;
          const dist = Math.hypot(dx, dy);
          if (dist > 8 && dist < 170) {
            const pull = ((170 - dist) / 170) * 14;
            sx += (dx / dist) * pull;
            sy += (dy / dist) * pull;
          }
        }

        const alpha = 0.22 + 0.55 * (0.5 + 0.5 * Math.sin(tick * 0.028 + s.phase));
        ctx.fillStyle =
          s.hue === 'cyan'
            ? `rgba(103, 232, 249, ${alpha})`
            : s.hue === 'emerald'
              ? `rgba(0, 245, 184, ${alpha})`
              : s.hue === 'indigo'
                ? `rgba(165, 180, 252, ${alpha * 0.85})`
                : `rgba(241, 245, 249, ${alpha * 0.9})`;
        ctx.beginPath();
        ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Interactive luminous starlight touch ripples
      if (ripplesRef.current.length > 0) {
        const nextRipples: Array<{ x: number; y: number; r: number; alpha: number }> = [];
        for (const rp of ripplesRef.current) {
          rp.r += 3.2;
          rp.alpha *= 0.945;
          if (rp.alpha > 0.02) {
            ctx.beginPath();
            ctx.strokeStyle =
              hasPositions && !posPnl
                ? `rgba(255, 46, 99, ${rp.alpha})`
                : `rgba(0, 245, 184, ${rp.alpha})`;
            ctx.lineWidth = 1.4;
            ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
            ctx.stroke();
            nextRipples.push(rp);
          }
        }
        ripplesRef.current = nextRipples;
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(drawBackdrop);
    };

    drawBackdrop();
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  // ===== ALWAYS-ON OBSIDIAN SCREENSAVER: WAKE LOCK + LIVE CLOCK + AMOLED PIXEL SHIFT + AUTO CYCLE =====
  const revealScreensaverControls = useCallback(() => {
    setControlsVisible(true);
    if (hideControlsTimerRef.current !== null) {
      window.clearTimeout(hideControlsTimerRef.current);
    }
    hideControlsTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 3600);
  }, []);

  useEffect(() => {
    if (!screensaverMode) {
      setWakeLockActive(false);
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => undefined);
        wakeLockRef.current = null;
      }
      if (hideControlsTimerRef.current !== null) {
        window.clearTimeout(hideControlsTimerRef.current);
        hideControlsTimerRef.current = null;
      }
      setControlsVisible(true);
      setPixelShift({ x: 0, y: 0 });
      return;
    }

    revealScreensaverControls();

    const acquireWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
        };
        if (nav.wakeLock && typeof nav.wakeLock.request === 'function') {
          const sentinel = await nav.wakeLock.request('screen');
          wakeLockRef.current = sentinel;
          setWakeLockActive(true);
        }
      } catch {
        setWakeLockActive(false);
      }
    };

    void acquireWakeLock();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    // Live 1-second digital clock
    setClockNow(new Date());
    const clockTimer = window.setInterval(() => setClockNow(new Date()), 1000);

    // Gentle AMOLED burn-in protection pixel shift every 40s (±10px smooth Lissajous drift)
    let shiftStep = 0;
    const shiftTimer = window.setInterval(() => {
      shiftStep += 1;
      setPixelShift({
        x: Math.round(Math.sin(shiftStep * 0.9) * 10),
        y: Math.round(Math.cos(shiftStep * 0.65) * 9),
      });
    }, 40_000);

    // Dynamic Atomic Particle sculpture auto-cycle every 6.5s
    const cycleTimer = window.setInterval(() => {
      setSsCycleIndex((prev) => prev + 1);
    }, 6500);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(clockTimer);
      window.clearInterval(shiftTimer);
      window.clearInterval(cycleTimer);
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => undefined);
        wakeLockRef.current = null;
      }
    };
  }, [screensaverMode, revealScreensaverControls]);

  const enterScreensaverMode = async () => {
    setScreensaverMode(true);
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Fullscreen is optional (e.g., iOS Safari or standalone PWA already fullscreen)
    }
  };

  const exitScreensaverMode = async () => {
    setScreensaverMode(false);
    setAmoledDim(false);
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // ignore
    }
  };

  const handleCosmicPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    pointerRef.current = { x: e.clientX, y: e.clientY, active: true };
    ripplesRef.current.push({ x: e.clientX, y: e.clientY, r: 8, alpha: 0.65 });
    if (ripplesRef.current.length > 6) ripplesRef.current.shift();
    if (screensaverMode) revealScreensaverControls();
  };

  const handleCosmicPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    pointerRef.current = { x: e.clientX, y: e.clientY, active: true };
  };

  const handleCosmicPointerLeave = () => {
    pointerRef.current.active = false;
  };

  // Latest live snapshot for the Floating PiP Atomic Particle HUD
  const snapRef = useRef({
    totalEquityUsd,
    availableUsd,
    totalFloatingPnl,
    isRealMode,
    autoEnabled,
    serverAutopilotEnabled,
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
    serverAutopilotEnabled,
    btcPrice: btcTicker?.price ?? 0,
    btcChange: btcTicker?.change24h ?? 0,
    rows: liveRows,
  };

  const pipStreamTrackRef = useRef<(MediaStreamTrack & { requestFrame?: () => void }) | null>(null);

  // ===== FLAGSHIP 640x360 ATOMIC-PARTICLE FLOATING PiP WIDGET ENGINE =====
  // Uses a dedicated Web Worker clock + background live price/position sync so PiP NEVER freezes when Chrome is minimized or on Android Home Screen!
  // Strictly locks ctx.direction = 'ltr' so RTL Arabic pages NEVER clip or reverse numbers on Android/Desktop PiP!
  useEffect(() => {
    if (!pipActive) return;
    const canvas = pipCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width; // 640
    const H = canvas.height; // 360
    const heroCx = W * 0.5;
    const heroCy = 104;

    const POOL = 580;
    const atoms = createAtomicPool(POOL, heroCx, heroCy, 200);
    const bgStars = Array.from({ length: 54 }, (_, i) => ({
      x: (i * 137.5) % W,
      y: (i * 79.3) % H,
      r: i % 5 === 0 ? 1.5 : 0.9,
      phase: i * 0.61,
      speed: 0.14 + (i % 4) * 0.06,
    }));

    // Live background-synced overrides so PiP updates even when React/main-thread timers are throttled in background tabs
    const bgPriceMap = new Map<string, { price: number; change24h: number }>();
    let bgRealPositions: VaultPosition[] | null = null;
    let bgRealEquity: number | null = null;
    let bgRealAvailable: number | null = null;
    let bgRealUnrealized: number | null = null;
    let bgLastSyncMs = Date.now();
    let destroyed = false;

    const pollBackgroundTickers = async () => {
      if (destroyed) return;
      try {
        const res = await fetch('/api/tickers', { cache: 'no-store' });
        if (!res.ok || destroyed) return;
        const data = (await res.json()) as { tickers?: TickerItem[] };
        if (Array.isArray(data.tickers)) {
          for (const tk of data.tickers) {
            if (tk.symbol && Number.isFinite(tk.price) && tk.price > 0) {
              bgPriceMap.set(tk.symbol, { price: tk.price, change24h: tk.change24h ?? 0 });
            }
          }
          bgLastSyncMs = Date.now();
        }
      } catch {
        // Keep last valid prices cleanly
      }
    };

    const pollBackgroundPositions = async () => {
      if (destroyed || !snapRef.current.isRealMode) return;
      try {
        const res = await fetch('/api/binance/positions', { cache: 'no-store' });
        if (!res.ok || destroyed) return;
        const data = (await res.json()) as {
          positions?: VaultPosition[];
          account?: {
            futuresWalletBalance?: number;
            futuresMarginBalance?: number;
            futuresUnrealizedProfit?: number;
            futuresUsdtAvailable?: number;
            futuresMaxWithdraw?: number;
          };
        };
        if (Array.isArray(data.positions)) {
          bgRealPositions = data.positions;
        }
        if (data.account) {
          const marginBal = data.account.futuresMarginBalance ?? 0;
          const walletBal = data.account.futuresWalletBalance ?? 0;
          const unreal = data.account.futuresUnrealizedProfit ?? 0;
          const equity = marginBal > 0 ? marginBal : walletBal + unreal;
          if (equity > 0) bgRealEquity = equity;
          const free = data.account.futuresMaxWithdraw ?? data.account.futuresUsdtAvailable;
          if (typeof free === 'number' && Number.isFinite(free)) bgRealAvailable = free;
          if (Number.isFinite(unreal)) bgRealUnrealized = unreal;
        }
        bgLastSyncMs = Date.now();
      } catch {
        // Keep last valid snapshot cleanly
      }
    };

    let lastAtomicText = '';
    let shock = 0.85;
    let tick = 0;

    const assignPiPAtoms = (txt: string) => {
      const pts = sampleAtomicGlyphPoints(txt, heroCx, heroCy, W - 120, 88, 4);
      for (let i = 0; i < POOL; i++) {
        const a = atoms[i];
        if (i < pts.length) {
          a.active = true;
          a.tx = pts[i].x;
          a.ty = pts[i].y;
        } else {
          a.active = false;
        }
      }
      shock = 0.85;
    };

    const buildLivePiPSnapshot = () => {
      const base = snapRef.current;
      const btcBg = bgPriceMap.get('BTCUSDT');
      const btcPrice = btcBg?.price ?? base.btcPrice;
      const btcChange = btcBg?.change24h ?? base.btcChange;

      // Prefer fresh background-polled real positions when available, otherwise use React snapshot
      const sourcePositions =
        base.isRealMode && bgRealPositions !== null
          ? bgRealPositions
          : base.rows.map((r) => r.pos);

      const rows = sourcePositions.map((pos) => {
        const bgTk = bgPriceMap.get(pos.symbol);
        const fallbackRow = base.rows.find((r) => r.pos.symbol === pos.symbol);
        const livePrice =
          bgTk?.price && bgTk.price > 0
            ? bgTk.price
            : fallbackRow?.livePrice && fallbackRow.livePrice > 0
              ? fallbackRow.livePrice
              : pos.entryPrice;

        // Live mark-to-market PnL from fresh 3s prices so numbers visibly tick between 8s Binance snapshots
        const rawPct =
          pos.entryPrice > 0
            ? pos.side === 'LONG'
              ? (livePrice - pos.entryPrice) / pos.entryPrice
              : (pos.entryPrice - livePrice) / pos.entryPrice
            : 0;
        const markToMarketPnl = Math.max(-pos.marginUsd, rawPct * pos.notionalUsd);
        const pnl =
          bgTk?.price && bgTk.price > 0
            ? markToMarketPnl
            : pos.isRealExchange && typeof pos.unrealizedProfitUsd === 'number'
              ? pos.unrealizedProfitUsd
              : markToMarketPnl;

        const roe = pos.marginUsd > 0 ? (pnl / pos.marginUsd) * 100 : 0;
        const span = Math.abs(pos.takeProfit - pos.stopLoss) || 1;
        const progress =
          pos.side === 'LONG'
            ? Math.min(100, Math.max(0, ((livePrice - pos.stopLoss) / span) * 100))
            : Math.min(100, Math.max(0, ((pos.stopLoss - livePrice) / span) * 100));
        const beSecured =
          pos.stopLoss > 0 &&
          (pos.side === 'LONG'
            ? pos.stopLoss >= pos.entryPrice * 0.9999
            : pos.stopLoss <= pos.entryPrice * 1.0001);

        return { pos, livePrice, pnl, roe, progress, beSecured };
      });

      const computedFloating = rows.reduce((sum, r) => sum + r.pnl, 0);
      const totalFloatingPnl =
        rows.length > 0
          ? computedFloating
          : bgRealUnrealized !== null && base.isRealMode
            ? bgRealUnrealized
            : base.totalFloatingPnl;

      // Keep totalEquity dynamically synced with live floating delta
      const anchorEquity =
        base.isRealMode && bgRealEquity !== null ? bgRealEquity : base.totalEquityUsd;
      const anchorUnreal =
        base.isRealMode && bgRealUnrealized !== null
          ? bgRealUnrealized
          : base.totalFloatingPnl;
      const totalEquityUsd = Math.max(0, anchorEquity + (totalFloatingPnl - anchorUnreal));
      const availableUsd =
        base.isRealMode && bgRealAvailable !== null ? bgRealAvailable : base.availableUsd;

      return {
        ...base,
        btcPrice,
        btcChange,
        rows,
        totalFloatingPnl,
        totalEquityUsd,
        availableUsd,
      };
    };

    const drawPiPFrame = () => {
      if (destroyed) return;
      tick += 1;
      const s = buildLivePiPSnapshot();
      const hasPositions = s.rows.length > 0;
      const pnlPos = s.totalFloatingPnl >= 0;

      // Cycle atomic sculpture gracefully every ~5.5 seconds (at 20fps = ~110 frames) between Floating PnL and Total Equity
      const showEquityPhase = !hasPositions || Math.floor(tick / 110) % 2 === 1;
      const atomicText = showEquityPhase
        ? `$${s.totalEquityUsd.toFixed(2)}`
        : `${pnlPos ? '+' : '-'}$${Math.abs(s.totalFloatingPnl).toFixed(2)}`;

      if (atomicText !== lastAtomicText) {
        lastAtomicText = atomicText;
        assignPiPAtoms(atomicText);
      }

      if (shock > 0.005) shock *= 0.935;
      else shock = 0;

      const moodRgb = showEquityPhase
        ? '56, 189, 248'
        : pnlPos
          ? '0, 245, 184'
          : '255, 46, 99';

      ctx.save();
      // CRITICAL: Force LTR so Arabic <html dir="rtl"> NEVER pushes canvas text off the left edge or reverses +/- signs!
      ctx.direction = 'ltr';
      ctx.textBaseline = 'alphabetic';

      // 1. Deep Obsidian Space Void + Dynamic Polarity Nebula
      ctx.fillStyle = '#020307';
      ctx.fillRect(0, 0, W, H);

      const nebula = ctx.createRadialGradient(
        heroCx,
        heroCy,
        14,
        heroCx,
        heroCy,
        W * (0.58 + shock * 0.08)
      );
      nebula.addColorStop(0, `rgba(${moodRgb}, ${0.21 + shock * 0.12})`);
      nebula.addColorStop(0.42, 'rgba(30, 27, 75, 0.22)');
      nebula.addColorStop(1, 'rgba(2, 3, 7, 0)');
      ctx.fillStyle = nebula;
      ctx.fillRect(0, 0, W, H);

      // 2. Rotating Cosmic Orbital Telemetry Rings behind the Atomic Sculpture
      [78, 138, 214].forEach((radius, idx) => {
        ctx.save();
        ctx.translate(heroCx, heroCy);
        ctx.rotate(tick * (idx % 2 === 0 ? 0.0022 : -0.0014) + idx * 1.2);
        ctx.beginPath();
        ctx.strokeStyle =
          idx === 0 ? `rgba(${moodRgb}, 0.20)` : 'rgba(148, 163, 184, 0.085)';
        ctx.lineWidth = idx === 0 ? 1.15 : 0.8;
        ctx.setLineDash(idx === 1 ? [5, 10] : []);
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Orbiting satellite node
        const na = idx * 2.1;
        ctx.beginPath();
        ctx.fillStyle = `rgba(${moodRgb}, 0.88)`;
        ctx.arc(Math.cos(na) * radius, Math.sin(na) * radius, idx === 0 ? 2.4 : 1.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });

      // 3. Shockwave Expansion Ring when atoms morph
      if (shock > 0.025) {
        const ringR = (1 - shock) * 230 + 28;
        ctx.strokeStyle = `rgba(${moodRgb}, ${shock * 0.5})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(heroCx, heroCy, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 4. Drifting Deep-Space Starfield
      for (const st of bgStars) {
        st.x = (st.x + st.speed) % W;
        const a = 0.2 + 0.55 * (0.5 + 0.5 * Math.sin(tick * 0.04 + st.phase));
        ctx.fillStyle = `rgba(186, 230, 253, ${a})`;
        ctx.beginPath();
        ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 5. Top Telemetry Header Bar (100% inside safe horizontal padding: 24px -> W - 24px)
      ctx.textAlign = 'left';
      ctx.beginPath();
      ctx.fillStyle = s.isRealMode ? '#00F5B8' : '#38BDF8';
      ctx.arc(28, 25, 4, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.fillStyle = '#E2E8F0';
      ctx.fillText('ASTRAL OBSIDIAN', 40, 29);

      if (s.btcPrice > 0) {
        ctx.textAlign = 'center';
        ctx.font = '600 12px "JetBrains Mono", monospace';
        ctx.fillStyle = s.btcChange >= 0 ? '#5EEAD4' : '#FDA4AF';
        ctx.fillText(
          `BTC $${formatPrice(s.btcPrice)} (${s.btcChange >= 0 ? '+' : ''}${s.btcChange.toFixed(1)}%)`,
          W * 0.52,
          29
        );
      }

      ctx.textAlign = 'right';
      ctx.font = '700 12px "JetBrains Mono", monospace';
      ctx.fillStyle = s.isRealMode ? '#00F5B8' : '#38BDF8';
      const modeTag = s.serverAutopilotEnabled
        ? '24/7 CLOUD · REAL'
        : s.isRealMode
          ? 'BINANCE REAL'
          : 'VIRTUAL LIVE';
      ctx.fillText(modeTag, W - 24, 29);

      // 6. SPRING-PHYSICS ATOMIC PARTICLE SCULPTURE ("تجميع الذرات")
      for (let i = 0; i < POOL; i++) {
        const d = atoms[i];
        if (d.active) {
          const dx = d.tx - d.x;
          const dy = d.ty - d.y;
          d.vx = (d.vx + dx * 0.095) * 0.77;
          d.vy = (d.vy + dy * 0.095) * 0.77;
          d.x += d.vx;
          d.y += d.vy;

          const shimmer = 0.8 + 0.2 * Math.sin(tick * 0.09 + d.phase);
          const jx = Math.cos(tick * 0.06 + d.phase) * (0.42 + shock * 2.1);
          const jy = Math.sin(tick * 0.07 + d.phase) * (0.42 + shock * 2.1);

          if (i % 5 === 0) {
            ctx.fillStyle = `rgba(${moodRgb}, ${Math.min(1, shimmer)})`;
          } else if (i % 7 === 0) {
            ctx.fillStyle = `rgba(165, 180, 252, ${shimmer * 0.94})`;
          } else {
            ctx.fillStyle = `rgba(248, 250, 252, ${shimmer * 0.98})`;
          }

          ctx.beginPath();
          ctx.arc(d.x + jx, d.y + jy, d.size + shock * 0.38, 0, Math.PI * 2);
          ctx.fill();

          if (i % 8 === 0 && shimmer > 0.86) {
            ctx.fillStyle = `rgba(${moodRgb}, ${0.26 * shimmer})`;
            ctx.beginPath();
            ctx.arc(d.x + jx, d.y + jy, 4.8, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          // Orbiting ambient galaxy halo atoms
          const ang = d.orbitAngle + tick * d.orbitSpeed;
          const curve = 1 + 0.2 * Math.cos(ang * 4 - tick * 0.01);
          const ox = heroCx + Math.cos(ang) * d.orbitRadius * curve;
          const oy = heroCy + Math.sin(ang) * d.orbitRadius * 0.34 * curve;
          d.x += (ox - d.x) * 0.065;
          d.y += (oy - d.y) * 0.065;

          const tw = 0.45 + 0.45 * Math.sin(tick * 0.055 + d.phase);
          ctx.fillStyle =
            i % 3 === 0
              ? `rgba(${moodRgb}, ${0.34 * tw})`
              : `rgba(165, 180, 252, ${0.22 * tw})`;
          ctx.beginPath();
          ctx.arc(d.x, d.y, 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 7. Crisp Centered Caption Directly Under Atomic Sculpture
      ctx.textAlign = 'center';
      ctx.font = '600 12px "JetBrains Mono", monospace';
      ctx.fillStyle = '#CBD5E1';
      const subCaption = showEquityPhase
        ? `TOTAL EQUITY  ·  FREE $${s.availableUsd.toFixed(2)}  ·  PNL ${pnlPos ? '+' : '-'}$${Math.abs(s.totalFloatingPnl).toFixed(2)}`
        : `FLOATING PNL (${s.rows.length} OPEN)  ·  EQUITY $${s.totalEquityUsd.toFixed(2)}  ·  FREE $${s.availableUsd.toFixed(2)}`;
      ctx.fillText(subCaption, heroCx, 174);

      // Luminous hairline beam separator
      const beam = ctx.createLinearGradient(24, 188, W - 24, 188);
      beam.addColorStop(0, 'rgba(56, 189, 248, 0)');
      beam.addColorStop(0.5, `rgba(${moodRgb}, 0.45)`);
      beam.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.strokeStyle = beam;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(24, 188);
      ctx.lineTo(W - 24, 188);
      ctx.stroke();

      // 8. Obsidian Glass Active Positions Deck (Bottom Half: y = 200 -> 346, 100% Zero Clipping!)
      if (s.rows.length === 0) {
        drawRoundedRectPath(ctx, 24, 204, W - 48, 134, 18);
        ctx.fillStyle = 'rgba(5, 11, 26, 0.72)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Mini cosmic radar sweep inside empty card
        const rx = W * 0.5;
        const ry = 252;
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(rx, ry, 20, 0, Math.PI * 2);
        ctx.stroke();
        const sweepA = (tick * 0.045) % (Math.PI * 2);
        ctx.strokeStyle = '#00F5B8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx + Math.cos(sweepA) * 20, ry + Math.sin(sweepA) * 20);
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.font = '700 14px "JetBrains Mono", monospace';
        ctx.fillStyle = '#F8FAFC';
        ctx.fillText(
          s.autoEnabled || s.serverAutopilotEnabled
            ? 'COSMIC RADAR HUNTING HIGH-CONVICTION SETUPS'
            : 'NO OPEN POSITIONS · ENGINE STANDBY',
          W * 0.5,
          298
        );
        ctx.font = '500 12px "JetBrains Mono", monospace';
        ctx.fillStyle = '#94A3B8';
        ctx.fillText(
          `AVAILABLE MARGIN: $${s.availableUsd.toFixed(2)} USDT`,
          W * 0.5,
          320
        );
      } else {
        const visibleRows = s.rows.slice(0, 3);
        const cardGap = 9;
        const totalAvailH = 144;
        const cardH = Math.min(64, Math.floor((totalAvailH - cardGap * (visibleRows.length - 1)) / visibleRows.length));

        visibleRows.forEach((row, idx) => {
          const cardX = 24;
          const cardY = 202 + idx * (cardH + cardGap);
          const cardW = W - 48;
          const up = row.pnl >= 0;
          const accent = up ? '#00F5B8' : '#FF2E63';
          const accentSoft = up ? 'rgba(0, 245, 184, 0.28)' : 'rgba(255, 46, 99, 0.28)';

          drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, 14);
          ctx.fillStyle = 'rgba(5, 11, 26, 0.78)';
          ctx.fill();
          ctx.strokeStyle = accentSoft;
          ctx.lineWidth = 1.1;
          ctx.stroke();

          // Left glowing vertical polarity accent strip
          drawRoundedRectPath(ctx, cardX + 2, cardY + 8, 3.5, cardH - 16, 2);
          ctx.fillStyle = accent;
          ctx.fill();

          const midY = cardY + (cardH >= 54 ? 26 : 20);
          const subY = cardY + (cardH >= 54 ? 43 : 35);

          // Left Column: Symbol + Direction + Leverage
          ctx.textAlign = 'left';
          ctx.font = '700 15px "JetBrains Mono", monospace';
          ctx.fillStyle = '#FFFFFF';
          const coinName = row.pos.symbol.replace('USDT', '');
          ctx.fillText(coinName, cardX + 16, midY);

          const nameW = ctx.measureText(coinName).width;
          ctx.font = '700 12px "JetBrains Mono", monospace';
          ctx.fillStyle = row.pos.side === 'LONG' ? '#00F5B8' : '#FB7185';
          ctx.fillText(`${row.pos.side} ${row.pos.leverage}x`, cardX + 24 + nameW, midY);

          // Sub-line left: Entry -> Live Price + BE Shield
          ctx.font = '500 11px "JetBrains Mono", monospace';
          ctx.fillStyle = '#94A3B8';
          const priceStr = `$${formatPrice(row.pos.entryPrice)} -> $${formatPrice(row.livePrice)}`;
          ctx.fillText(priceStr, cardX + 16, subY);

          if (row.beSecured) {
            const pW = ctx.measureText(priceStr).width;
            ctx.fillStyle = '#38BDF8';
            ctx.font = '700 11px "JetBrains Mono", monospace';
            ctx.fillText(' · BE SHIELD', cardX + 20 + pW, subY);
          }

          // Right Column: Live Floating PnL + ROE% (strictly right-aligned inside card!)
          ctx.textAlign = 'right';
          ctx.font = '700 16px "JetBrains Mono", monospace';
          ctx.fillStyle = accent;
          ctx.fillText(
            `${up ? '+' : '-'}$${Math.abs(row.pnl).toFixed(2)}`,
            cardX + cardW - 16,
            midY
          );

          ctx.font = '600 11px "JetBrains Mono", monospace';
          ctx.fillStyle = up ? 'rgba(52, 211, 153, 0.92)' : 'rgba(251, 113, 133, 0.92)';
          ctx.fillText(
            `${up ? '+' : ''}${row.roe.toFixed(1)}%  ·  TP $${formatPrice(row.pos.takeProfit)}`,
            cardX + cardW - 16,
            subY
          );

          // Bottom luminous progress rail inside each card (SL -> TP)
          const railX = cardX + 16;
          const railY = cardY + cardH - 8;
          const railW = cardW - 32;
          drawRoundedRectPath(ctx, railX, railY, railW, 3.5, 2);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
          ctx.fill();

          const fillW = Math.max(8, (railW * Math.max(4, Math.min(100, row.progress))) / 100);
          const railGrad = ctx.createLinearGradient(railX, railY, railX + fillW, railY);
          if (up) {
            railGrad.addColorStop(0, '#38BDF8');
            railGrad.addColorStop(1, '#00F5B8');
          } else {
            railGrad.addColorStop(0, '#FF2E63');
            railGrad.addColorStop(1, '#F59E0B');
          }
          drawRoundedRectPath(ctx, railX, railY, fillW, 3.5, 2);
          ctx.fillStyle = railGrad;
          ctx.fill();
        });
      }

      ctx.restore();

      // Explicitly push fresh frame into Chrome's PiP MediaStream encoder even when tab is hidden/minimized!
      if (pipStreamTrackRef.current && typeof pipStreamTrackRef.current.requestFrame === 'function') {
        try {
          pipStreamTrackRef.current.requestFrame();
        } catch {
          // ignore
        }
      }
    };

    // Draw initial frame & fetch immediate fresh snapshot
    drawPiPFrame();
    void pollBackgroundTickers();
    void pollBackgroundPositions();

    // Background-resilient Blob Web Worker clock (NEVER suspended like requestAnimationFrame when user minimizes browser or goes to Android Home Screen!)
    let worker: Worker | null = null;
    let workerUrl: string | null = null;
    let fallbackFrameTimer: number | null = null;
    let fallbackTickerTimer: number | null = null;
    let fallbackPosTimer: number | null = null;

    try {
      const workerCode = `
        const frameId = setInterval(() => self.postMessage('FRAME'), 50);
        const tickId = setInterval(() => self.postMessage('TICKERS'), 3000);
        const posId = setInterval(() => self.postMessage('POSITIONS'), 8000);
        self.onmessage = (e) => {
          if (e.data === 'STOP') {
            clearInterval(frameId);
            clearInterval(tickId);
            clearInterval(posId);
          }
        };
      `;
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      workerUrl = URL.createObjectURL(blob);
      worker = new Worker(workerUrl);
      worker.onmessage = (ev: MessageEvent<string>) => {
        if (ev.data === 'FRAME') {
          drawPiPFrame();
        } else if (ev.data === 'TICKERS') {
          void pollBackgroundTickers();
        } else if (ev.data === 'POSITIONS') {
          void pollBackgroundPositions();
        }
      };
    } catch {
      // Fallback timers if Worker creation is restricted by browser policy
      fallbackFrameTimer = window.setInterval(drawPiPFrame, 50);
      fallbackTickerTimer = window.setInterval(() => void pollBackgroundTickers(), 3000);
      fallbackPosTimer = window.setInterval(() => void pollBackgroundPositions(), 8000);
    }

    // Keep bgLastSyncMs referenced cleanly so TypeScript never flags unused variable
    void bgLastSyncMs;

    return () => {
      destroyed = true;
      if (worker) {
        try {
          worker.postMessage('STOP');
          worker.terminate();
        } catch {
          // ignore
        }
      }
      if (workerUrl) {
        URL.revokeObjectURL(workerUrl);
      }
      if (fallbackFrameTimer !== null) window.clearInterval(fallbackFrameTimer);
      if (fallbackTickerTimer !== null) window.clearInterval(fallbackTickerTimer);
      if (fallbackPosTimer !== null) window.clearInterval(fallbackPosTimer);
    };
  }, [pipActive]);

  const handleToggleFloatingPiP = async () => {
    setPipNote(null);
    const video = pipVideoRef.current;
    const canvas = pipCanvasRef.current;
    if (!video || !canvas) return;

    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        pipStreamTrackRef.current = null;
        setPipActive(false);
        return;
      }

      if (!('pictureInPictureEnabled' in document) || !document.pictureInPictureEnabled) {
        setPipNote(
          lang === 'ar'
            ? 'النافذة العائمة (PiP) مدعومة على Android Chrome وكمبيوتر Chrome/Edge. على آيفون افتح التطبيق المثبت مباشرة من الشاشة الرئيسية.'
            : 'Floating PiP is supported on Android Chrome & Desktop Chrome/Edge. On iPhone, launch directly from your Home Screen.'
        );
        return;
      }

      setPipActive(true);
      const stream = canvas.captureStream(20);
      const track = stream.getVideoTracks()[0] as
        | (MediaStreamTrack & { requestFrame?: () => void })
        | undefined;
      pipStreamTrackRef.current = track ?? null;
      video.srcObject = stream;
      await video.play();
      await video.requestPictureInPicture();

      const onLeave = () => {
        pipStreamTrackRef.current = null;
        setPipActive(false);
        video.removeEventListener('leavepictureinpicture', onLeave);
      };
      video.addEventListener('leavepictureinpicture', onLeave);
    } catch {
      pipStreamTrackRef.current = null;
      setPipActive(false);
      setPipNote(
        lang === 'ar'
          ? 'المتصفح الحالي يقيّد النافذة العائمة — يمكنك تشغيل التطبيق كـ PWA مستقل على الشاشة الرئيسية.'
          : 'This browser restricts PiP — launch the standalone PWA directly from your Home Screen.'
      );
    }
  };

  const botIsRunning = autoEnabled || serverAutopilotEnabled;

  // Dynamic Atomic Sculpture cycle payload for Always-On Cosmic Screensaver Mode
  const screensaverCyclePayload = useMemo(() => {
    const items: Array<{
      text: string;
      tone: 'emerald' | 'rose' | 'cyan';
      label: string;
    }> = [];

    if (liveRows.length > 0) {
      items.push({
        text: `${isPositivePnl ? '+' : '-'}$${Math.abs(totalFloatingPnl).toFixed(2)}`,
        tone: isPositivePnl ? 'emerald' : 'rose',
        label:
          lang === 'ar'
            ? `الربح العائم المباشر · ${liveRows.length} صفقة مفتوحة`
            : `LIVE FLOATING PNL · ${liveRows.length} OPEN`,
      });
    }

    items.push({
      text: `$${totalEquityUsd.toFixed(2)}`,
      tone: 'cyan',
      label:
        lang === 'ar'
          ? 'إجمالي الرصيد الحي في المحفظة'
          : 'LIVE TOTAL VAULT EQUITY',
    });

    liveRows.slice(0, 3).forEach((row) => {
      const up = row.pnl >= 0;
      items.push({
        text: `${up ? '+' : '-'}$${Math.abs(row.pnl).toFixed(2)}`,
        tone: up ? 'emerald' : 'rose',
        label: `${row.pos.symbol.replace('USDT', '')} ${row.pos.side} ${row.pos.leverage}x · ${up ? '+' : ''}${row.roe.toFixed(1)}%`,
      });
    });

    return items[ssCycleIndex % items.length] ?? items[0];
  }, [liveRows, isPositivePnl, totalFloatingPnl, totalEquityUsd, lang, ssCycleIndex]);

  const formattedClock = useMemo(() => {
    const h = String(clockNow.getHours()).padStart(2, '0');
    const m = String(clockNow.getMinutes()).padStart(2, '0');
    const s = String(clockNow.getSeconds()).padStart(2, '0');
    return `${h}:${m}:${s}`;
  }, [clockNow]);

  const formattedDate = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-US', {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
      }).format(clockNow);
    } catch {
      return '';
    }
  }, [clockNow, lang]);

  return (
    <div
      onPointerDown={handleCosmicPointerDown}
      onPointerMove={handleCosmicPointerMove}
      onPointerLeave={handleCosmicPointerLeave}
      className="fixed inset-0 z-40 flex flex-col bg-transparent text-slate-100 overflow-hidden select-none"
    >
      {/* Interactive Cosmic Orbit & Touch-Ripple Overlay Canvas (100% transparent over AmbientSpaceField) */}
      <canvas
        ref={bgCanvasRef}
        aria-hidden="true"
        className="fixed inset-0 w-full h-full pointer-events-none"
      />

      {/* Optional AMOLED Night Dimmer Veil */}
      {screensaverMode && amoledDim && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-10 bg-black/50 pointer-events-none transition-opacity duration-500"
        />
      )}

      {/* High-Definition 640x360 Offscreen Canvas + Video strictly for Atomic-Particle Floating PiP HUD */}
      <canvas ref={pipCanvasRef} width={640} height={360} className="hidden" />
      <video ref={pipVideoRef} muted playsInline className="hidden" />

      {screensaverMode ? (
        /* ===== ALWAYS-ON OBSIDIAN COSMIC SCREENSAVER (NO COIN BUBBLES · NO CHART · PURE INTERACTIVE COSMOS + ATOMIC SCULPTURE) ===== */
        <div className="relative z-20 flex-1 flex flex-col items-center justify-between px-4 sm:px-8 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {/* Auto-Hiding Subtle Top Controls (fades out after 3.6s so screen looks like a pure spatial artwork) */}
          <div
            className={`w-full max-w-4xl flex items-center justify-between gap-3 transition-opacity duration-500 ${
              controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            <div className="flex items-center gap-2 text-[11px] font-mono-num text-slate-300">
              <span
                className={`w-2 h-2 rounded-full ${
                  wakeLockActive ? 'bg-emerald-400 animate-pulse' : 'bg-cyan-400'
                }`}
              />
              <span>
                {wakeLockActive
                  ? lang === 'ar'
                    ? 'شاشة توقف حية · الشاشة مفعّلة دائماً'
                    : 'Always-On Active · Wake Lock Engaged'
                  : lang === 'ar'
                    ? 'وضع شاشة التوقف الكوني'
                    : 'Obsidian Screensaver Mode'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setAmoledDim((d) => !d);
                  revealScreensaverControls();
                }}
                className={`min-h-[40px] px-3 rounded-2xl border text-xs font-medium flex items-center gap-1.5 backdrop-blur-md transition-colors cursor-pointer ${
                  amoledDim
                    ? 'bg-amber-400/20 border-amber-300/40 text-amber-200'
                    : 'bg-white/[0.06] border-white/15 text-slate-200 hover:bg-white/[0.12]'
                }`}
              >
                <SunMedium className="w-3.5 h-3.5" />
                <span>
                  {amoledDim
                    ? lang === 'ar'
                      ? 'سطوع عادي'
                      : 'Bright'
                    : lang === 'ar'
                      ? 'خفت ليلي AMOLED'
                      : 'AMOLED Dim'}
                </span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void exitScreensaverMode();
                }}
                className="min-h-[40px] px-3.5 rounded-2xl border border-cyan-400/35 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-100 text-xs font-semibold flex items-center gap-1.5 backdrop-blur-md transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>{lang === 'ar' ? 'خروج' : 'Exit'}</span>
              </button>
            </div>
          </div>

          {/* Centerpiece Pixel-Shifted Living Clock + Giant Atomic Particle Sculpture */}
          <div
            className="w-full max-w-3xl flex flex-col items-center text-center space-y-3 sm:space-y-4 transition-transform duration-[4000ms] ease-in-out"
            style={{ transform: `translate3d(${pixelShift.x}px, ${pixelShift.y}px, 0)` }}
          >
            {/* Luminous Minimalist Digital Clock & Date */}
            <div className="space-y-0.5">
              <div
                dir="ltr"
                className="text-3xl sm:text-5xl font-light font-mono-num tracking-[0.14em] text-white/90 drop-shadow-[0_0_24px_rgba(56,189,248,0.35)]"
              >
                {formattedClock}
              </div>
              <div className="text-xs sm:text-sm text-slate-400 tracking-wide">
                {formattedDate}
              </div>
            </div>

            {/* Giant Dynamic Atomic Particle Sculpture ("تجميع الذرات") — tap to cycle immediately */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSsCycleIndex((prev) => prev + 1);
                ripplesRef.current.push({
                  x: window.innerWidth * 0.5,
                  y: window.innerHeight * 0.5,
                  r: 18,
                  alpha: 0.7,
                });
              }}
              className="w-full max-w-[640px] cursor-pointer focus:outline-none"
              aria-label={screensaverCyclePayload.text}
            >
              <AtomicSculptureBeacon
                text={screensaverCyclePayload.text}
                tone={screensaverCyclePayload.tone}
                size="screensaver"
              />
            </button>

            {/* Unboxed Theatrical Caption & Live Account Telemetry */}
            <div className="space-y-1.5">
              <div className="text-xs sm:text-sm font-semibold text-slate-100 tracking-wide">
                {screensaverCyclePayload.label}
              </div>
              <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs sm:text-sm font-mono-num text-slate-400">
                <span>
                  {lang === 'ar' ? 'الرصيد' : 'Equity'}{' '}
                  <span dir="ltr" className="text-white font-semibold">
                    ${totalEquityUsd.toFixed(2)}
                  </span>
                </span>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span>
                  {lang === 'ar' ? 'المتاح' : 'Free'}{' '}
                  <span dir="ltr" className="text-cyan-200 font-semibold">
                    ${availableUsd.toFixed(2)}
                  </span>
                </span>
                {btcTicker && (
                  <>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span dir="ltr">
                      BTC{' '}
                      <span className="text-white font-semibold">
                        ${formatPrice(btcTicker.price)}
                      </span>{' '}
                      <span
                        className={
                          btcTicker.change24h >= 0 ? 'text-emerald-300' : 'text-rose-300'
                        }
                      >
                        {btcTicker.change24h >= 0 ? '+' : ''}
                        {btcTicker.change24h.toFixed(1)}%
                      </span>
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Whisper-Thin Floating Open Trades Ticker Strip (Zero Clutter) */}
          <div
            className="w-full max-w-3xl transition-transform duration-[4000ms] ease-in-out"
            style={{ transform: `translate3d(${-pixelShift.x * 0.6}px, ${-pixelShift.y * 0.6}px, 0)` }}
          >
            {liveRows.length === 0 ? (
              <div className="text-center text-xs font-mono-num text-slate-500">
                {botIsRunning
                  ? lang === 'ar'
                    ? 'الرادار السحابي يراقب السوق بصمت بحثاً عن الفرصة المثالية...'
                    : 'CLOUD RADAR SILENTLY SCANNING FOR HIGH-CONVICTION SETUPS...'
                  : lang === 'ar'
                    ? 'المس الشاشة في أي مكان للتفاعل مع المجال الكوني أو إظهار التحكم'
                    : 'Touch anywhere to interact with the cosmic field or reveal controls'}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {liveRows.slice(0, 3).map(({ pos, pnl, roe, progress, beSecured }) => {
                  const up = pnl >= 0;
                  const isLong = pos.side === 'LONG';
                  const clampedProgress = Math.max(4, Math.min(100, progress));
                  return (
                    <div
                      key={pos.id}
                      className={`rounded-2xl bg-[#040916]/52 backdrop-blur-md border px-3.5 py-2.5 space-y-2 ${
                        up ? 'border-emerald-400/22' : 'border-rose-400/20'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-mono-num text-xs">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-bold text-white">
                            {pos.symbol.replace('USDT', '')}
                          </span>
                          <span
                            className={`text-[11px] font-semibold ${
                              isLong ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {pos.side} {pos.leverage}x
                          </span>
                          {beSecured && (
                            <ShieldCheck className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                          )}
                        </div>
                        <div
                          dir="ltr"
                          className={`font-bold shrink-0 ${
                            up ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                        >
                          {up ? '+' : '-'}${Math.abs(pnl).toFixed(2)}{' '}
                          <span className="text-[10px] opacity-80">
                            ({up ? '+' : ''}
                            {roe.toFixed(1)}%)
                          </span>
                        </div>
                      </div>
                      <div className="h-[3px] w-full bg-white/10 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            up
                              ? 'bg-gradient-to-r from-cyan-400 to-emerald-400'
                              : 'bg-gradient-to-r from-rose-500 to-amber-400'
                          }`}
                          style={{ width: `${clampedProgress}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* ===== STANDARD OBSIDIAN LIVE WIDGET VIEW ===== */
        <>
          {/* Minimal Top Telemetry Strip */}
          <header className="relative z-10 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-[max(0.85rem,env(safe-area-inset-top))] pb-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span
                  className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-60 ${
                    isRealMode ? 'bg-emerald-400' : 'bg-cyan-400'
                  }`}
                />
                <span
                  className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                    isRealMode ? 'bg-emerald-400' : 'bg-cyan-400'
                  }`}
                />
              </span>
              <span className="text-xs sm:text-sm font-bold tracking-tight text-white truncate">
                {lang === 'ar' ? 'أسترال أوبسيدن' : 'ASTRAL OBSIDIAN'}
              </span>
              <span className="text-slate-600 text-xs" aria-hidden="true">·</span>
              <span
                className={`text-[11px] font-mono-num font-medium truncate ${
                  isRealMode ? 'text-emerald-300' : 'text-cyan-300'
                }`}
              >
                {isRealMode
                  ? lang === 'ar'
                    ? 'باينانس الحقيقي'
                    : 'Binance Live'
                  : lang === 'ar'
                    ? 'محاكاة حية'
                    : 'Virtual Live'}
              </span>
              {serverAutopilotEnabled && (
                <>
                  <span className="text-slate-600 text-xs hidden sm:inline" aria-hidden="true">·</span>
                  <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-mono-num text-cyan-300">
                    <Cloud className="w-3 h-3" />
                    24/7
                  </span>
                </>
              )}
            </div>

            {btcTicker && (
              <div
                dir="ltr"
                className="text-[11px] sm:text-xs font-mono-num shrink-0 flex items-center gap-1.5"
              >
                <span className="text-slate-400">BTC</span>
                <span className="text-white font-semibold">${formatPrice(btcTicker.price)}</span>
                <span className={btcTicker.change24h >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                  {btcTicker.change24h >= 0 ? '+' : ''}
                  {btcTicker.change24h.toFixed(1)}%
                </span>
              </div>
            )}
          </header>

          {/* Scrollable Living Cosmic Body */}
          <main className="relative z-10 flex-1 overflow-y-auto px-4 sm:px-6 pb-28">
            <div className="w-full max-w-5xl mx-auto min-h-full flex flex-col lg:grid lg:grid-cols-12 lg:items-center gap-6 lg:gap-8 py-3 sm:py-6">
              {/* LEFT / TOP: True Spring-Physics Atomic Particle Sculpture + Unboxed Telemetry */}
              <section className="lg:col-span-5 flex flex-col items-center text-center space-y-3">
                <button
                  type="button"
                  onClick={() =>
                    setHeroMode((prev) =>
                      prev === 'AUTO' ? 'EQUITY' : prev === 'EQUITY' ? 'PNL' : 'AUTO'
                    )
                  }
                  className="w-full max-w-[380px] cursor-pointer focus:outline-none"
                  title={
                    lang === 'ar'
                      ? 'اضغط لإعادة تجميع الذرات بين الربح العائم وإجمالي الرصيد'
                      : 'Tap to morph atomic particles between Floating PnL and Total Equity'
                  }
                >
                  <AtomicSculptureBeacon text={heroMatrixText} tone={heroTone} />
                </button>

                <div className="space-y-1.5">
                  <div className="text-xs sm:text-sm font-medium text-slate-200 tracking-tight">
                    {showingPnlHero
                      ? lang === 'ar'
                        ? `الربح العائم المباشر · ${liveRows.length} صفقة مفتوحة`
                        : `Live Floating PnL · ${liveRows.length} Open`
                      : lang === 'ar'
                        ? 'إجمالي الرصيد الحي في المحفظة'
                        : 'Live Total Vault Equity'}
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs font-mono-num text-slate-400">
                    <span>
                      {lang === 'ar' ? 'الرصيد' : 'Equity'}{' '}
                      <span dir="ltr" className="text-white font-semibold">
                        ${totalEquityUsd.toFixed(2)}
                      </span>
                    </span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span>
                      {lang === 'ar' ? 'المتاح' : 'Free'}{' '}
                      <span dir="ltr" className="text-cyan-200 font-semibold">
                        ${availableUsd.toFixed(2)}
                      </span>
                    </span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span>
                      {lang === 'ar' ? 'العائم' : 'PnL'}{' '}
                      <span
                        dir="ltr"
                        className={`font-semibold ${
                          isPositivePnl ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {isPositivePnl ? '+' : '-'}${Math.abs(totalFloatingPnl).toFixed(2)}
                      </span>
                    </span>
                  </div>
                </div>

                {pipNote && (
                  <p className="max-w-sm text-[11px] text-amber-200/90 leading-relaxed bg-amber-500/10 border border-amber-400/25 rounded-2xl px-3.5 py-2.5">
                    {pipNote}
                  </p>
                )}
              </section>

              {/* RIGHT / BOTTOM: Orbital Active Positions Deck */}
              <section className="lg:col-span-7 w-full max-w-xl lg:max-w-none mx-auto space-y-3">
                {liveRows.length === 0 ? (
                  <div className="relative overflow-hidden rounded-3xl bg-[#050B1A]/55 backdrop-blur-md border border-cyan-300/15 px-6 py-8 text-center space-y-3 shadow-[0_24px_60px_-28px_rgba(34,211,238,0.28)]">
                    <div className="obsidian-live-beam absolute inset-x-0 top-0 h-[1.5px]" />
                    <div className="relative mx-auto w-14 h-14 flex items-center justify-center">
                      <span className="absolute inset-0 rounded-full border border-cyan-400/25 animate-ping" />
                      <span className="relative w-12 h-12 rounded-full bg-cyan-500/12 border border-cyan-400/30 flex items-center justify-center">
                        <Radar className="w-5 h-5 text-cyan-300" />
                      </span>
                    </div>
                    <div className="space-y-1">
                      <h2 className="text-sm font-semibold text-white">
                        {botIsRunning
                          ? lang === 'ar'
                            ? 'الرادار الكوني يمسح السوق الآن'
                            : 'Cosmic Radar Actively Hunting Setups'
                          : lang === 'ar'
                            ? 'لا توجد صفقات مفتوحة حالياً'
                            : 'No Open Positions Right Now'}
                      </h2>
                      <p className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed">
                        {botIsRunning
                          ? lang === 'ar'
                            ? 'المحرك يراقب اختراقات السيولة وهدف D بدقة عالية وسيقتنص الفرصة المثالية تلقائياً.'
                            : 'Monitoring breakout liquidity & Harmonic D targets for high-conviction entries.'
                          : lang === 'ar'
                            ? 'فعّل البوت من الشريط السفلي أو ادخل وضع شاشة التوقف الكونية الحية.'
                            : 'Enable the bot below or launch Always-On Cosmic Screensaver.'}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-3">
                    {liveRows.map(({ pos, livePrice, pnl, roe, progress, beSecured, tk }) => {
                      const up = pnl >= 0;
                      const isLong = pos.side === 'LONG';

                      const ringSize = 48;
                      const stroke = 2.75;
                      const radius = (ringSize - stroke * 2) / 2;
                      const circumference = 2 * Math.PI * radius;
                      const clampedProgress = Math.max(4, Math.min(100, progress));
                      const dashOffset =
                        circumference - (clampedProgress / 100) * circumference;

                      return (
                        <article
                          key={pos.id}
                          className={`relative overflow-hidden rounded-3xl bg-[#050B1A]/62 backdrop-blur-md border px-4 py-3.5 space-y-3 transition-colors ${
                            up
                              ? 'border-emerald-400/25 shadow-[0_18px_45px_-26px_rgba(16,185,129,0.45)]'
                              : 'border-rose-400/22 shadow-[0_18px_45px_-26px_rgba(244,63,94,0.35)]'
                          }`}
                        >
                          {up && (
                            <div className="obsidian-live-beam absolute inset-x-0 top-0 h-[1.5px]" />
                          )}

                          <div className="flex items-center justify-between gap-2.5">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="relative w-12 h-12 shrink-0 flex items-center justify-center">
                                <svg
                                  width={ringSize}
                                  height={ringSize}
                                  viewBox={`0 0 ${ringSize} ${ringSize}`}
                                  className="-rotate-90"
                                  aria-hidden="true"
                                >
                                  <circle
                                    cx={ringSize / 2}
                                    cy={ringSize / 2}
                                    r={radius}
                                    fill="none"
                                    stroke="rgba(148, 163, 184, 0.16)"
                                    strokeWidth={stroke}
                                  />
                                  <circle
                                    cx={ringSize / 2}
                                    cy={ringSize / 2}
                                    r={radius}
                                    fill="none"
                                    stroke={up ? '#00F5B8' : '#FF2E63'}
                                    strokeWidth={stroke}
                                    strokeLinecap="round"
                                    strokeDasharray={circumference}
                                    strokeDashoffset={dashOffset}
                                    className="transition-all duration-500"
                                  />
                                </svg>
                                {tk?.logoUrl ? (
                                  <img
                                    src={tk.logoUrl}
                                    alt={pos.symbol}
                                    className="absolute w-7 h-7 rounded-full bg-white/10 object-cover"
                                  />
                                ) : (
                                  <Sparkles className="absolute w-4 h-4 text-cyan-300" />
                                )}
                              </div>

                              <div className="min-w-0 font-mono-num">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-sm font-bold text-white tracking-tight truncate">
                                    {pos.symbol.replace('USDT', '')}
                                  </span>
                                  <span
                                    className={`inline-flex items-center text-[11px] font-semibold ${
                                      isLong ? 'text-emerald-300' : 'text-rose-300'
                                    }`}
                                  >
                                    {isLong ? (
                                      <ArrowUpRight className="w-3.5 h-3.5" />
                                    ) : (
                                      <ArrowDownRight className="w-3.5 h-3.5" />
                                    )}
                                    {pos.leverage}x
                                  </span>
                                </div>
                                <div
                                  dir="ltr"
                                  className="text-[11px] text-slate-400 truncate text-start"
                                >
                                  ${formatPrice(pos.entryPrice)} →{' '}
                                  <span className="text-slate-200">
                                    ${formatPrice(livePrice)}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <div dir="ltr" className="text-end font-mono-num">
                                <div
                                  className={`text-sm font-bold ${
                                    up ? 'text-emerald-300' : 'text-rose-300'
                                  }`}
                                >
                                  {up ? '+' : '-'}${Math.abs(pnl).toFixed(2)}
                                </div>
                                <div
                                  className={`text-[11px] font-medium ${
                                    up ? 'text-emerald-300/80' : 'text-rose-300/80'
                                  }`}
                                >
                                  {up ? '+' : ''}
                                  {roe.toFixed(1)}%
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  onClosePosition(pos.id, up ? 'MANUAL_TP' : 'MANUAL_CLOSE')
                                }
                                className="min-w-[44px] min-h-[44px] rounded-2xl bg-white/[0.06] hover:bg-emerald-400 hover:text-slate-950 active:scale-95 text-slate-200 border border-white/10 flex items-center justify-center transition-all cursor-pointer"
                                aria-label={
                                  lang === 'ar'
                                    ? `إغلاق صفقة ${pos.symbol}`
                                    : `Close ${pos.symbol} position`
                                }
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <div
                              dir="ltr"
                              className="flex items-center justify-between text-[11px] font-mono-num"
                            >
                              <span
                                className={
                                  beSecured
                                    ? 'text-cyan-300 flex items-center gap-1 font-medium'
                                    : 'text-rose-300/85'
                                }
                              >
                                {beSecured && <ShieldCheck className="w-3.5 h-3.5" />}
                                {beSecured ? 'BE SL' : 'SL'} ${formatPrice(pos.stopLoss)}
                              </span>
                              <span className="text-emerald-300/90">
                                TP ${formatPrice(pos.takeProfit)}
                              </span>
                            </div>
                            <div className="h-1 w-full bg-white/10 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-500 ${
                                  up
                                    ? 'bg-gradient-to-r from-cyan-400 to-emerald-400'
                                    : 'bg-gradient-to-r from-rose-500 to-amber-400'
                                }`}
                                style={{ width: `${clampedProgress}%` }}
                              />
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          </main>

          {/* Ergonomic Bottom Thumb-Zone Frosted Obsidian Dock (5 Crisp Controls incl. Always-On Screensaver) */}
          <nav
            aria-label={lang === 'ar' ? 'تحكم ويدجت أوبسيدن' : 'Obsidian Widget Controls'}
            className="fixed inset-x-0 bottom-0 z-20 px-3 pb-[max(0.9rem,env(safe-area-inset-bottom))] pt-2 pointer-events-none"
          >
            <div className="w-full max-w-lg mx-auto pointer-events-auto rounded-3xl bg-[#050B18]/85 backdrop-blur-xl border border-cyan-300/20 shadow-[0_16px_45px_-12px_rgba(0,0,0,0.85),0_0_24px_-12px_rgba(56,189,248,0.35)] p-1.5 grid grid-cols-5 gap-1">
              <button
                type="button"
                onClick={() => void enterScreensaverMode()}
                className="min-h-[48px] px-1.5 rounded-2xl flex flex-col items-center justify-center gap-1 text-[10px] font-semibold text-emerald-200 bg-emerald-500/12 hover:bg-emerald-500/22 border border-emerald-400/30 transition-all active:scale-95 cursor-pointer"
              >
                <MoonStar className="w-4 h-4 text-emerald-300" />
                <span className="truncate">
                  {lang === 'ar' ? 'شاشة توقف' : 'Always-On'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleToggleFloatingPiP}
                className={`min-h-[48px] px-1.5 rounded-2xl flex flex-col items-center justify-center gap-1 text-[10px] font-semibold transition-all active:scale-95 cursor-pointer ${
                  pipActive
                    ? 'bg-cyan-400/25 text-cyan-100 border border-cyan-300/45'
                    : 'text-slate-200 hover:bg-white/[0.06] border border-transparent'
                }`}
              >
                <PictureInPicture2 className="w-4 h-4 text-cyan-300" />
                <span className="truncate">
                  {pipActive
                    ? lang === 'ar'
                      ? 'إغلاق العائم'
                      : 'Close PiP'
                    : lang === 'ar'
                      ? 'عائم PiP'
                      : 'PiP HUD'}
                </span>
              </button>

              <button
                type="button"
                onClick={onToggleAuto}
                className={`min-h-[48px] px-1.5 rounded-2xl flex flex-col items-center justify-center gap-1 text-[10px] font-semibold transition-all active:scale-95 cursor-pointer ${
                  botIsRunning
                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                    : 'text-slate-200 hover:bg-white/[0.06] border border-transparent'
                }`}
              >
                {botIsRunning ? (
                  <Pause className="w-4 h-4 text-emerald-300" />
                ) : (
                  <Play className="w-4 h-4 text-cyan-300" />
                )}
                <span className="truncate">
                  {botIsRunning
                    ? lang === 'ar'
                      ? 'نشط'
                      : 'Active'
                    : lang === 'ar'
                      ? 'تشغيل'
                      : 'Start'}
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenFullObsidian}
                className="min-h-[48px] px-1.5 rounded-2xl flex flex-col items-center justify-center gap-1 text-[10px] font-semibold text-cyan-100 hover:bg-cyan-500/15 border border-transparent hover:border-cyan-400/30 transition-all active:scale-95 cursor-pointer"
              >
                <Orbit className="w-4 h-4 text-cyan-300" />
                <span className="truncate">{lang === 'ar' ? 'المجرة' : 'Cosmos'}</span>
              </button>

              <button
                type="button"
                onClick={onExitToTerminal}
                className="min-h-[48px] px-1.5 rounded-2xl flex flex-col items-center justify-center gap-1 text-[10px] font-semibold text-slate-200 hover:bg-white/[0.06] border border-transparent transition-all active:scale-95 cursor-pointer"
              >
                <LayoutGrid className="w-4 h-4 text-slate-300" />
                <span className="truncate">{lang === 'ar' ? 'المنصة' : 'Terminal'}</span>
              </button>
            </div>
          </nav>
        </>
      )}
    </div>
  );
}
