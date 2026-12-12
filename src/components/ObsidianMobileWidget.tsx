import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Cloud,
  LayoutGrid,
  Orbit,
  Pause,
  PictureInPicture2,
  Play,
  Radar,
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
  serverAutopilotEnabled?: boolean;
  onToggleAuto: () => void;
  onOpenFullObsidian: () => void;
  onExitToTerminal: () => void;
  onClosePosition: (id: string, reason: 'MANUAL_TP' | 'MANUAL_CLOSE') => void;
}

// 5x7 luminous starlight dot-matrix glyphs matching ObsidianTheaterMode's cosmic centerpiece
const DOT_GLYPHS: Record<string, string[]> = {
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
};

interface StarParticle {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  phase: number;
  hue: 'cyan' | 'emerald' | 'white' | 'indigo';
}

function StarlightMatrixBeacon({
  text,
  tone,
}: {
  text: string;
  tone: 'emerald' | 'rose' | 'cyan';
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let frame = 0;

    const palette =
      tone === 'emerald'
        ? {
            core: '#ECFDF5',
            mid: '#34D399',
            glow: 'rgba(16, 185, 129, 0.72)',
            halo: 'rgba(56, 189, 248, 0.22)',
          }
        : tone === 'rose'
          ? {
              core: '#FFF1F2',
              mid: '#FB7185',
              glow: 'rgba(244, 63, 94, 0.72)',
              halo: 'rgba(244, 63, 94, 0.2)',
            }
          : {
              core: '#F0F9FF',
              mid: '#38BDF8',
              glow: 'rgba(56, 189, 248, 0.72)',
              halo: 'rgba(129, 140, 248, 0.2)',
            };

    const chars = text.split('');
    const colsPerChar = 5;
    const gapCols = 1.35;
    const totalCols = Math.max(1, chars.length * (colsPerChar + gapCols) - gapCols);

    const draw = () => {
      frame += 1;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = canvas.clientWidth || 320;
      const cssH = canvas.clientHeight || 86;
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      // Soft ambient nebula behind the floating starlight digits
      const bgGlow = ctx.createRadialGradient(
        cssW * 0.5,
        cssH * 0.5,
        6,
        cssW * 0.5,
        cssH * 0.5,
        cssW * 0.48
      );
      bgGlow.addColorStop(0, palette.halo);
      bgGlow.addColorStop(1, 'rgba(2, 3, 7, 0)');
      ctx.fillStyle = bgGlow;
      ctx.fillRect(0, 0, cssW, cssH);

      const cell = Math.min((cssW - 24) / totalCols, (cssH - 18) / 7);
      const totalW = totalCols * cell;
      const totalH = 7 * cell;
      const startX = (cssW - totalW) / 2;
      const startY = (cssH - totalH) / 2;

      chars.forEach((ch, charIdx) => {
        const glyph = DOT_GLYPHS[ch] ?? DOT_GLYPHS['0'];
        const charX = startX + charIdx * (colsPerChar + gapCols) * cell;
        for (let row = 0; row < 7; row++) {
          const line = glyph[row];
          for (let col = 0; col < 5; col++) {
            if (line[col] !== '1') continue;
            const seed = charIdx * 41 + row * 13 + col * 7;
            const shimmer = 0.72 + 0.28 * Math.sin(frame * 0.055 + seed * 0.65);
            const driftX = Math.sin(frame * 0.03 + seed) * 0.42;
            const driftY = Math.cos(frame * 0.035 + seed) * 0.42;
            const cx = charX + (col + 0.5) * cell + driftX;
            const cy = startY + (row + 0.5) * cell + driftY;
            const radius = Math.max(1.35, cell * 0.27) * (0.88 + 0.22 * shimmer);

            // Outer bloom
            ctx.beginPath();
            ctx.fillStyle = palette.glow;
            ctx.globalAlpha = 0.22 * shimmer;
            ctx.arc(cx, cy, radius * 2.25, 0, Math.PI * 2);
            ctx.fill();

            // Mid chromatic dot
            ctx.beginPath();
            ctx.fillStyle = palette.mid;
            ctx.globalAlpha = 0.78 * shimmer;
            ctx.arc(cx, cy, radius * 1.15, 0, Math.PI * 2);
            ctx.fill();

            // Specular starlight core
            ctx.beginPath();
            ctx.fillStyle = palette.core;
            ctx.globalAlpha = 0.96;
            ctx.arc(cx, cy, radius * 0.52, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      });

      ctx.restore();
      rafId = window.requestAnimationFrame(draw);
    };

    draw();
    return () => window.cancelAnimationFrame(rafId);
  }, [text, tone]);

  return (
    <canvas
      ref={canvasRef}
      aria-label={text}
      className="w-full h-[84px] sm:h-[96px] block select-none"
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
  const [pipActive, setPipActive] = useState(false);
  const [pipNote, setPipNote] = useState<string | null>(null);
  const [heroMode, setHeroMode] = useState<'AUTO' | 'EQUITY' | 'PNL'>('AUTO');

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

  // Full-viewport 60fps Living Cosmic Obsidian Canvas (nebula, drifting stars, rotating telemetry orbits)
  const bgPolarityRef = useRef({ isPositivePnl, hasPositions: liveRows.length > 0 });
  bgPolarityRef.current = { isPositivePnl, hasPositions: liveRows.length > 0 };

  useEffect(() => {
    const canvas = bgCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let tick = 0;
    const stars: StarParticle[] = Array.from({ length: 78 }, (_, idx) => {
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
      ctx.scale(dpr, dpr);

      // Deep space obsidian void
      ctx.fillStyle = '#020307';
      ctx.fillRect(0, 0, W, H);

      const { isPositivePnl: posPnl, hasPositions } = bgPolarityRef.current;
      const focalX = W * 0.5;
      const focalY = Math.min(H * 0.32, 270);

      // Primary living nebula bloom tinted by PnL state
      const nebula = ctx.createRadialGradient(
        focalX,
        focalY,
        14,
        focalX,
        focalY,
        Math.max(W, H) * 0.65
      );
      if (hasPositions && !posPnl) {
        nebula.addColorStop(0, 'rgba(244, 63, 94, 0.14)');
        nebula.addColorStop(0.35, 'rgba(30, 27, 75, 0.16)');
        nebula.addColorStop(1, 'rgba(2, 3, 7, 0)');
      } else {
        nebula.addColorStop(0, hasPositions ? 'rgba(16, 185, 129, 0.15)' : 'rgba(56, 189, 248, 0.14)');
        nebula.addColorStop(0.36, 'rgba(14, 116, 144, 0.11)');
        nebula.addColorStop(1, 'rgba(2, 3, 7, 0)');
      }
      ctx.fillStyle = nebula;
      ctx.fillRect(0, 0, W, H);

      // Secondary deep indigo horizon glow
      const bottomGlow = ctx.createRadialGradient(
        W * 0.82,
        H * 0.88,
        10,
        W * 0.82,
        H * 0.88,
        Math.max(W, H) * 0.45
      );
      bottomGlow.addColorStop(0, 'rgba(56, 189, 248, 0.08)');
      bottomGlow.addColorStop(1, 'rgba(2, 3, 7, 0)');
      ctx.fillStyle = bottomGlow;
      ctx.fillRect(0, 0, W, H);

      // Concentric rotating cosmic orbital rings around focal beacon
      const rings = [118, 195, 290, 410];
      rings.forEach((radius, rIdx) => {
        ctx.save();
        ctx.translate(focalX, focalY);
        ctx.rotate(tick * (rIdx % 2 === 0 ? 0.00055 : -0.00038) + rIdx * 1.1);

        ctx.beginPath();
        ctx.strokeStyle =
          rIdx === 0
            ? 'rgba(103, 232, 249, 0.14)'
            : 'rgba(148, 163, 184, 0.07)';
        ctx.lineWidth = rIdx === 0 ? 1.1 : 0.85;
        ctx.setLineDash(rIdx % 2 === 1 ? [4, 9] : []);
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Glowing satellite node on orbit
        const nodeAngle = rIdx * 2.1;
        const nx = Math.cos(nodeAngle) * radius;
        const ny = Math.sin(nodeAngle) * radius;
        ctx.beginPath();
        ctx.fillStyle =
          hasPositions && !posPnl
            ? 'rgba(251, 113, 133, 0.75)'
            : rIdx % 2 === 0
              ? 'rgba(52, 211, 153, 0.8)'
              : 'rgba(103, 232, 249, 0.8)';
        ctx.arc(nx, ny, rIdx === 0 ? 2.4 : 1.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });

      // Drifting cosmic starfield
      for (const s of stars) {
        s.x = (s.x + s.vx + 1) % 1;
        s.y = (s.y + s.vy + 1) % 1;
        const alpha = 0.22 + 0.55 * (0.5 + 0.5 * Math.sin(tick * 0.028 + s.phase));
        ctx.fillStyle =
          s.hue === 'cyan'
            ? `rgba(103, 232, 249, ${alpha})`
            : s.hue === 'emerald'
              ? `rgba(52, 211, 153, ${alpha})`
              : s.hue === 'indigo'
                ? `rgba(165, 180, 252, ${alpha * 0.85})`
                : `rgba(241, 245, 249, ${alpha * 0.9})`;
        ctx.beginPath();
        ctx.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(drawBackdrop);
    };

    drawBackdrop();
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  // Latest snapshot ref for spacecraft-HUD Floating PiP stream rendering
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

  // Upgraded Spacecraft-HUD Floating PiP Canvas (runs when user activates floating mini-window)
  useEffect(() => {
    if (!pipActive) return;
    const canvas = pipCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let tick = 0;

    const drawPiPFrame = () => {
      tick += 1;
      const W = canvas.width;
      const H = canvas.height;
      const s = snapRef.current;
      const pnlPos = s.totalFloatingPnl >= 0;

      // Deep space nebula backdrop
      const grad = ctx.createRadialGradient(W * 0.28, H * 0.34, 10, W * 0.5, H * 0.5, W * 0.78);
      grad.addColorStop(0, pnlPos ? '#072227' : '#250A17');
      grad.addColorStop(0.55, '#050A16');
      grad.addColorStop(1, '#020307');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      // Subtle starlight dust
      for (let i = 0; i < 32; i++) {
        const sx = (i * 97 + tick * 0.22) % W;
        const sy = (i * 59) % H;
        const a = 0.22 + 0.45 * Math.sin(tick * 0.05 + i);
        ctx.fillStyle = i % 3 === 0 ? `rgba(52, 211, 153, ${a})` : `rgba(103, 232, 249, ${a})`;
        ctx.beginPath();
        ctx.arc(sx, sy, i % 5 === 0 ? 1.5 : 0.9, 0, Math.PI * 2);
        ctx.fill();
      }

      // Top telemetry hairline & status
      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.fillStyle = '#67E8F9';
      ctx.fillText('ASTRAL OBSIDIAN HUD', 20, 28);

      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillStyle = s.isRealMode ? '#34D399' : '#38BDF8';
      const badgeText = s.serverAutopilotEnabled
        ? '24/7 CLOUD · REAL'
        : s.isRealMode
          ? 'BINANCE REAL'
          : 'VIRTUAL LIVE';
      ctx.fillText(badgeText, W - ctx.measureText(badgeText).width - 20, 28);

      // Right-side concentric orbital PnL gauge ring
      const gx = W - 78;
      const gy = 86;
      const gr = 36;
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 4;
      ctx.arc(gx, gy, gr, 0, Math.PI * 2);
      ctx.stroke();

      const avgProgress =
        s.rows.length > 0
          ? s.rows.reduce((sum, r) => sum + r.progress, 0) / s.rows.length
          : 38;
      ctx.beginPath();
      ctx.strokeStyle = pnlPos ? '#34D399' : '#FB7185';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.arc(
        gx,
        gy,
        gr,
        -Math.PI / 2,
        -Math.PI / 2 + (Math.PI * 2 * Math.max(8, Math.min(100, avgProgress))) / 100
      );
      ctx.stroke();
      ctx.lineCap = 'butt';

      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.fillStyle = '#F8FAFC';
      const countLbl = `${s.rows.length} POS`;
      ctx.fillText(countLbl, gx - ctx.measureText(countLbl).width / 2, gy + 4);

      // Luminous Equity + Floating PnL readout
      ctx.font = '700 38px "JetBrains Mono", monospace';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(`$${s.totalEquityUsd.toFixed(2)}`, 20, 82);

      ctx.font = '700 22px "JetBrains Mono", monospace';
      ctx.fillStyle = pnlPos ? '#34D399' : '#FB7185';
      ctx.fillText(
        `${pnlPos ? '+' : '-'}$${Math.abs(s.totalFloatingPnl).toFixed(2)}`,
        20,
        114
      );

      if (s.btcPrice > 0) {
        ctx.font = '600 12px "JetBrains Mono", monospace';
        ctx.fillStyle = s.btcChange >= 0 ? '#5EEAD4' : '#FDA4AF';
        ctx.fillText(
          `BTC $${formatPrice(s.btcPrice)} (${s.btcChange >= 0 ? '+' : ''}${s.btcChange.toFixed(1)}%)`,
          145,
          112
        );
      }

      // Luminous hairline divider
      const divGrad = ctx.createLinearGradient(20, 134, W - 20, 134);
      divGrad.addColorStop(0, 'rgba(56, 189, 248, 0.05)');
      divGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.35)');
      divGrad.addColorStop(1, 'rgba(56, 189, 248, 0.05)');
      ctx.strokeStyle = divGrad;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(20, 134);
      ctx.lineTo(W - 20, 134);
      ctx.stroke();

      // Active positions with live progress rails
      if (s.rows.length === 0) {
        ctx.font = '500 13px "JetBrains Mono", monospace';
        ctx.fillStyle = '#94A3B8';
        ctx.fillText(
          s.autoEnabled || s.serverAutopilotEnabled
            ? 'COSMIC RADAR HUNTING HIGH-CONVICTION SETUPS...'
            : 'NO OPEN POSITIONS · ENGINE STANDBY',
          20,
          178
        );
      } else {
        s.rows.slice(0, 3).forEach((row, idx) => {
          const y = 160 + idx * 37;
          const up = row.pnl >= 0;
          ctx.font = '700 14px "JetBrains Mono", monospace';
          ctx.fillStyle = '#F8FAFC';
          ctx.fillText(
            `${row.pos.symbol.replace('USDT', '')} ${row.pos.side} ${row.pos.leverage}x`,
            20,
            y
          );
          const rightTxt = `${up ? '+' : '-'}$${Math.abs(row.pnl).toFixed(2)} (${up ? '+' : ''}${row.roe.toFixed(1)}%)`;
          ctx.fillStyle = up ? '#34D399' : '#FB7185';
          ctx.fillText(rightTxt, W - ctx.measureText(rightTxt).width - 20, y);

          // Micro progress rail underneath
          const railW = W - 40;
          ctx.fillStyle = 'rgba(255,255,255,0.09)';
          ctx.fillRect(20, y + 7, railW, 3);
          ctx.fillStyle = up ? '#34D399' : '#FB7185';
          ctx.fillRect(20, y + 7, (railW * Math.max(4, Math.min(100, row.progress))) / 100, 3);
        });
      }

      rafId = window.requestAnimationFrame(drawPiPFrame);
    };

    drawPiPFrame();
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
            ? 'النافذة العائمة (PiP) مدعومة على Android Chrome وكمبيوتر Chrome/Edge. على آيفون افتح التطبيق المثبت مباشرة من الشاشة الرئيسية.'
            : 'Floating PiP is supported on Android Chrome & Desktop Chrome/Edge. On iPhone, launch directly from your Home Screen.'
        );
        return;
      }

      setPipActive(true);
      const stream = canvas.captureStream(15);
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
          ? 'المتصفح الحالي يقيّد النافذة العائمة — يمكنك تشغيل التطبيق كـ PWA مستقل على الشاشة الرئيسية.'
          : 'This browser restricts PiP — launch the standalone PWA directly from your Home Screen.'
      );
    }
  };

  const botIsRunning = autoEnabled || serverAutopilotEnabled;

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-[#020307] text-slate-100 overflow-hidden select-none">
      {/* Living 60fps Cosmic Obsidian Backdrop Canvas */}
      <canvas
        ref={bgCanvasRef}
        aria-hidden="true"
        className="fixed inset-0 w-full h-full pointer-events-none"
      />

      {/* Offscreen Canvas + Video for Spacecraft-HUD Floating PiP */}
      <canvas ref={pipCanvasRef} width={480} height={270} className="hidden" />
      <video ref={pipVideoRef} muted playsInline className="hidden" />

      {/* Minimal Top Telemetry Strip (Zero Clutter) */}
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

      {/* Scrollable Living Cosmic Body — Single Column on Mobile, Balanced 2-Column Command View on Desktop */}
      <main className="relative z-10 flex-1 overflow-y-auto px-4 sm:px-6 pb-28">
        <div className="w-full max-w-5xl mx-auto min-h-full flex flex-col lg:grid lg:grid-cols-12 lg:items-center gap-6 lg:gap-8 py-3 sm:py-6">
          {/* LEFT / TOP: Centerpiece Starlight Dot-Matrix Beacon + Clean Unboxed Telemetry */}
          <section className="lg:col-span-5 flex flex-col items-center text-center space-y-3">
            <button
              type="button"
              onClick={() =>
                setHeroMode((prev) =>
                  prev === 'AUTO' ? 'EQUITY' : prev === 'EQUITY' ? 'PNL' : 'AUTO'
                )
              }
              className="w-full max-w-[360px] cursor-pointer group focus:outline-none"
              title={
                lang === 'ar'
                  ? 'اضغط للتبديل بين الربح العائم وإجمالي الرصيد'
                  : 'Tap to switch between Floating PnL and Total Equity'
              }
            >
              <StarlightMatrixBeacon text={heroMatrixText} tone={heroTone} />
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

              {/* Clean unboxed typographic telemetry separated by hairline dots */}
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

          {/* RIGHT / BOTTOM: Orbital Active Positions Deck (with 48x48 SVG Target-Lock Rings) */}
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
                        ? 'فعّل البوت من الشريط السفلي أو افتح المجرة التفاعلية لمراقبة السوق لحظة بلحظة.'
                        : 'Enable the bot below or jump into the 360° Cosmos Observatory.'}
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-3">
                {liveRows.map(({ pos, livePrice, pnl, roe, progress, tk }) => {
                  const up = pnl >= 0;
                  const isLong = pos.side === 'LONG';
                  const beSecured =
                    pos.stopLoss > 0 &&
                    (isLong
                      ? pos.stopLoss >= pos.entryPrice * 0.9999
                      : pos.stopLoss <= pos.entryPrice * 1.0001);

                  // SVG Orbital Target-Lock Ring geometry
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
                        {/* Left: SVG Orbital Ring + Coin Symbol + Live Price */}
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
                                stroke={up ? '#34D399' : '#FB7185'}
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

                        {/* Right: Live PnL / ROE + 44x44 Thumb-Safe Close Button */}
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

                      {/* Hairline SL / BE Shield -> TP Telemetry & Progress Rail */}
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

      {/* Ergonomic Bottom Thumb-Zone Frosted Obsidian Dock (44px+ Touch Targets) */}
      <nav
        aria-label={lang === 'ar' ? 'تحكم ويدجت أوبسيدن' : 'Obsidian Widget Controls'}
        className="fixed inset-x-0 bottom-0 z-20 px-4 pb-[max(0.9rem,env(safe-area-inset-bottom))] pt-2 pointer-events-none"
      >
        <div className="w-full max-w-md mx-auto pointer-events-auto rounded-3xl bg-[#050B18]/85 backdrop-blur-xl border border-cyan-300/20 shadow-[0_16px_45px_-12px_rgba(0,0,0,0.85),0_0_24px_-12px_rgba(56,189,248,0.35)] p-1.5 grid grid-cols-4 gap-1.5">
          <button
            type="button"
            onClick={handleToggleFloatingPiP}
            className={`min-h-[48px] px-2 rounded-2xl flex flex-col items-center justify-center gap-1 text-[10px] font-semibold transition-all active:scale-95 cursor-pointer ${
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
            className={`min-h-[48px] px-2 rounded-2xl flex flex-col items-center justify-center gap-1 text-[10px] font-semibold transition-all active:scale-95 cursor-pointer ${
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
            className="min-h-[48px] px-2 rounded-2xl flex flex-col items-center justify-center gap-1 text-[10px] font-semibold text-cyan-100 hover:bg-cyan-500/15 border border-transparent hover:border-cyan-400/30 transition-all active:scale-95 cursor-pointer"
          >
            <Orbit className="w-4 h-4 text-cyan-300" />
            <span className="truncate">{lang === 'ar' ? 'المجرة' : 'Cosmos'}</span>
          </button>

          <button
            type="button"
            onClick={onExitToTerminal}
            className="min-h-[48px] px-2 rounded-2xl flex flex-col items-center justify-center gap-1 text-[10px] font-semibold text-slate-200 hover:bg-white/[0.06] border border-transparent transition-all active:scale-95 cursor-pointer"
          >
            <LayoutGrid className="w-4 h-4 text-slate-300" />
            <span className="truncate">{lang === 'ar' ? 'المنصة' : 'Terminal'}</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
