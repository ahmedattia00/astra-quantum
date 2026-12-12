import { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
} from 'lightweight-charts';
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { Candle, Lang, QuantAnalysis, VaultPosition } from '../types/market';
import { formatPrice, getChartPriceFormat, tDict } from '../lib/i18n';

interface LiveChartCanvasProps {
  candles: Candle[];
  analysis: QuantAnalysis | null;
  activePosition?: VaultPosition | null;
  lang: Lang;
  loading: boolean;
}

interface CrosshairReadout {
  open: number;
  high: number;
  low: number;
  close: number;
  changePct: number;
}

export function LiveChartCanvas({
  candles,
  analysis,
  activePosition,
  lang,
  loading,
}: LiveChartCanvasProps) {
  const t = tDict(lang);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const ghostSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ema9Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ema21Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ema55Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const priceLinesRef = useRef<Array<ReturnType<ISeriesApi<'Candlestick'>['createPriceLine']>>>([]);

  const [showEmas, setShowEmas] = useState(true);
  const [showPatterns, setShowPatterns] = useState(true);
  const [showHarmonic, setShowHarmonic] = useState(false);
  const [showSmc, setShowSmc] = useState(false);
  const [showGhostCandles, setShowGhostCandles] = useState(true);
  const [showLevels, setShowLevels] = useState(true);
  const [hoverInfo, setHoverInfo] = useState<CrosshairReadout | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // ESC exits chart fullscreen smoothly
  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  // Refs to share latest toggle state and analysis inside RAF overlay loop without tearing down chart
  const stateRef = useRef({
    analysis,
    candles,
    showPatterns,
    showHarmonic,
    showSmc,
    showGhostCandles,
    lang,
  });
  stateRef.current = {
    analysis,
    candles,
    showPatterns,
    showHarmonic,
    showSmc,
    showGhostCandles,
    lang,
  };

  // Initialize Lightweight Chart + Synchronized 60FPS Pattern Overlay Canvas
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: 'rgba(2, 4, 12, 0.08)' },
        textColor: '#CBD5E1',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(125, 211, 252, 0.045)' },
        horzLines: { color: 'rgba(125, 211, 252, 0.045)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(34, 211, 238, 0.65)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#0B1224',
        },
        horzLine: {
          color: 'rgba(34, 211, 238, 0.65)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#0B1224',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(125, 211, 252, 0.16)',
        scaleMargins: { top: 0.1, bottom: 0.22 },
      },
      timeScale: {
        borderColor: 'rgba(125, 211, 252, 0.16)',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 16,
        barSpacing: 9,
        minBarSpacing: 4,
      },
      width: el.clientWidth,
      height: el.clientHeight || 440,
    });

    // Futuristic High-Contrast Neon-Obsidian Candlesticks (unmistakably crisp over deep-space cosmos)
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#00F5B8',
      downColor: '#FF2E63',
      borderVisible: true,
      borderUpColor: '#A7FFF1',
      borderDownColor: '#FF9BB3',
      wickUpColor: '#5EEAD4',
      wickDownColor: '#FB7185',
    });

    // Translucent Holographic Predicted Ghost Candlesticks (future time slots)
    const ghostSeries = chart.addSeries(CandlestickSeries, {
      upColor: 'rgba(34, 211, 238, 0.14)',
      downColor: 'rgba(251, 191, 36, 0.14)',
      borderVisible: true,
      borderUpColor: 'rgba(103, 232, 249, 0.9)',
      borderDownColor: 'rgba(252, 211, 77, 0.9)',
      wickUpColor: 'rgba(56, 189, 248, 0.7)',
      wickDownColor: 'rgba(251, 191, 36, 0.7)',
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.85, bottom: 0 },
    });

    const ema9 = chart.addSeries(LineSeries, {
      color: 'rgba(56, 189, 248, 0.55)',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema21 = chart.addSeries(LineSeries, {
      color: 'rgba(251, 191, 36, 0.5)',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema55 = chart.addSeries(LineSeries, {
      color: 'rgba(129, 140, 248, 0.45)',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    ghostSeriesRef.current = ghostSeries;
    volSeriesRef.current = volSeries;
    ema9Ref.current = ema9;
    ema21Ref.current = ema21;
    ema55Ref.current = ema55;

    chart.subscribeCrosshairMove((param) => {
      const datum = param.seriesData.get(candleSeries) as
        | { open: number; high: number; low: number; close: number }
        | undefined;
      if (datum && typeof datum.open === 'number') {
        const changePct = datum.open > 0 ? ((datum.close - datum.open) / datum.open) * 100 : 0;
        setHoverInfo({
          open: datum.open,
          high: datum.high,
          low: datum.low,
          close: datum.close,
          changePct,
        });
      } else {
        setHoverInfo(null);
      }
    });

    const syncOverlaySize = () => {
      const ov = overlayCanvasRef.current;
      if (!ov || !el) return;
      const dpr = window.devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight || 440;
      if (ov.width !== Math.floor(w * dpr) || ov.height !== Math.floor(h * dpr)) {
        ov.width = Math.floor(w * dpr);
        ov.height = Math.floor(h * dpr);
        ov.style.width = `${w}px`;
        ov.style.height = `${h}px`;
      }
    };

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
          chart.applyOptions({
            width: Math.floor(entry.contentRect.width),
            height: Math.floor(entry.contentRect.height),
          });
          syncOverlaySize();
        }
      }
    });
    ro.observe(el);
    syncOverlaySize();

    // 60FPS Synchronized Geometric Technical Pattern Renderer
    let rafId = 0;
    let phase = 0;

    const drawOverlay = () => {
      phase += 0.035;
      const ov = overlayCanvasRef.current;
      const cs = candleSeriesRef.current;
      const ch = chartRef.current;
      const st = stateRef.current;

      if (ov && cs && ch) {
        const ctx = ov.getContext('2d');
        if (ctx) {
          const dpr = window.devicePixelRatio || 1;
          const cssW = ov.width / dpr;
          const cssH = ov.height / dpr;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, cssW, cssH);

          // Clip strictly to plot area (exclude right price scale & bottom time scale)
          const plotW = Math.max(0, cssW - 68);
          const plotH = Math.max(0, cssH - 28);
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, plotW, plotH);
          ctx.clip();

          const patterns = st.analysis?.patterns;
          const lastCandle = st.candles[st.candles.length - 1];
          const prevCandle = st.candles[st.candles.length - 2];

          if (patterns && lastCandle && prevCandle) {
            const ts = ch.timeScale();
            const lastX = ts.timeToCoordinate(lastCandle.time as UTCTimestamp);
            const prevX = ts.timeToCoordinate(prevCandle.time as UTCTimestamp);
            const barPx =
              lastX !== null && prevX !== null && lastX > prevX ? lastX - prevX : 8;
            const stepSec = Math.max(60, lastCandle.time - prevCandle.time);

            // Helper mapping any timestamp (past or future!) to pixel X
            const toX = (unixSec: number): number | null => {
              const exact = ts.timeToCoordinate(unixSec as UTCTimestamp);
              if (exact !== null) return exact;
              if (lastX !== null) {
                const barsDiff = (unixSec - lastCandle.time) / stepSec;
                return lastX + barsDiff * barPx;
              }
              return null;
            };
            const toY = (price: number): number | null => cs.priceToCoordinate(price);

            // 0. Futuristic Holographic Live-Candle Energy Aura & Neon Price Laser
            if (lastX !== null) {
              const liveCloseY = toY(lastCandle.close);
              const liveOpenY = toY(lastCandle.open);
              if (liveCloseY !== null && liveOpenY !== null) {
                const isBullBar = lastCandle.close >= lastCandle.open;
                const pulse = 0.55 + 0.45 * Math.sin(phase * 1.8);
                const rgb = isBullBar ? '0, 245, 184' : '255, 46, 99';

                // Soft glowing halo around the live forming candlestick
                const aura = ctx.createRadialGradient(lastX, liveCloseY, 2, lastX, liveCloseY, 28 + pulse * 10);
                aura.addColorStop(0, `rgba(${rgb}, ${0.34 * pulse})`);
                aura.addColorStop(0.5, `rgba(${rgb}, ${0.1 * pulse})`);
                aura.addColorStop(1, `rgba(${rgb}, 0)`);
                ctx.fillStyle = aura;
                ctx.beginPath();
                ctx.arc(lastX, liveCloseY, 38, 0, Math.PI * 2);
                ctx.fill();

                // Crisp holographic target pulse ring on the live price tip
                ctx.strokeStyle = `rgba(${rgb}, ${0.78 * pulse})`;
                ctx.lineWidth = 1.25;
                ctx.beginPath();
                ctx.arc(lastX, liveCloseY, 4.5 + pulse * 3.5, 0, Math.PI * 2);
                ctx.stroke();

                // Razor-thin futuristic live price laser across the chart
                ctx.save();
                ctx.setLineDash([2, 4]);
                ctx.strokeStyle = `rgba(${rgb}, 0.35)`;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(0, liveCloseY);
                ctx.lineTo(plotW, liveCloseY);
                ctx.stroke();
                ctx.restore();
              }
            }

            // 1. Smart Money Concepts: Sheer Wireframe FVG & Order Block Zones (never covers candles)
            if (st.showSmc && patterns.smcZones.length > 0) {
              for (const z of patterns.smcZones) {
                const x1 = toX(z.startTime);
                const x2 = toX(z.endTime);
                const yTop = toY(z.top);
                const yBot = toY(z.bottom);
                if (x1 === null || x2 === null || yTop === null || yBot === null) continue;
                const rx = Math.min(x1, x2);
                const rw = Math.max(24, Math.abs(x2 - x1));
                const ry = Math.min(yTop, yBot);
                const rh = Math.max(4, Math.abs(yBot - yTop));

                const isBull = z.kind === 'FVG_BULL' || z.kind === 'OB_DEMAND';
                const isOb = z.kind === 'OB_DEMAND' || z.kind === 'OB_SUPPLY';
                ctx.fillStyle = isBull
                  ? isOb
                    ? 'rgba(0, 245, 184, 0.05)'
                    : 'rgba(0, 245, 184, 0.03)'
                  : isOb
                    ? 'rgba(255, 46, 99, 0.05)'
                    : 'rgba(255, 46, 99, 0.03)';
                ctx.strokeStyle = isBull
                  ? 'rgba(0, 245, 184, 0.34)'
                  : 'rgba(255, 46, 99, 0.34)';
                ctx.lineWidth = isOb ? 1 : 0.7;
                ctx.fillRect(rx, ry, rw, rh);
                ctx.strokeRect(rx, ry, rw, rh);

                ctx.font = '600 9px "JetBrains Mono", monospace';
                ctx.fillStyle = isBull ? 'rgba(94, 234, 212, 0.85)' : 'rgba(251, 113, 133, 0.85)';
                ctx.fillText(z.label, rx + 5, ry + Math.min(11, rh - 2));
              }
            }

            // 2. Classical Geometric Chart Pattern (Ultra-Sheer Holographic Laser Frame — 100% Candle Clarity)
            if (st.showPatterns && patterns.upperLine && patterns.lowerLine) {
              const ux1 = toX(patterns.upperLine.startTime);
              const uy1 = toY(patterns.upperLine.startPrice);
              const ux2 = toX(patterns.upperLine.endTime);
              const uy2 = toY(patterns.upperLine.endPrice);
              const lx1 = toX(patterns.lowerLine.startTime);
              const ly1 = toY(patterns.lowerLine.startPrice);
              const lx2 = toX(patterns.lowerLine.endTime);
              const ly2 = toY(patterns.lowerLine.endPrice);

              if (
                ux1 !== null &&
                uy1 !== null &&
                ux2 !== null &&
                uy2 !== null &&
                lx1 !== null &&
                ly1 !== null &&
                lx2 !== null &&
                ly2 !== null
              ) {
                // Ultra-light holographic tint so candlesticks remain 100% razor-sharp
                const fillGrad = ctx.createLinearGradient(ux1, uy1, ux2, ly2);
                const tint =
                  patterns.patternBias === 'BULLISH'
                    ? '0, 245, 184'
                    : patterns.patternBias === 'BEARISH'
                      ? '255, 46, 99'
                      : '56, 189, 248';
                fillGrad.addColorStop(0, `rgba(${tint}, 0.012)`);
                fillGrad.addColorStop(1, `rgba(${tint}, 0.045)`);

                ctx.beginPath();
                ctx.moveTo(ux1, uy1);
                ctx.lineTo(ux2, uy2);
                ctx.lineTo(lx2, ly2);
                ctx.lineTo(lx1, ly1);
                ctx.closePath();
                ctx.fillStyle = fillGrad;
                ctx.fill();

                // Glowing upper & lower holographic laser boundaries
                ctx.save();
                ctx.shadowColor = 'rgba(56, 189, 248, 0.65)';
                ctx.shadowBlur = 8;
                ctx.beginPath();
                ctx.moveTo(ux1, uy1);
                ctx.lineTo(ux2, uy2);
                ctx.strokeStyle = 'rgba(103, 232, 249, 0.88)';
                ctx.lineWidth = 1.45;
                ctx.stroke();

                ctx.beginPath();
                ctx.moveTo(lx1, ly1);
                ctx.lineTo(lx2, ly2);
                ctx.strokeStyle = 'rgba(103, 232, 249, 0.88)';
                ctx.lineWidth = 1.45;
                ctx.stroke();
                ctx.restore();

                // Subtle dashed equilibrium midline
                if (patterns.medianLine) {
                  const mx1 = toX(patterns.medianLine.startTime);
                  const my1 = toY(patterns.medianLine.startPrice);
                  const mx2 = toX(patterns.medianLine.endTime);
                  const my2 = toY(patterns.medianLine.endPrice);
                  if (mx1 !== null && my1 !== null && mx2 !== null && my2 !== null) {
                    ctx.save();
                    ctx.setLineDash([4, 5]);
                    ctx.beginPath();
                    ctx.moveTo(mx1, my1);
                    ctx.lineTo(mx2, my2);
                    ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
                    ctx.lineWidth = 0.9;
                    ctx.stroke();
                    ctx.restore();
                  }
                }
              }
            }

            // 3. Harmonic X-A-B-C-D Wireframe Wings (Ultra-sheer so candles pop cleanly when enabled)
            if (st.showHarmonic && patterns.harmonic) {
              const h = patterns.harmonic;
              const keys = ['X', 'A', 'B', 'C', 'D'] as const;
              const mapped = keys.map((k) => ({
                label: k,
                x: toX(h.points[k].time),
                y: toY(h.points[k].price),
              }));

              if (mapped.every((m) => m.x !== null && m.y !== null)) {
                const [pX, pA, pB, pC, pD] = mapped as Array<{
                  label: string;
                  x: number;
                  y: number;
                }>;

                // Wing 1: X-A-B (ultra-sheer)
                ctx.beginPath();
                ctx.moveTo(pX.x, pX.y);
                ctx.lineTo(pA.x, pA.y);
                ctx.lineTo(pB.x, pB.y);
                ctx.closePath();
                ctx.fillStyle = 'rgba(99, 102, 241, 0.045)';
                ctx.fill();

                // Wing 2: B-C-D (ultra-sheer)
                ctx.beginPath();
                ctx.moveTo(pB.x, pB.y);
                ctx.lineTo(pC.x, pC.y);
                ctx.lineTo(pD.x, pD.y);
                ctx.closePath();
                ctx.fillStyle = 'rgba(34, 211, 238, 0.055)';
                ctx.fill();

                // Connecting harmonic laser legs X->A->B->C->D
                ctx.beginPath();
                ctx.moveTo(pX.x, pX.y);
                ctx.lineTo(pA.x, pA.y);
                ctx.lineTo(pB.x, pB.y);
                ctx.lineTo(pC.x, pC.y);
                ctx.lineTo(pD.x, pD.y);
                ctx.strokeStyle = 'rgba(165, 180, 252, 0.85)';
                ctx.lineWidth = 1.3;
                ctx.stroke();

                // Dashed structural legs X-B and A-C and X-D
                ctx.save();
                ctx.setLineDash([3, 3]);
                ctx.strokeStyle = 'rgba(129, 140, 248, 0.45)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(pX.x, pX.y);
                ctx.lineTo(pB.x, pB.y);
                ctx.moveTo(pA.x, pA.y);
                ctx.lineTo(pC.x, pC.y);
                ctx.moveTo(pX.x, pX.y);
                ctx.lineTo(pD.x, pD.y);
                ctx.stroke();
                ctx.restore();

                // Helper for clamped, crisp pill-free chart labels with anti-collision tracking
                const placedLabels: Array<{ x: number; y: number; w: number }> = [];
                const drawSafeLabel = (
                  text: string,
                  rawX: number,
                  rawY: number,
                  color: string,
                  font = '700 10px "JetBrains Mono", monospace'
                ) => {
                  ctx.font = font;
                  const tw = ctx.measureText(text).width;
                  const x = Math.max(6, Math.min(plotW - tw - 6, rawX));
                  let y = Math.max(14, Math.min(plotH - 6, rawY));
                  for (const prev of placedLabels) {
                    const overlapX = x < prev.x + prev.w + 6 && x + tw + 6 > prev.x;
                    if (overlapX && Math.abs(y - prev.y) < 13) {
                      y = y >= prev.y ? Math.min(plotH - 6, prev.y + 13) : Math.max(14, prev.y - 13);
                    }
                  }
                  placedLabels.push({ x, y, w: tw });
                  ctx.fillStyle = color;
                  ctx.fillText(text, x, y);
                };

                // PRZ (Potential Reversal Zone) shaded band around Point D
                const przTopY = toY(h.przHigh);
                const przBotY = toY(h.przLow);
                if (przTopY !== null && przBotY !== null) {
                  const zy = Math.min(przTopY, przBotY);
                  const zh = Math.max(4, Math.abs(przBotY - przTopY));
                  const zx = Math.max(0, pD.x - barPx * 1.5);
                  const zw = Math.max(24, plotW - zx);
                  ctx.fillStyle =
                    h.bias === 'BULLISH'
                      ? 'rgba(34, 211, 238, 0.11)'
                      : 'rgba(244, 63, 94, 0.11)';
                  ctx.strokeStyle =
                    h.bias === 'BULLISH'
                      ? 'rgba(34, 211, 238, 0.45)'
                      : 'rgba(244, 63, 94, 0.45)';
                  ctx.lineWidth = 0.85;
                  ctx.fillRect(zx, zy, zw, zh);
                  ctx.strokeRect(zx, zy, zw, zh);
                }

                // Vertex nodes + X/A/B/C/D labels (with exact $D target price)
                for (const pt of [pX, pA, pB, pC, pD]) {
                  ctx.beginPath();
                  ctx.arc(pt.x, pt.y, pt.label === 'D' ? 4 : 3.2, 0, Math.PI * 2);
                  ctx.fillStyle = pt.label === 'D' ? '#06B6D4' : '#818CF8';
                  ctx.fill();
                  if (pt.label === 'D') {
                    drawSafeLabel(
                      `D $${formatPrice(h.points.D.price)} · ${h.name.replace(/^(Bullish|Bearish)\s+/i, '')}`,
                      pt.x + 6,
                      pt.y - 6,
                      '#22D3EE',
                      '700 9.5px "JetBrains Mono", monospace'
                    );
                  } else {
                    drawSafeLabel(pt.label, pt.x + 5, pt.y - 5, '#E2E8F0');
                  }
                }

                // Fibonacci Ratio annotations
                drawSafeLabel(
                  `${h.abRatio}`,
                  (pX.x + pB.x) / 2,
                  (pX.y + pB.y) / 2 - 4,
                  'rgba(165, 180, 252, 0.92)',
                  '600 9px "JetBrains Mono", monospace'
                );
                drawSafeLabel(
                  `${h.bcRatio}`,
                  (pA.x + pC.x) / 2,
                  (pA.y + pC.y) / 2 - 4,
                  'rgba(165, 180, 252, 0.92)',
                  '600 9px "JetBrains Mono", monospace'
                );
              }
            }

            // 3.5 Gann Square-of-9 Digital S/R & FFT Time-Cycle Inflection Window
            if (st.showPatterns && patterns.digitalLevels && lastX !== null) {
              const dl = patterns.digitalLevels;

              // Subtle vertical Time-Cycle Inflection Window holographic beam
              const turnX = toX(dl.nextCycleTurnTime);
              if (turnX !== null && turnX > 12 && turnX < plotW - 12) {
                ctx.save();
                ctx.setLineDash([2, 4]);
                ctx.beginPath();
                ctx.moveTo(turnX, 16);
                ctx.lineTo(turnX, plotH);
                ctx.strokeStyle = 'rgba(192, 132, 252, 0.36)';
                ctx.lineWidth = 1;
                ctx.stroke();
                ctx.restore();

                const cycleTag = `CYCLE +${dl.barsToTurn}B`;
                ctx.font = '600 8.5px "JetBrains Mono", monospace';
                const ctw = ctx.measureText(cycleTag).width;
                ctx.fillStyle = 'rgba(216, 180, 254, 0.82)';
                ctx.fillText(
                  cycleTag,
                  Math.max(6, Math.min(plotW - ctw - 6, turnX - ctw / 2)),
                  12
                );
              }

              // Subtle Gann Square-of-9 Digital S/R edge markers
              const gSupY = toY(dl.gannSupport);
              const gResY = toY(dl.gannResistance);
              if (gSupY !== null && gSupY > 12 && gSupY < plotH - 12) {
                ctx.save();
                ctx.setLineDash([2, 3]);
                ctx.beginPath();
                ctx.moveTo(Math.max(0, plotW - 92), gSupY);
                ctx.lineTo(plotW, gSupY);
                ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)';
                ctx.lineWidth = 0.9;
                ctx.stroke();
                ctx.restore();
                ctx.font = '600 8.5px "JetBrains Mono", monospace';
                const tag = `GANN S $${formatPrice(dl.gannSupport)}`;
                const tw = ctx.measureText(tag).width;
                ctx.fillStyle = 'rgba(125, 211, 252, 0.78)';
                ctx.fillText(tag, Math.max(6, plotW - tw - 4), gSupY - 3);
              }
              if (gResY !== null && gResY > 12 && gResY < plotH - 12) {
                ctx.save();
                ctx.setLineDash([2, 3]);
                ctx.beginPath();
                ctx.moveTo(Math.max(0, plotW - 92), gResY);
                ctx.lineTo(plotW, gResY);
                ctx.strokeStyle = 'rgba(244, 114, 182, 0.42)';
                ctx.lineWidth = 0.9;
                ctx.stroke();
                ctx.restore();
                ctx.font = '600 8.5px "JetBrains Mono", monospace';
                const tag = `GANN R $${formatPrice(dl.gannResistance)}`;
                const tw = ctx.measureText(tag).width;
                ctx.fillStyle = 'rgba(249, 168, 212, 0.78)';
                ctx.fillText(tag, Math.max(6, plotW - tw - 4), gResY - 3);
              }
            }

            // 4. Classical Pattern Measured Target Beacon & Breakout Confirmation Line (with viewport clamping)
            let lastBreakLabelY: number | null = null;
            if (st.showPatterns && lastX !== null) {
              const targetY = toY(patterns.breakoutTargetPrice);
              const breakY = toY(patterns.breakoutLevel);
              const isBull = patterns.patternBias !== 'BEARISH';

              if (breakY !== null && breakY > 8 && breakY < plotH - 8) {
                ctx.save();
                ctx.setLineDash([3, 3]);
                ctx.beginPath();
                ctx.moveTo(Math.max(0, lastX - barPx * 18), breakY);
                ctx.lineTo(plotW, breakY);
                ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
                ctx.lineWidth = 1;
                ctx.stroke();
                ctx.restore();

                ctx.font = '600 9px "JetBrains Mono", monospace';
                const bText = `BREAKOUT $${formatPrice(patterns.breakoutLevel)}`;
                const bw = ctx.measureText(bText).width;
                const bx = Math.max(8, Math.min(plotW - bw - 8, lastX + 8));
                const by = Math.max(14, Math.min(plotH - 8, breakY - 4));
                lastBreakLabelY = by;
                ctx.fillStyle = 'rgba(251, 191, 36, 0.88)';
                ctx.fillText(bText, bx, by);
              }

              if (targetY !== null && targetY > 10 && targetY < plotH - 10) {
                const targetColor = isBull ? 'rgba(52, 211, 153, 0.92)' : 'rgba(251, 113, 133, 0.92)';
                ctx.save();
                ctx.setLineDash([6, 4]);
                ctx.beginPath();
                ctx.moveTo(Math.max(0, lastX), targetY);
                ctx.lineTo(plotW, targetY);
                ctx.strokeStyle = targetColor;
                ctx.lineWidth = 1.5;
                ctx.stroke();
                ctx.restore();

                ctx.font = '700 10px "JetBrains Mono", monospace';
                ctx.fillStyle = targetColor;
                const moveSign = patterns.measuredMovePct >= 0 ? '+' : '';
                const tText = `TARGET $${formatPrice(patterns.breakoutTargetPrice)} (${moveSign}${patterns.measuredMovePct}%)`;
                const tw = ctx.measureText(tText).width;
                const tx = Math.max(8, Math.min(plotW - tw - 8, lastX + 8));
                let ty = Math.max(14, Math.min(plotH - 8, targetY - 6));
                if (lastBreakLabelY !== null && Math.abs(ty - lastBreakLabelY) < 14) {
                  ty = ty >= lastBreakLabelY ? Math.min(plotH - 8, lastBreakLabelY + 14) : Math.max(14, lastBreakLabelY - 14);
                }
                ctx.fillText(tText, tx, ty);
              }
            }

            // 5. Predicted Ghost-Candle Impulse Wave Path Locked to Exact Classical Measured Target
            if (st.showGhostCandles && patterns.ghostCandles.length > 0 && lastX !== null) {
              const startY = toY(lastCandle.close);
              if (startY !== null) {
                const wavePts: Array<{ x: number; y: number; label?: string }> = [
                  { x: lastX, y: startY },
                ];
                for (const gc of patterns.ghostCandles) {
                  const gx = toX(gc.time);
                  const gy = toY(gc.close);
                  if (gx !== null && gy !== null) {
                    wavePts.push({ x: gx, y: gy, label: gc.waveLabel });
                  }
                }

                if (wavePts.length > 1) {
                  const isBull = patterns.patternBias !== 'BEARISH';
                  // Glow spline connecting projected ghost candles
                  ctx.save();
                  ctx.beginPath();
                  ctx.moveTo(wavePts[0].x, wavePts[0].y);
                  for (let i = 1; i < wavePts.length; i++) {
                    ctx.lineTo(wavePts[i].x, wavePts[i].y);
                  }
                  ctx.strokeStyle = isBull ? 'rgba(16, 185, 129, 0.82)' : 'rgba(244, 63, 94, 0.82)';
                  ctx.lineWidth = 1.8;
                  ctx.setLineDash([5, 4]);
                  ctx.stroke();
                  ctx.restore();

                  // Flowing luminous particles moving along the predicted wave trajectory
                  const segs = wavePts.length - 1;
                  for (let p = 0; p < 5; p++) {
                    const progress = ((phase * 0.25 + p / 5) % 1) * segs;
                    const idx = Math.min(segs - 1, Math.floor(progress));
                    const frac = progress - idx;
                    const px = wavePts[idx].x + (wavePts[idx + 1].x - wavePts[idx].x) * frac;
                    const py = wavePts[idx].y + (wavePts[idx + 1].y - wavePts[idx].y) * frac;

                    ctx.beginPath();
                    ctx.arc(px, py, 2.6, 0, Math.PI * 2);
                    ctx.fillStyle = isBull ? '#34D399' : '#FB7185';
                    ctx.fill();
                  }

                  // Wave milestone labels clamped safely inside plot viewport
                  ctx.font = '700 9.5px "JetBrains Mono", monospace';
                  let lastWaveLabelY = -999;
                  for (const pt of wavePts) {
                    if (!pt.label) continue;
                    const isFinal = pt.label.endsWith('Target');
                    ctx.beginPath();
                    ctx.arc(pt.x, pt.y, isFinal ? 4.2 : 3.2, 0, Math.PI * 2);
                    ctx.fillStyle = isFinal
                      ? isBull
                        ? '#10B981'
                        : '#F43F5E'
                      : '#22D3EE';
                    ctx.fill();
                    ctx.fillStyle = isFinal
                      ? isBull
                        ? '#34D399'
                        : '#FDA4AF'
                      : '#67E8F9';
                    const lw = ctx.measureText(pt.label).width;
                    const lx = Math.max(6, Math.min(plotW - lw - 6, pt.x - lw / 2));
                    let ly = Math.max(14, Math.min(plotH - 8, pt.y - 10));
                    if (Math.abs(ly - lastWaveLabelY) < 13) {
                      ly = Math.min(plotH - 8, ly + 18);
                    }
                    lastWaveLabelY = ly;
                    ctx.fillText(pt.label, lx, ly);
                  }
                }
              }
            }
          }

          ctx.restore();
        }
      }

      rafId = window.requestAnimationFrame(drawOverlay);
    };

    rafId = window.requestAnimationFrame(drawOverlay);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, []);

  // Push live candles, ghost candles, EMAs, and execution price lines
  useEffect(() => {
    if (!candleSeriesRef.current || !volSeriesRef.current || candles.length === 0) return;

    const refPrice = candles[candles.length - 1]?.close ?? 0;
    const priceFormat = getChartPriceFormat(refPrice);
    candleSeriesRef.current.applyOptions({ priceFormat });
    ghostSeriesRef.current?.applyOptions({ priceFormat });
    ema9Ref.current?.applyOptions({ priceFormat });
    ema21Ref.current?.applyOptions({ priceFormat });
    ema55Ref.current?.applyOptions({ priceFormat });

    const candleData = candles.map((c) => ({
      time: c.time as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));

    const volData = candles.map((c) => ({
      time: c.time as UTCTimestamp,
      value: c.volume,
      color: c.close >= c.open ? 'rgba(0, 245, 184, 0.24)' : 'rgba(255, 46, 99, 0.24)',
    }));

    candleSeriesRef.current.setData(candleData);
    volSeriesRef.current.setData(volData);

    // Feed translucent Predicted Ghost Candlesticks directly into Lightweight Charts time axis
    if (analysis && showGhostCandles && analysis.patterns.ghostCandles.length > 0) {
      ghostSeriesRef.current?.setData(
        analysis.patterns.ghostCandles.map((gc) => ({
          time: gc.time as UTCTimestamp,
          open: gc.open,
          high: gc.high,
          low: gc.low,
          close: gc.close,
        }))
      );
    } else {
      ghostSeriesRef.current?.setData([]);
    }

    if (analysis && showEmas) {
      ema9Ref.current?.setData(
        analysis.emaSeries.ema9.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))
      );
      ema21Ref.current?.setData(
        analysis.emaSeries.ema21.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))
      );
      ema55Ref.current?.setData(
        analysis.emaSeries.ema55.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))
      );
    } else {
      ema9Ref.current?.setData([]);
      ema21Ref.current?.setData([]);
      ema55Ref.current?.setData([]);
    }

    // Clear old execution price lines
    for (const pl of priceLinesRef.current) {
      try {
        candleSeriesRef.current.removePriceLine(pl);
      } catch {
        // Ignore already removed lines
      }
    }
    priceLinesRef.current = [];

    if (analysis && showLevels) {
      const tp1 = candleSeriesRef.current.createPriceLine({
        price: analysis.takeProfit1,
        color: '#10B981',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'TP1',
      });
      const tp2 = candleSeriesRef.current.createPriceLine({
        price: analysis.takeProfit2,
        color: '#059669',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: true,
        title: 'TP2',
      });
      const sl = candleSeriesRef.current.createPriceLine({
        price: analysis.stopLoss,
        color: '#EF4444',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'SL',
      });
      priceLinesRef.current.push(tp1, tp2, sl);

      if (analysis.liquidationPrice > 0 && analysis.recommendedLeverage > 1) {
        const liq = candleSeriesRef.current.createPriceLine({
          price: analysis.liquidationPrice,
          color: '#F59E0B',
          lineWidth: 1,
          lineStyle: LineStyle.LargeDashed,
          axisLabelVisible: true,
          title: `LIQ ${analysis.recommendedLeverage}x`,
        });
        priceLinesRef.current.push(liq);
      }
    }

    // Plot active live trade Entry / TP / SL boldly on chart when a position is open on this pair
    if (activePosition) {
      const activeEntry = candleSeriesRef.current.createPriceLine({
        price: activePosition.entryPrice,
        color: '#22D3EE',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: `LIVE ${activePosition.side} ${activePosition.leverage}x`,
      });
      const activeTp = candleSeriesRef.current.createPriceLine({
        price: activePosition.takeProfit,
        color: '#34D399',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: 'LIVE TP',
      });
      const activeSl = candleSeriesRef.current.createPriceLine({
        price: activePosition.stopLoss,
        color: '#FB7185',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: 'LIVE SL',
      });
      priceLinesRef.current.push(activeEntry, activeTp, activeSl);
    }
  }, [candles, analysis, activePosition, showEmas, showGhostCandles, showLevels]);

  const latest = candles[candles.length - 1];
  const display =
    hoverInfo ??
    (latest
      ? {
          open: latest.open,
          high: latest.high,
          low: latest.low,
          close: latest.close,
          changePct: latest.open > 0 ? ((latest.close - latest.open) / latest.open) * 100 : 0,
        }
      : null);

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-[#020307] flex flex-col'
          : 'flex flex-col h-full bg-transparent'
      }
    >
      {/* Chart overlay HUD bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-white/[0.07]">
        <div className="flex flex-wrap items-center gap-3.5 text-xs font-mono-num">
          {display ? (
            <>
              <span className="text-slate-400">
                O <strong className="text-slate-100 font-medium">{formatPrice(display.open)}</strong>
              </span>
              <span className="text-slate-400">
                H <strong className="text-emerald-400 font-medium">{formatPrice(display.high)}</strong>
              </span>
              <span className="text-slate-400">
                L <strong className="text-rose-400 font-medium">{formatPrice(display.low)}</strong>
              </span>
              <span className="text-slate-400">
                C <strong className="text-slate-100 font-medium">{formatPrice(display.close)}</strong>
              </span>
              <span className={display.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                {display.changePct >= 0 ? '+' : ''}
                {display.changePct.toFixed(2)}%
              </span>
            </>
          ) : (
            <span className="text-slate-500">OHLCV</span>
          )}
        </div>

        {/* Dynamic Pattern & Forecast Layer Toggles */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowPatterns((v) => !v)}
            className={`px-2 py-1 text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showPatterns
                ? 'border-cyan-500/60 bg-cyan-500/12 text-cyan-300'
                : 'border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {lang === 'ar' ? 'النماذج الفنية' : 'Patterns'}
          </button>
          <button
            type="button"
            onClick={() => setShowHarmonic((v) => !v)}
            className={`px-2 py-1 text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showHarmonic
                ? 'border-indigo-400/60 bg-indigo-500/12 text-indigo-300'
                : 'border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {lang === 'ar' ? 'هارمونيك XABCD' : 'Harmonic'}
          </button>
          <button
            type="button"
            onClick={() => setShowSmc((v) => !v)}
            className={`px-2 py-1 text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showSmc
                ? 'border-emerald-500/60 bg-emerald-500/12 text-emerald-300'
                : 'border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            FVG / OB
          </button>
          <button
            type="button"
            onClick={() => setShowGhostCandles((v) => !v)}
            className={`px-2 py-1 text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showGhostCandles
                ? 'border-cyan-500/60 bg-cyan-500/12 text-cyan-300'
                : 'border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {lang === 'ar' ? 'الشموع المتوقعة' : 'Ghost Candles'}
          </button>
          <button
            type="button"
            onClick={() => setShowEmas((v) => !v)}
            className={`px-2 py-1 text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showEmas
                ? 'border-slate-600 bg-slate-800/70 text-slate-200'
                : 'border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.showEmas}
          </button>
          <button
            type="button"
            onClick={() => setShowLevels((v) => !v)}
            className={`px-2 py-1 text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showLevels
                ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
                : 'border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            TP/SL
          </button>
          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            className={`px-2 py-1 text-[11px] font-medium border transition-colors flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
              isFullscreen
                ? 'border-cyan-400 bg-cyan-500/20 text-white'
                : 'border-white/15 bg-black/50 text-slate-200 hover:border-cyan-400/60 hover:text-white'
            }`}
            title={
              isFullscreen
                ? lang === 'ar'
                  ? 'خروج من ملء الشاشة (ESC)'
                  : 'Exit Fullscreen (ESC)'
                : lang === 'ar'
                  ? 'تكبير الشارت ملء الشاشة'
                  : 'Fullscreen Chart'
            }
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
            <span>{isFullscreen ? (lang === 'ar' ? 'تصغير' : 'Exit') : lang === 'ar' ? 'ملء الشاشة' : 'Full'}</span>
          </button>
        </div>
      </div>

      {/* Live Detected Pattern Readout Strip (sheer translucent HUD) */}
      {analysis && (
        <div className="px-4 py-1.5 bg-slate-950/20 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2 text-slate-300">
            <span className="text-cyan-400 font-semibold">
              {lang === 'ar' ? analysis.patterns.patternNameAr : analysis.patterns.patternNameEn}
            </span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span
              className={`font-mono-num ${
                analysis.patterns.patternState === 'FORMING' ? 'text-amber-300' : 'text-emerald-400'
              }`}
            >
              {analysis.patterns.patternState === 'BREAKOUT_CONFIRMED'
                ? lang === 'ar'
                  ? 'اختراق مؤكد'
                  : 'Breakout Confirmed'
                : analysis.patterns.patternState === 'RETESTING'
                  ? lang === 'ar'
                    ? 'إعادة اختبار'
                    : 'Retesting Line'
                  : lang === 'ar'
                    ? 'قيد التشكّل (مثبّت على الإغلاق)'
                    : 'Forming (Close-Anchored)'}
            </span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span className={analysis.patterns.quantAligned ? 'text-emerald-300' : 'text-slate-400'}>
              {analysis.patterns.quantAligned
                ? lang === 'ar'
                  ? 'متوافق مع المحرك الكمي'
                  : 'Quant Aligned'
                : lang === 'ar'
                  ? 'بانتظار تأكيد الزخم'
                  : 'Awaiting Momentum'}
            </span>
          </div>
          <div className="font-mono-num text-slate-400 flex items-center gap-2.5">
            <span>
              {lang === 'ar' ? 'الهدف الكلاسيكي:' : 'Classical Target:'}{' '}
              <strong
                className={
                  analysis.patterns.patternBias === 'BEARISH' ? 'text-rose-400' : 'text-emerald-400'
                }
              >
                ${formatPrice(analysis.patterns.breakoutTargetPrice)} (
                {analysis.patterns.measuredMovePct >= 0 ? '+' : ''}
                {analysis.patterns.measuredMovePct}%)
              </strong>
            </span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span>
              {lang === 'ar' ? 'الإبطال:' : 'Invalidation:'}{' '}
              <strong className="text-slate-200">
                ${formatPrice(analysis.patterns.invalidationLevel)}
              </strong>
            </span>
          </div>
        </div>
      )}

      {/* Main High-FPS Canvas Stage + Synchronized Dynamic Pattern Overlay */}
      <div className="relative flex-1 min-h-[390px] lg:min-h-[465px] cursor-crosshair overflow-hidden">
        <div ref={containerRef} className="w-full h-full" />
        <canvas
          ref={overlayCanvasRef}
          className="absolute inset-0 pointer-events-none z-10"
        />
        {loading && candles.length === 0 && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#07090E]/80 text-xs font-mono-num text-slate-400">
            {lang === 'ar' ? 'جارٍ تحميل الشموع والنماذج الحية...' : 'Loading live candles & patterns...'}
          </div>
        )}
      </div>
    </div>
  );
}
