import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  CandlestickChart,
  Layers,
  Minimize2,
  Orbit,
  Pause,
  PictureInPicture2,
  Play,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Lang, MarketMode, TickerItem, VaultPosition } from '../types/market';
import { formatPrice } from '../lib/i18n';
import { cosmosAudio } from '../lib/cosmosAudio';
import { ObsidianMaskedChart } from './ObsidianMaskedChart';
import { ObsidianCosmosBubbles, getCoinSector } from './ObsidianCosmosBubbles';
import type { FlyToRequest } from './ObsidianCosmosBubbles';

interface ObsidianTheaterModeProps {
  lang: Lang;
  executionTarget: 'PAPER' | 'BINANCE';
  marketMode: MarketMode;
  binanceConnected: boolean;
  autoEnabled: boolean;
  totalEquityUsd: number;
  availableUsd: number;
  positions: VaultPosition[];
  tickers: TickerItem[];
  activeSymbol: string;
  activePrice: number;
  onSelectSymbol: (sym: string) => void;
  onClosePosition: (id: string, reason?: string) => void;
  onToggleAuto: () => void;
  onOpenMobileWidget?: () => void;
  onExit: () => void;
}

type FocusMode = 'BALANCE' | 'PNL' | 'TRADE';

interface MorphDot {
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
  ',': ['00000', '00000', '00000', '00000', '00100', '00100', '01000'],
  '$': ['00100', '01111', '10100', '01110', '00101', '11110', '00100'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '%': ['11001', '11010', '00100', '01000', '10110', '00110', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function sampleHeroGlyphPoints(
  text: string,
  centerX: number,
  centerY: number,
  maxWidth: number,
  maxHeight: number
): Array<{ x: number; y: number }> {
  const clean = text.slice(0, 11);
  const chars = clean.length;
  if (chars === 0) return [];

  const colsPerChar = 6;
  const totalCols = chars * colsPerChar - 1;
  const cell = Math.min(22, maxWidth / totalCols, maxHeight / 7);

  const totalW = totalCols * cell;
  const totalH = 7 * cell;
  const startX = centerX - totalW / 2;
  const startY = centerY - totalH / 2;

  const pts: Array<{ x: number; y: number }> = [];
  const sub = cell * 0.36;

  for (let c = 0; c < chars; c++) {
    const glyph = GLYPHS[clean[c]];
    if (!glyph) continue;
    for (let r = 0; r < 7; r++) {
      for (let col = 0; col < 5; col++) {
        if (glyph[r][col] === '1') {
          const bx = startX + (c * colsPerChar + col) * cell;
          const by = startY + r * cell;
          pts.push({ x: bx - sub, y: by - sub });
          pts.push({ x: bx + sub, y: by - sub });
          pts.push({ x: bx - sub, y: by + sub });
          pts.push({ x: bx + sub, y: by + sub });
        }
      }
    }
  }
  return pts;
}

export function ObsidianTheaterMode({
  lang,
  executionTarget,
  marketMode,
  binanceConnected,
  autoEnabled,
  totalEquityUsd,
  availableUsd,
  positions,
  tickers,
  activeSymbol,
  activePrice,
  onSelectSymbol,
  onClosePosition,
  onToggleAuto,
  onOpenMobileWidget,
  onExit,
}: ObsidianTheaterModeProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [focusMode, setFocusMode] = useState<FocusMode>(positions.length > 0 ? 'PNL' : 'BALANCE');
  const [focusedTradeId, setFocusedTradeId] = useState<string | null>(null);
  const [autoCycle, setAutoCycle] = useState<boolean>(true);
  const [showCosmosBubbles, setShowCosmosBubbles] = useState<boolean>(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => cosmosAudio.isEnabled());
  const [flyToRequest, setFlyToRequest] = useState<FlyToRequest | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  // Cleanly fade out ambient space drone when exiting Obsidian Mode
  useEffect(() => {
    return () => {
      cosmosAudio.setEnabled(false);
    };
  }, []);

  // Independent floating transparent chart cards: starts with one card per open trade!
  const [openChartSymbols, setOpenChartSymbols] = useState<string[]>(() =>
    positions.length > 0 ? Array.from(new Set(positions.map((p) => p.symbol))) : []
  );
  const [expandedChartSymbol, setExpandedChartSymbol] = useState<string | null>(null);
  const [focusedChartSymbol, setFocusedChartSymbol] = useState<string | null>(
    positions[0]?.symbol ?? null
  );
  const prevPositionsRef = useRef<VaultPosition[]>(positions);

  // Auto-open chart + Hyper-Jump + crystalline chime when a new trade opens or closes in profit!
  useEffect(() => {
    const prevList = prevPositionsRef.current;
    const prevSet = new Set(prevList.map((p) => p.symbol));
    const currentSet = new Set(positions.map((p) => p.symbol));

    const newlyOpened = positions.filter((p) => !prevSet.has(p.symbol));
    const newlyClosed = prevList.filter((p) => !currentSet.has(p.symbol));
    prevPositionsRef.current = positions;

    if (newlyOpened.length > 0) {
      const syms = newlyOpened.map((p) => p.symbol);
      setOpenChartSymbols((existing) => Array.from(new Set([...existing, ...syms])));
      setFlyToRequest({ symbol: syms[0], nonce: Date.now(), openChart: false });
      cosmosAudio.playTradeOpen();
    }

    if (newlyClosed.length > 0) {
      const closedInProfit = newlyClosed.some((p) => (p.unrealizedProfitUsd ?? 0) >= 0);
      if (closedInProfit) {
        cosmosAudio.playProfitChime();
      }
    }
  }, [positions]);

  // ESC closes expanded focus chart first; if none expanded, exits Obsidian Mode cleanly
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (expandedChartSymbol) {
          setExpandedChartSymbol(null);
        } else {
          onExit();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onExit, expandedChartSymbol]);

  const tickerMap = useMemo(() => new Map(tickers.map((tk) => [tk.symbol, tk])), [tickers]);

  // Exact real-time mark price & unrealized PnL (100% synced directly from Binance Futures when real!)
  const liveRows = useMemo(() => {
    return positions.map((pos) => {
      const hasRealMark =
        pos.isRealExchange && typeof pos.markPrice === 'number' && pos.markPrice > 0;
      const livePrice = hasRealMark
        ? (pos.markPrice as number)
        : tickerMap.get(pos.symbol)?.price ??
          (pos.symbol === activeSymbol && activePrice > 0 ? activePrice : pos.entryPrice);

      const pnl =
        pos.isRealExchange && typeof pos.unrealizedProfitUsd === 'number'
          ? pos.unrealizedProfitUsd
          : Math.max(
              -pos.marginUsd,
              ((pos.side === 'LONG'
                ? livePrice - pos.entryPrice
                : pos.entryPrice - livePrice) /
                pos.entryPrice) *
                pos.notionalUsd
            );
      const roe = pos.marginUsd > 0 ? (pnl / pos.marginUsd) * 100 : 0;
      const span = Math.abs(pos.takeProfit - pos.stopLoss) || 1;
      const progress =
        pos.side === 'LONG'
          ? ((livePrice - pos.stopLoss) / span) * 100
          : ((pos.stopLoss - livePrice) / span) * 100;
      return {
        pos,
        livePrice,
        pnl,
        roe,
        progress: Math.min(100, Math.max(0, progress)),
      };
    });
  }, [positions, tickerMap, activeSymbol, activePrice]);

  const positionBySymbol = useMemo(() => {
    const map = new Map<string, (typeof liveRows)[number]>();
    for (const row of liveRows) {
      map.set(row.pos.symbol, row);
    }
    return map;
  }, [liveRows]);

  const totalFloatingPnl = useMemo(
    () => liveRows.reduce((sum, r) => sum + r.pnl, 0),
    [liveRows]
  );

  // Gentle auto-cycle between Balance and Floating PnL / Open Trade every 7.5s
  useEffect(() => {
    if (!autoCycle) return;
    const timer = window.setInterval(() => {
      if (liveRows.length === 0) {
        setFocusMode('BALANCE');
        return;
      }
      setFocusMode((prev) => {
        if (prev === 'BALANCE') return 'PNL';
        if (prev === 'PNL') {
          setFocusedTradeId(liveRows[0]?.pos.id ?? null);
          return 'TRADE';
        }
        return 'BALANCE';
      });
    }, 7500);
    return () => window.clearInterval(timer);
  }, [autoCycle, liveRows]);

  const focusedRow = useMemo(() => {
    if (liveRows.length === 0) return null;
    if (focusedTradeId) {
      return liveRows.find((r) => r.pos.id === focusedTradeId) ?? liveRows[0];
    }
    return liveRows[0];
  }, [liveRows, focusedTradeId]);

  const isRealMode = executionTarget === 'BINANCE' && binanceConnected;

  // Dynamic Giant Obsidian Particle Sculpture payload
  const heroFormation = useMemo(() => {
    if (focusMode === 'TRADE' && focusedRow) {
      const sign = focusedRow.pnl >= 0 ? '+' : '-';
      return {
        glyphText: `${sign}$${Math.abs(focusedRow.pnl).toFixed(2)}`,
        mood: (focusedRow.pnl >= 0 ? 'profit' : 'loss') as 'profit' | 'loss' | 'cosmic',
        kicker: `${focusedRow.pos.symbol.replace('USDT', '')}/USDT · ${focusedRow.pos.side} ${focusedRow.pos.leverage}x`,
        subline: `${focusedRow.roe >= 0 ? '+' : ''}${focusedRow.roe.toFixed(2)}% ROE · ${lang === 'ar' ? 'دخول' : 'Entry'} $${formatPrice(focusedRow.pos.entryPrice)} → $${formatPrice(focusedRow.livePrice)}`,
      };
    }
    if (focusMode === 'PNL' && liveRows.length > 0) {
      const sign = totalFloatingPnl >= 0 ? '+' : '-';
      return {
        glyphText: `${sign}$${Math.abs(totalFloatingPnl).toFixed(2)}`,
        mood: (totalFloatingPnl >= 0 ? 'profit' : 'loss') as 'profit' | 'loss' | 'cosmic',
        kicker:
          lang === 'ar'
            ? `الربح العائم المباشر · ${liveRows.length} صفقة مفتوحة`
            : `Live Floating PnL · ${liveRows.length} Open`,
        subline:
          lang === 'ar'
            ? `الرصيد الإجمالي $${totalEquityUsd.toFixed(2)} · المتاح $${availableUsd.toFixed(2)}`
            : `Total Equity $${totalEquityUsd.toFixed(2)} · Free $${availableUsd.toFixed(2)}`,
      };
    }
    return {
      glyphText: `$${totalEquityUsd.toFixed(2)}`,
      mood: 'cosmic' as const,
      kicker: isRealMode
        ? lang === 'ar'
          ? 'الرصيد الإجمالي الحقيقي · Binance Mainnet'
          : 'Total Real Balance · Binance Mainnet'
        : lang === 'ar'
          ? 'إجمالي الرصيد الافتراضي الحي'
          : 'Total Live Virtual Equity',
      subline:
        liveRows.length > 0
          ? `${lang === 'ar' ? 'الربح العائم' : 'Floating PnL'} ${totalFloatingPnl >= 0 ? '+' : ''}$${totalFloatingPnl.toFixed(2)} · ${liveRows.length} ${lang === 'ar' ? 'صفقة نشطة' : 'active'}`
          : lang === 'ar'
            ? `متاح للتداول $${availableUsd.toFixed(2)} · ${autoEnabled ? 'المحرك المؤتمت نشط' : 'جاهز للتشغيل'}`
            : `Available $${availableUsd.toFixed(2)} · ${autoEnabled ? 'Auto Engine Active' : 'Ready'}`,
    };
  }, [
    focusMode,
    focusedRow,
    liveRows.length,
    totalFloatingPnl,
    totalEquityUsd,
    availableUsd,
    isRealMode,
    autoEnabled,
    lang,
  ]);

  // Layout mode for the giant particle sculpture so it always glides smoothly into unobstructed cosmic space
  const sculptureLayout: 'center' | 'elevated' | 'top' = expandedChartSymbol
    ? 'top'
    : openChartSymbols.length > 0
      ? 'elevated'
      : 'center';

  const formationRef = useRef(heroFormation);
  formationRef.current = heroFormation;
  const layoutRef = useRef(sculptureLayout);
  layoutRef.current = sculptureLayout;
  const shockRef = useRef<number>(0);
  const lastGlyphRef = useRef<string>(heroFormation.glyphText);

  useEffect(() => {
    if (heroFormation.glyphText !== lastGlyphRef.current) {
      shockRef.current = 1;
      lastGlyphRef.current = heroFormation.glyphText;
    }
  }, [heroFormation.glyphText]);

  // 100% Transparent Overlay Canvas strictly for Giant Morphing Particle Sculpture & Shockwaves
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = window.innerWidth;
    let height = window.innerHeight;

    const POOL = 780;
    const dots: MorphDot[] = Array.from({ length: POOL }, (_, i) => ({
      x: width * 0.5 + Math.cos(i * 2.39996) * 200,
      y: height * 0.36 + Math.sin(i * 2.39996) * 140,
      vx: 0,
      vy: 0,
      tx: width * 0.5,
      ty: height * 0.36,
      active: false,
      orbitAngle: i * 2.39996,
      orbitRadius: 115 + (i % 9) * 28,
      orbitSpeed: 0.002 + (i % 5) * 0.0007,
      size: i % 6 === 0 ? 2.15 : 1.65,
      phase: i * 0.37,
    }));

    let currentText = '';
    let lastLayout = layoutRef.current;

    const getCenterY = (lay: 'center' | 'elevated' | 'top') => {
      if (lay === 'top') return height * 0.16;
      if (lay === 'elevated') return height * 0.195;
      return height * 0.43;
    };

    const assignTargets = (text: string, lay: 'center' | 'elevated' | 'top') => {
      const heroCx = width * 0.5;
      const heroCy = getCenterY(lay);
      const maxW =
        lay === 'center'
          ? Math.min(width * 0.72, 680)
          : lay === 'elevated'
            ? Math.min(width * 0.58, 520)
            : Math.min(width * 0.5, 440);
      const maxH =
        lay === 'center'
          ? Math.min(height * 0.28, 190)
          : lay === 'elevated'
            ? Math.min(height * 0.17, 130)
            : Math.min(height * 0.14, 108);
      const pts = sampleHeroGlyphPoints(text, heroCx, heroCy, maxW, maxH);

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

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      assignTargets(formationRef.current.glyphText, layoutRef.current);
    };

    syncSize();
    window.addEventListener('resize', syncSize);

    let rafId = 0;
    let t = 0;

    const draw = () => {
      if (!reducedMotion) t += 1;

      const form = formationRef.current;
      const lay = layoutRef.current;
      if (form.glyphText !== currentText || lay !== lastLayout) {
        currentText = form.glyphText;
        lastLayout = lay;
        assignTargets(currentText, lay);
      }

      const shock = shockRef.current;
      if (shock > 0.005) shockRef.current *= 0.94;
      else shockRef.current = 0;

      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = getCenterY(lay);

      const moodRgb =
        form.mood === 'profit'
          ? '0, 245, 184'
          : form.mood === 'loss'
            ? '255, 46, 99'
            : '56, 189, 248';

      const auraR = Math.min(width, height) * ((lay === 'center' ? 0.28 : 0.21) + shock * 0.08);
      const aura = ctx.createRadialGradient(cx, cy, 12, cx, cy, auraR);
      aura.addColorStop(0, `rgba(${moodRgb}, ${0.13 + shock * 0.13})`);
      aura.addColorStop(0.55, `rgba(99, 102, 241, ${0.045 + shock * 0.045})`);
      aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = aura;
      ctx.fillRect(0, 0, width, height);

      if (shock > 0.02) {
        const ringR = (1 - shock) * Math.max(width, height) * 0.36 + 44;
        ctx.strokeStyle = `rgba(${moodRgb}, ${shock * 0.45})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }

      for (let i = 0; i < POOL; i++) {
        const d = dots[i];
        if (d.active) {
          if (reducedMotion) {
            d.x = d.tx;
            d.y = d.ty;
          } else {
            const dx = d.tx - d.x;
            const dy = d.ty - d.y;
            d.vx = (d.vx + dx * 0.072) * 0.78;
            d.vy = (d.vy + dy * 0.072) * 0.78;
            d.x += d.vx;
            d.y += d.vy;
          }

          const shimmer = 0.8 + 0.2 * Math.sin(t * 0.085 + d.phase);
          const jx = reducedMotion ? 0 : Math.cos(t * 0.05 + d.phase) * (0.45 + shock * 2.0);
          const jy = reducedMotion ? 0 : Math.sin(t * 0.06 + d.phase) * (0.45 + shock * 2.0);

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

          if (i % 9 === 0 && shimmer > 0.88) {
            ctx.fillStyle = `rgba(${moodRgb}, ${0.22 * shimmer})`;
            ctx.beginPath();
            ctx.arc(d.x + jx, d.y + jy, 4.8, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          const ang = d.orbitAngle + t * d.orbitSpeed;
          const curve = 1 + 0.2 * Math.cos(ang * 4 - t * 0.008);
          const rScale = lay === 'center' ? 1 : 0.65;
          const ox = cx + Math.cos(ang) * d.orbitRadius * rScale * curve;
          const oy = cy + Math.sin(ang) * d.orbitRadius * rScale * 0.56 * curve;
          d.x += (ox - d.x) * 0.06;
          d.y += (oy - d.y) * 0.06;

          const tw = 0.45 + 0.45 * Math.sin(t * 0.05 + d.phase);
          ctx.fillStyle =
            i % 3 === 0
              ? `rgba(${moodRgb}, ${0.28 * tw})`
              : `rgba(165, 180, 252, ${0.22 * tw})`;
          ctx.beginPath();
          ctx.arc(d.x, d.y, 1.05, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncSize);
    };
  }, []);

  // Clicking a cosmic live crypto bubble opens its own independent transparent forecast chart card!
  const handleSelectCoinBubble = useCallback(
    (ticker: TickerItem) => {
      onSelectSymbol(ticker.symbol);
      const posRow = positionBySymbol.get(ticker.symbol);
      if (posRow) {
        setAutoCycle(false);
        setFocusedTradeId(posRow.pos.id);
        setFocusMode('TRADE');
      }
      setFocusedChartSymbol(ticker.symbol);
      setOpenChartSymbols((prev) => {
        if (prev.includes(ticker.symbol)) {
          // If already open in the floating grid, smoothly zoom it into expanded focus!
          setExpandedChartSymbol(ticker.symbol);
          cosmosAudio.playChartAction('expand');
          return prev;
        }
        // Keep grid clean (max 6 independent cards) — append newest coin cleanly
        return [...prev.slice(-5), ticker.symbol];
      });
    },
    [onSelectSymbol, positionBySymbol]
  );

  const handleCloseChartCard = useCallback((sym: string) => {
    cosmosAudio.playChartAction('close');
    setOpenChartSymbols((prev) => prev.filter((s) => s !== sym));
    setExpandedChartSymbol((prev) => (prev === sym ? null : prev));
  }, []);

  const handleToggleAllTradeCharts = useCallback(() => {
    if (openChartSymbols.length > 0) {
      cosmosAudio.playChartAction('close');
      setOpenChartSymbols([]);
      setExpandedChartSymbol(null);
    } else if (positions.length > 0) {
      cosmosAudio.playChartAction('open');
      setOpenChartSymbols(Array.from(new Set(positions.map((p) => p.symbol))));
    } else {
      cosmosAudio.playChartAction('open');
      setOpenChartSymbols([activeSymbol]);
    }
  }, [openChartSymbols.length, positions, activeSymbol]);

  const visibleCharts = expandedChartSymbol ? [expandedChartSymbol] : openChartSymbols;

  const gridClass =
    visibleCharts.length === 1
      ? 'grid-cols-1 max-w-[560px]'
      : visibleCharts.length === 2
        ? 'grid-cols-1 md:grid-cols-2 max-w-[1060px]'
        : 'grid-cols-1 md:grid-cols-2 max-w-[1180px]';

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col justify-between overflow-hidden select-none bg-transparent"
      role="dialog"
      aria-modal="true"
      aria-label={lang === 'ar' ? 'وضع أوبسيدن الفضائي' : 'Obsidian Cosmos Mode'}
    >
      {/* Layer 1 (z-5): Interactive 360° Free-Roaming Galactic Observatory & Liquidity Pulse Radar */}
      {showCosmosBubbles && (
        <ObsidianCosmosBubbles
          lang={lang}
          tickers={tickers}
          positions={positions}
          openChartSymbols={openChartSymbols}
          hasExpandedChart={expandedChartSymbol !== null}
          sculptureLayout={sculptureLayout}
          flyToRequest={flyToRequest}
          onSelectBubble={handleSelectCoinBubble}
        />
      )}

      {/* Layer 2 (z-8): Transparent Canvas strictly for Giant Morphing Particle Sculpture & Shockwaves */}
      <canvas
        ref={canvasRef}
        className="pointer-events-none absolute inset-0 z-[8] w-full h-full"
      />

      {/* Layer 3 (z-20): Clean Uncluttered Top Bar (Single crisp row on mobile, full controls on desktop) */}
      <div className="relative z-20 px-3 sm:px-4 lg:px-8 pt-[max(0.75rem,env(safe-area-inset-top))] pb-1.5 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-mono-num min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-bold text-white tracking-tight whitespace-nowrap">
              <Sparkles className="w-4 h-4 text-cyan-300 shrink-0" />
              <span>{lang === 'ar' ? 'أوبسيدن' : 'OBSIDIAN'}</span>
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <strong dir="ltr" className="text-white text-xs sm:text-sm whitespace-nowrap">
              ${totalEquityUsd.toFixed(2)}
            </strong>
            <span
              dir="ltr"
              className={`hidden sm:inline text-xs font-semibold whitespace-nowrap ${
                totalFloatingPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              ({totalFloatingPnl >= 0 ? '+' : '-'}${Math.abs(totalFloatingPnl).toFixed(2)})
            </span>
            <span className="hidden lg:inline text-slate-500" aria-hidden="true">·</span>
            <span className={`hidden lg:inline ${isRealMode ? 'text-emerald-300 font-semibold' : 'text-cyan-300'}`}>
              {isRealMode ? 'Binance Mainnet' : lang === 'ar' ? 'افتراضي حي' : 'Virtual Live'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Compact Mobile Controls Drawer Trigger */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className={`lg:hidden min-h-[38px] min-w-[38px] px-2.5 rounded-lg text-xs font-medium backdrop-blur-md border flex items-center justify-center gap-1 cursor-pointer ${
                mobileMenuOpen
                  ? 'border-cyan-400/50 bg-cyan-500/20 text-white'
                  : 'border-white/15 bg-slate-950/45 text-slate-200'
              }`}
              aria-label="Toggle Obsidian Controls"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-300" />
            </button>

            {/* Direct Obsidian Mobile / Floating PiP Widget Button */}
            {onOpenMobileWidget && (
              <button
                type="button"
                onClick={onOpenMobileWidget}
                className="min-h-[38px] lg:min-h-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium backdrop-blur-md border border-cyan-400/35 bg-cyan-500/12 hover:bg-cyan-500/22 text-cyan-100 transition-colors cursor-pointer whitespace-nowrap"
                title={lang === 'ar' ? 'فتح ويدجت أوبسيدن الحي / العائم للموبايل' : 'Open Obsidian Live / Floating PiP Widget'}
              >
                <PictureInPicture2 className="w-3.5 h-3.5 text-cyan-300" />
                <span className="hidden sm:inline">{lang === 'ar' ? 'ويدجت' : 'Widget'}</span>
              </button>
            )}

            {/* Desktop Inline Controls */}
            <div className="hidden lg:flex items-center gap-1.5">
              <div className="flex items-center bg-slate-950/35 backdrop-blur-md p-0.5 rounded-lg border border-white/12 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setAutoCycle(false);
                    setFocusMode('BALANCE');
                  }}
                  className={`px-2 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    focusMode === 'BALANCE'
                      ? 'bg-cyan-400/20 text-cyan-200 font-semibold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {lang === 'ar' ? 'الرصيد' : 'Balance'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAutoCycle(false);
                    setFocusMode('PNL');
                  }}
                  className={`px-2 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    focusMode === 'PNL'
                      ? 'bg-emerald-400/20 text-emerald-200 font-semibold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {lang === 'ar' ? 'العائم' : 'PnL'}
                </button>
                <button
                  type="button"
                  onClick={() => setAutoCycle((v) => !v)}
                  className={`px-2 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    autoCycle
                      ? 'bg-indigo-400/25 text-indigo-200 font-medium'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {lang === 'ar' ? 'تلقائي' : 'Auto'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowCosmosBubbles((v) => !v)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium backdrop-blur-md border transition-colors cursor-pointer whitespace-nowrap ${
                  showCosmosBubbles
                    ? 'border-sky-400/45 bg-sky-500/16 text-sky-100'
                    : 'border-white/15 bg-slate-950/35 text-slate-300 hover:text-white'
                }`}
              >
                <Orbit className="w-3.5 h-3.5 text-sky-300" />
                <span>{lang === 'ar' ? 'العملات' : 'Bubbles'}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleAllTradeCharts}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium backdrop-blur-md border transition-colors cursor-pointer whitespace-nowrap ${
                  openChartSymbols.length > 0
                    ? 'border-cyan-400/45 bg-cyan-500/16 text-cyan-100'
                    : 'border-white/15 bg-slate-950/35 text-slate-300 hover:text-white'
                }`}
              >
                {openChartSymbols.length > 1 ? (
                  <Layers className="w-3.5 h-3.5 text-cyan-300" />
                ) : (
                  <CandlestickChart className="w-3.5 h-3.5 text-cyan-300" />
                )}
                <span>
                  {openChartSymbols.length > 0
                    ? lang === 'ar'
                      ? `الشارتات (${openChartSymbols.length})`
                      : `Charts (${openChartSymbols.length})`
                    : lang === 'ar'
                      ? `الشارتات (${positions.length || 1})`
                      : `Charts (${positions.length || 1})`}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setSoundEnabled(cosmosAudio.setEnabled(!soundEnabled))}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium backdrop-blur-md border transition-colors cursor-pointer whitespace-nowrap ${
                  soundEnabled
                    ? 'border-violet-400/50 bg-violet-500/18 text-violet-100'
                    : 'border-white/15 bg-slate-950/35 text-slate-300 hover:text-white'
                }`}
                title={lang === 'ar' ? 'موسيقى فضائية تفاعلية' : 'Live Cosmic Music'}
              >
                {soundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5 text-violet-300" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-slate-400" />
                )}
              </button>

              <button
                type="button"
                onClick={onToggleAuto}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold backdrop-blur-md border transition-colors cursor-pointer whitespace-nowrap ${
                  autoEnabled
                    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                    : 'border-white/15 bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                {autoEnabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{autoEnabled ? (lang === 'ar' ? 'البوت نشط' : 'Bot On') : (lang === 'ar' ? 'تشغيل' : 'Start')}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onExit}
              className="min-h-[38px] lg:min-h-0 flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold border border-cyan-400/40 bg-slate-950/50 hover:bg-cyan-400/20 text-white backdrop-blur-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Minimize2 className="w-3.5 h-3.5 text-cyan-300" />
              <span className="hidden sm:inline">{lang === 'ar' ? 'العودة' : 'Exit'}</span>
            </button>
          </div>
        </div>

        {/* Clean Expandable Mobile Obsidian Controls Sheet */}
        {mobileMenuOpen && (
          <div className="lg:hidden rounded-2xl bg-[#040816]/90 backdrop-blur-xl border border-cyan-400/25 p-2.5 flex flex-wrap items-center gap-1.5 shadow-2xl">
            <button
              type="button"
              onClick={handleToggleAllTradeCharts}
              className={`min-h-[36px] flex items-center gap-1.5 px-2.5 rounded-lg text-xs border cursor-pointer ${
                openChartSymbols.length > 0
                  ? 'border-cyan-400/45 bg-cyan-500/18 text-cyan-100'
                  : 'border-white/12 bg-white/[0.04] text-slate-300'
              }`}
            >
              <CandlestickChart className="w-3.5 h-3.5 text-cyan-300" />
              <span>{lang === 'ar' ? `الشارتات (${openChartSymbols.length || positions.length || 1})` : 'Charts'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowCosmosBubbles((v) => !v)}
              className={`min-h-[36px] flex items-center gap-1.5 px-2.5 rounded-lg text-xs border cursor-pointer ${
                showCosmosBubbles
                  ? 'border-sky-400/45 bg-sky-500/18 text-sky-100'
                  : 'border-white/12 bg-white/[0.04] text-slate-300'
              }`}
            >
              <Orbit className="w-3.5 h-3.5 text-sky-300" />
              <span>{lang === 'ar' ? 'العملات' : 'Bubbles'}</span>
            </button>
            <button
              type="button"
              onClick={() => setSoundEnabled(cosmosAudio.setEnabled(!soundEnabled))}
              className={`min-h-[36px] flex items-center gap-1.5 px-2.5 rounded-lg text-xs border cursor-pointer ${
                soundEnabled
                  ? 'border-violet-400/50 bg-violet-500/18 text-violet-100'
                  : 'border-white/12 bg-white/[0.04] text-slate-300'
              }`}
            >
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-violet-300" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
              <span>{lang === 'ar' ? 'موسيقى' : 'Music'}</span>
            </button>
            <button
              type="button"
              onClick={onToggleAuto}
              className={`min-h-[36px] flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                autoEnabled
                  ? 'border-emerald-400/45 bg-emerald-500/18 text-emerald-200'
                  : 'border-white/12 bg-white/10 text-white'
              }`}
            >
              {autoEnabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{autoEnabled ? (lang === 'ar' ? 'إيقاف البوت' : 'Pause Bot') : (lang === 'ar' ? 'تشغيل البوت' : 'Start Bot')}</span>
            </button>
            <div className="flex items-center bg-white/[0.04] p-0.5 rounded-lg border border-white/10 text-[11px]">
              {(['BALANCE', 'PNL'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setAutoCycle(false);
                    setFocusMode(m);
                  }}
                  className={`min-h-[32px] px-2 rounded-md cursor-pointer ${
                    focusMode === m ? 'bg-cyan-400/20 text-cyan-200 font-semibold' : 'text-slate-300'
                  }`}
                >
                  {m === 'BALANCE' ? (lang === 'ar' ? 'الرصيد' : 'Bal') : (lang === 'ar' ? 'العائم' : 'PnL')}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Central Cosmic Arena: Quiet Caption Under Giant Particle Sculpture + Independent Transparent Forecast Chart Cards */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-end pb-2.5 px-4 lg:px-8 gap-2 pointer-events-none">
        {/* Quiet Floating Sculpture Caption */}
        <div
          className={`text-center space-y-0.5 transition-all duration-300 ${
            openChartSymbols.length === 0 ? 'mb-8' : 'mb-0.5'
          }`}
        >
          <div className="text-xs sm:text-sm font-medium tracking-wide text-cyan-100/95 drop-shadow">
            {heroFormation.kicker}
          </div>
          <div dir="ltr" className="text-[11px] font-mono-num text-slate-300/90">
            {heroFormation.subline}
          </div>
          {openChartSymbols.length === 0 && showCosmosBubbles && (
            <div className="text-[11px] text-sky-200/75 pt-1">
              {lang === 'ar'
                ? 'استخدم عجلة الماوس للزوم أو اضغط على أي فقاعة عملة لعرض شارتها الشفاف بمسار التنبؤ'
                : 'Scroll to zoom cosmos or click any live coin bubble to open its transparent forecast chart'}
            </div>
          )}
        </div>

        {/* Separated Independent Transparent Forecast Chart Cards (Empty Gaps Stay Pointer-Through to Bubbles!) */}
        {visibleCharts.length > 0 && (
          <div className="w-full max-h-[55vh] overflow-y-auto px-1 py-1 pointer-events-none">
            {expandedChartSymbol ? (
              <div className="w-full flex justify-center pointer-events-none">
                {(() => {
                  const sym = expandedChartSymbol;
                  const row = positionBySymbol.get(sym);
                  const tk = tickerMap.get(sym);
                  const sector = getCoinSector(sym, tk?.sector);
                  return (
                    <div className="pointer-events-auto w-full max-w-[920px]">
                      <ObsidianMaskedChart
                        key={sym}
                        symbol={sym}
                        marketMode={marketMode}
                        activePosition={row?.pos ?? null}
                        livePrice={row?.livePrice ?? tk?.price ?? activePrice}
                        change24h={tk?.change24h}
                        logoUrl={tk?.logoUrl}
                        sectorLabel={lang === 'ar' ? sector.nameAr : sector.nameEn}
                        sectorColor={sector.color}
                        lang={lang}
                        size="expanded"
                        isFocused={true}
                        onToggleSize={() => {
                          cosmosAudio.playChartAction('close');
                          setExpandedChartSymbol(null);
                        }}
                        onClose={() => handleCloseChartCard(sym)}
                      />
                    </div>
                  );
                })()}
              </div>
            ) : (
              <div className={`mx-auto w-full grid ${gridClass} gap-3.5 pointer-events-none`}>
                {visibleCharts.map((sym) => {
                  const row = positionBySymbol.get(sym);
                  const tk = tickerMap.get(sym);
                  const sector = getCoinSector(sym, tk?.sector);
                  const cardSize = visibleCharts.length <= 2 ? 'medium' : 'compact';
                  return (
                    <div key={sym} className="pointer-events-auto min-w-0">
                      <ObsidianMaskedChart
                        symbol={sym}
                        marketMode={marketMode}
                        activePosition={row?.pos ?? null}
                        livePrice={row?.livePrice ?? tk?.price ?? activePrice}
                        change24h={tk?.change24h}
                        logoUrl={tk?.logoUrl}
                        sectorLabel={lang === 'ar' ? sector.nameAr : sector.nameEn}
                        sectorColor={sector.color}
                        lang={lang}
                        size={cardSize}
                        isFocused={focusedChartSymbol === sym}
                        onFocus={() => {
                          setFocusedChartSymbol(sym);
                          onSelectSymbol(sym);
                          if (row) {
                            setAutoCycle(false);
                            setFocusedTradeId(row.pos.id);
                            setFocusMode('TRADE');
                          }
                        }}
                        onToggleSize={() => {
                          cosmosAudio.playChartAction('expand');
                          setExpandedChartSymbol(sym);
                        }}
                        onClose={() => handleCloseChartCard(sym)}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Floating Open Positions Deck (Sheer Obsidian Glass — Lets Cosmic Starfield Shine!) */}
      <div className="relative z-20 px-4 lg:px-8 pb-4 w-full max-w-[1360px] mx-auto">
        {liveRows.length === 0 ? (
          <div className="max-w-xl mx-auto rounded-2xl bg-[#040712]/38 backdrop-blur-md border border-white/[0.12] px-5 py-3 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <span
                className="w-7 h-7 rounded-lg bg-cyan-400/12 border border-cyan-400/30 flex items-center justify-center text-cyan-300 text-sm shrink-0"
                aria-hidden="true"
              >
                ✦
              </span>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-semibold text-white truncate">
                  {lang === 'ar'
                    ? 'لا توجد صفقات مفتوحة حالياً — اضغط على أي فقاعة عملة بالفضاء لعرض شارتها'
                    : 'No Open Positions — Click any cosmic coin bubble to open its forecast chart'}
                </div>
                <div dir="ltr" className="text-[11px] font-mono-num text-slate-300 truncate">
                  Equity ${totalEquityUsd.toFixed(2)} · Free ${availableUsd.toFixed(2)}
                </div>
              </div>
            </div>
            {!autoEnabled && (
              <button
                type="button"
                onClick={onToggleAuto}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                {lang === 'ar' ? 'تشغيل البوت' : 'Start Bot'}
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
            {liveRows.map(({ pos, livePrice, pnl, roe, progress }) => {
              const isProfit = pnl >= 0;
              const isLong = pos.side === 'LONG';
              const isSelected = focusMode === 'TRADE' && focusedRow?.pos.id === pos.id;
              const hasOpenCard = openChartSymbols.includes(pos.symbol);
              const tk = tickerMap.get(pos.symbol);
              const sec = getCoinSector(pos.symbol, tk?.sector);
              return (
                <div
                  key={pos.id}
                  onClick={() => {
                    setAutoCycle(false);
                    setFocusedTradeId(pos.id);
                    setFocusMode('TRADE');
                    setFocusedChartSymbol(pos.symbol);
                    onSelectSymbol(pos.symbol);
                    setOpenChartSymbols((prev) =>
                      prev.includes(pos.symbol) ? prev : [...prev, pos.symbol]
                    );
                    setFlyToRequest({ symbol: pos.symbol, nonce: Date.now(), openChart: false });
                  }}
                  className={`rounded-2xl backdrop-blur-md border px-3.5 py-2.5 transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-cyan-500/12 border-cyan-400/55 shadow-[0_0_24px_-8px_rgba(34,211,238,0.45)]'
                      : 'bg-[#040712]/36 border-white/[0.12] hover:border-cyan-400/35'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 font-mono-num">
                    <div>
                      <div className="flex items-center gap-1.5">
                        {tk?.logoUrl ? (
                          <img
                            src={tk.logoUrl}
                            alt={pos.symbol}
                            className="w-4 h-4 rounded-full shrink-0 bg-white/10"
                          />
                        ) : (
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: sec.color }}
                            title={lang === 'ar' ? sec.nameAr : sec.nameEn}
                          />
                        )}
                        <span className="text-sm font-bold text-white">
                          {pos.symbol.replace('USDT', '')}/USDT
                        </span>
                        <span
                          className={`text-[11px] font-semibold flex items-center ${
                            isLong ? 'text-emerald-300' : 'text-rose-300'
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
                      <div dir="ltr" className="text-[10px] text-slate-300 mt-0.5 text-start">
                        ${formatPrice(pos.entryPrice)} →{' '}
                        <span className="text-white font-semibold">${formatPrice(livePrice)}</span>
                      </div>
                    </div>

                    <div className="flex items-start gap-1.5">
                      <div dir="ltr" className="text-end">
                        <div
                          className={`text-sm font-bold ${
                            isProfit ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                        >
                          {isProfit ? '+' : '-'}${Math.abs(pnl).toFixed(2)}
                        </div>
                        <div
                          className={`text-[10px] ${
                            isProfit ? 'text-emerald-300/85' : 'text-rose-300/85'
                          }`}
                        >
                          {isProfit ? '+' : ''}
                          {roe.toFixed(2)}%
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (expandedChartSymbol === pos.symbol) {
                            setExpandedChartSymbol(null);
                          } else {
                            setOpenChartSymbols((prev) =>
                              prev.includes(pos.symbol) ? prev : [...prev, pos.symbol]
                            );
                            setExpandedChartSymbol(pos.symbol);
                          }
                        }}
                        className={`p-1 rounded-md transition-colors cursor-pointer ${
                          hasOpenCard
                            ? 'bg-cyan-400/18 text-cyan-200 hover:bg-cyan-400/30'
                            : 'bg-white/[0.08] text-slate-300 hover:text-white'
                        }`}
                        title={
                          lang === 'ar'
                            ? 'تكبير شارت هذه الصفقة بالتنبؤ والنماذج'
                            : 'Expand Trade Forecast Chart'
                        }
                      >
                        <CandlestickChart className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onClosePosition(pos.id, isProfit ? 'MANUAL_TP' : 'MANUAL_CLOSE');
                        }}
                        className="p-1 rounded-md bg-white/[0.08] hover:bg-emerald-400 hover:text-slate-950 text-slate-200 transition-colors cursor-pointer"
                        title={
                          isProfit
                            ? lang === 'ar'
                              ? 'جني الربح الآن'
                              : 'Take Profit'
                            : lang === 'ar'
                              ? 'إغلاق الصفقة'
                              : 'Close Trade'
                        }
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Sleek SL -> Live -> TP Holographic Progress Laser */}
                  <div className="mt-2 space-y-1">
                    <div
                      dir="ltr"
                      className="flex justify-between items-center text-[9px] font-mono-num text-slate-300"
                    >
                      {(() => {
                        const beSecured =
                          pos.stopLoss > 0 &&
                          (pos.side === 'LONG'
                            ? pos.stopLoss >= pos.entryPrice * 0.9999
                            : pos.stopLoss <= pos.entryPrice * 1.0001);
                        return (
                          <span className={beSecured ? 'text-teal-300 font-semibold' : 'text-rose-300/90'}>
                            {beSecured ? '🛡️ BE SL' : 'SL'} ${formatPrice(pos.stopLoss)}
                          </span>
                        );
                      })()}
                      {pos.isRealExchange && (
                        <span
                          className={
                            pos.bracketProtected
                              ? 'text-emerald-300 font-semibold'
                              : 'text-amber-300'
                          }
                        >
                          {pos.bracketProtected ? 'BINANCE TP/SL ✓' : 'ARMING TP/SL...'}
                        </span>
                      )}
                      <span className="text-emerald-300/90">TP ${formatPrice(pos.takeProfit)}</span>
                    </div>
                    <div className="h-1 w-full bg-white/[0.1] rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 rounded-full ${
                          isProfit ? 'bg-emerald-400' : 'bg-rose-400'
                        }`}
                        style={{ width: `${progress}%` }}
                      />
                    </div>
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
