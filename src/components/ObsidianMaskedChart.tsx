import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineSeries,
  LineStyle,
  createChart,
} from 'lightweight-charts';
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import {
  AlertTriangle,
  CheckCircle2,
  Maximize2,
  Minimize2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  Candle,
  Lang,
  MarketMode,
  QuantAnalysis,
  Timeframe,
  VaultPosition,
} from '../types/market';
import { formatPrice, getChartPriceFormat } from '../lib/i18n';
import { analyzeQuantSignal } from '../lib/quantEngine';

interface ObsidianMaskedChartProps {
  symbol: string;
  marketMode: MarketMode;
  activePosition: VaultPosition | null;
  livePrice: number;
  change24h?: number;
  logoUrl?: string;
  sectorLabel?: string;
  sectorColor?: string;
  lang: Lang;
  size: 'compact' | 'medium' | 'expanded';
  onToggleSize: () => void;
  onClose: () => void;
  onFocus?: () => void;
  isFocused?: boolean;
}

const MINI_TFS: Timeframe[] = ['1m', '5m', '15m'];

export function ObsidianMaskedChart({
  symbol,
  marketMode,
  activePosition,
  livePrice,
  change24h,
  logoUrl,
  sectorLabel,
  sectorColor,
  lang,
  size,
  onToggleSize,
  onClose,
  onFocus,
  isFocused = false,
}: ObsidianMaskedChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const ghostSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const ema9Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ema21Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const priceLinesRef = useRef<Array<ReturnType<ISeriesApi<'Candlestick'>['createPriceLine']>>>([]);

  const [tf, setTf] = useState<Timeframe>('5m');
  const [candles, setCandles] = useState<Candle[]>([]);
  const [showPatterns, setShowPatterns] = useState<boolean>(true);
  const [showForecast, setShowForecast] = useState<boolean>(true);
  const [showHarmonic, setShowHarmonic] = useState<boolean>(false);

  const targetMarket: MarketMode = activePosition?.mode ?? marketMode;

  // Fetch live exchange candles (140 bars so full classical patterns, harmonics & forecast wave compute cleanly)
  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const res = await fetch(
          `/api/market/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(tf)}&market=${encodeURIComponent(targetMarket)}&limit=140`
        );
        if (!res.ok) return;
        const data = (await res.json()) as { candles?: Candle[] };
        if (active && Array.isArray(data.candles) && data.candles.length > 0) {
          setCandles(data.candles);
        }
      } catch {
        // Keep previous valid candles
      }
    }

    load();
    const pollMs = tf === '1m' ? 4000 : 6500;
    const timer = window.setInterval(load, pollMs);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [symbol, tf, targetMarket]);

  // Run the exact same Quant Pattern + Harmonic + Forecast Wave engine used in the main platform
  const analysis: QuantAnalysis | null = useMemo(() => {
    if (candles.length < 36) return null;
    try {
      return analyzeQuantSignal(candles, symbol, tf, 0, 0, targetMarket);
    } catch {
      return null;
    }
  }, [candles, symbol, tf, targetMarket]);

  // Share latest analysis/toggles with the 60fps overlay canvas without tearing down the chart
  const overlayStateRef = useRef({
    analysis,
    candles,
    showPatterns,
    showForecast,
    showHarmonic,
    size,
  });
  overlayStateRef.current = {
    analysis,
    candles,
    showPatterns,
    showForecast,
    showHarmonic,
    size,
  };

  // Initialize 100% transparent Lightweight Chart + 60FPS Geometric Pattern & Forecast Wave Canvas
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: 'rgba(0, 0, 0, 0)' },
        textColor: '#CBD5E1',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: 'rgba(125, 211, 252, 0.035)' },
        horzLines: { color: 'rgba(125, 211, 252, 0.045)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(34, 211, 238, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#091022',
        },
        horzLine: {
          color: 'rgba(34, 211, 238, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#091022',
        },
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.14, bottom: 0.14 },
      },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 14,
        barSpacing: 7,
        minBarSpacing: 3.5,
      },
      width: el.clientWidth || 380,
      height: el.clientHeight || 200,
    });

    // High-contrast futuristic neon candlesticks
    const series = chart.addSeries(CandlestickSeries, {
      upColor: '#00F5B8',
      downColor: '#FF2E63',
      borderVisible: true,
      borderUpColor: '#B8FFF3',
      borderDownColor: '#FFA6BC',
      wickUpColor: '#5EEAD4',
      wickDownColor: '#FB7185',
      priceLineVisible: true,
      priceLineColor: '#22D3EE',
      priceLineWidth: 1,
      priceLineStyle: LineStyle.Dotted,
      lastValueVisible: true,
    });

    // Translucent Holographic Predicted Ghost Candlesticks (future time slots)
    const ghostSeries = chart.addSeries(CandlestickSeries, {
      upColor: 'rgba(34, 211, 238, 0.16)',
      downColor: 'rgba(251, 191, 36, 0.16)',
      borderVisible: true,
      borderUpColor: 'rgba(103, 232, 249, 0.92)',
      borderDownColor: 'rgba(252, 211, 77, 0.92)',
      wickUpColor: 'rgba(56, 189, 248, 0.72)',
      wickDownColor: 'rgba(251, 191, 36, 0.72)',
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const ema9 = chart.addSeries(LineSeries, {
      color: 'rgba(56, 189, 248, 0.45)',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema21 = chart.addSeries(LineSeries, {
      color: 'rgba(251, 191, 36, 0.38)',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    chartRef.current = chart;
    candleSeriesRef.current = series;
    ghostSeriesRef.current = ghostSeries;
    ema9Ref.current = ema9;
    ema21Ref.current = ema21;

    const syncOverlaySize = () => {
      const ov = overlayCanvasRef.current;
      if (!ov || !el) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = el.clientWidth || 380;
      const h = el.clientHeight || 200;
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

    // 60FPS Synchronized Geometric Pattern + Harmonic + Forecast Wave Renderer
    let rafId = 0;
    let phase = 0;

    const drawOverlay = () => {
      phase += 0.035;
      const ov = overlayCanvasRef.current;
      const cs = candleSeriesRef.current;
      const ch = chartRef.current;
      const st = overlayStateRef.current;

      if (ov && cs && ch) {
        const ctx = ov.getContext('2d');
        if (ctx) {
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const cssW = ov.width / dpr;
          const cssH = ov.height / dpr;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, cssW, cssH);

          const rightScaleW = Math.max(58, ch.priceScale('right').width() || 68);
          const plotW = Math.max(0, cssW - rightScaleW);
          const plotH = Math.max(0, cssH - 22);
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
              lastX !== null && prevX !== null && lastX > prevX ? lastX - prevX : 7;
            const stepSec = Math.max(60, lastCandle.time - prevCandle.time);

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

            // 1. Live Candle Neon Aura Pulse
            if (lastX !== null) {
              const liveCloseY = toY(lastCandle.close);
              if (liveCloseY !== null) {
                const isBullBar = lastCandle.close >= lastCandle.open;
                const pulse = 0.55 + 0.45 * Math.sin(phase * 1.8);
                const rgb = isBullBar ? '0, 245, 184' : '255, 46, 99';

                const aura = ctx.createRadialGradient(
                  lastX,
                  liveCloseY,
                  1,
                  lastX,
                  liveCloseY,
                  20 + pulse * 8
                );
                aura.addColorStop(0, `rgba(${rgb}, ${0.32 * pulse})`);
                aura.addColorStop(1, `rgba(${rgb}, 0)`);
                ctx.fillStyle = aura;
                ctx.beginPath();
                ctx.arc(lastX, liveCloseY, 28, 0, Math.PI * 2);
                ctx.fill();

                ctx.strokeStyle = `rgba(${rgb}, ${0.72 * pulse})`;
                ctx.lineWidth = 1.1;
                ctx.beginPath();
                ctx.arc(lastX, liveCloseY, 3.5 + pulse * 2.5, 0, Math.PI * 2);
                ctx.stroke();
              }
            }

            // 2. Classical Geometric Chart Pattern (Holographic Cyan Laser Frame)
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
                const fillGrad = ctx.createLinearGradient(ux1, uy1, ux2, ly2);
                const tint =
                  patterns.patternBias === 'BULLISH'
                    ? '0, 245, 184'
                    : patterns.patternBias === 'BEARISH'
                      ? '255, 46, 99'
                      : '56, 189, 248';
                fillGrad.addColorStop(0, `rgba(${tint}, 0.015)`);
                fillGrad.addColorStop(1, `rgba(${tint}, 0.06)`);

                ctx.beginPath();
                ctx.moveTo(ux1, uy1);
                ctx.lineTo(ux2, uy2);
                ctx.lineTo(lx2, ly2);
                ctx.lineTo(lx1, ly1);
                ctx.closePath();
                ctx.fillStyle = fillGrad;
                ctx.fill();

                ctx.save();
                ctx.shadowColor = 'rgba(56, 189, 248, 0.7)';
                ctx.shadowBlur = 7;
                ctx.beginPath();
                ctx.moveTo(ux1, uy1);
                ctx.lineTo(ux2, uy2);
                ctx.strokeStyle = 'rgba(103, 232, 249, 0.9)';
                ctx.lineWidth = 1.4;
                ctx.stroke();

                ctx.beginPath();
                ctx.moveTo(lx1, ly1);
                ctx.lineTo(lx2, ly2);
                ctx.strokeStyle = 'rgba(103, 232, 249, 0.9)';
                ctx.lineWidth = 1.4;
                ctx.stroke();
                ctx.restore();

                if (patterns.medianLine) {
                  const mx1 = toX(patterns.medianLine.startTime);
                  const my1 = toY(patterns.medianLine.startPrice);
                  const mx2 = toX(patterns.medianLine.endTime);
                  const my2 = toY(patterns.medianLine.endPrice);
                  if (mx1 !== null && my1 !== null && mx2 !== null && my2 !== null) {
                    ctx.save();
                    ctx.setLineDash([3, 4]);
                    ctx.beginPath();
                    ctx.moveTo(mx1, my1);
                    ctx.lineTo(mx2, my2);
                    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
                    ctx.lineWidth = 0.85;
                    ctx.stroke();
                    ctx.restore();
                  }
                }
              }
            }

            // 3. Harmonic X-A-B-C-D Wireframe Geometry (when toggled or expanded)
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

                ctx.beginPath();
                ctx.moveTo(pX.x, pX.y);
                ctx.lineTo(pA.x, pA.y);
                ctx.lineTo(pB.x, pB.y);
                ctx.closePath();
                ctx.fillStyle = 'rgba(99, 102, 241, 0.06)';
                ctx.fill();

                ctx.beginPath();
                ctx.moveTo(pB.x, pB.y);
                ctx.lineTo(pC.x, pC.y);
                ctx.lineTo(pD.x, pD.y);
                ctx.closePath();
                ctx.fillStyle = 'rgba(34, 211, 238, 0.07)';
                ctx.fill();

                ctx.beginPath();
                ctx.moveTo(pX.x, pX.y);
                ctx.lineTo(pA.x, pA.y);
                ctx.lineTo(pB.x, pB.y);
                ctx.lineTo(pC.x, pC.y);
                ctx.lineTo(pD.x, pD.y);
                ctx.strokeStyle = 'rgba(165, 180, 252, 0.88)';
                ctx.lineWidth = 1.25;
                ctx.stroke();

                // Harmonic PRZ shaded zone around Point D
                const przTopY = toY(h.przHigh);
                const przBotY = toY(h.przLow);
                if (przTopY !== null && przBotY !== null) {
                  const zy = Math.min(przTopY, przBotY);
                  const zh = Math.max(4, Math.abs(przBotY - przTopY));
                  const zx = Math.max(0, pD.x - barPx * 1.2);
                  const zw = Math.max(20, plotW - zx);
                  ctx.fillStyle =
                    h.bias === 'BULLISH'
                      ? 'rgba(34, 211, 238, 0.12)'
                      : 'rgba(244, 63, 94, 0.12)';
                  ctx.fillRect(zx, zy, zw, zh);
                }

                ctx.font = '700 9px "JetBrains Mono", monospace';
                for (const pt of [pX, pA, pB, pC, pD]) {
                  ctx.beginPath();
                  ctx.arc(pt.x, pt.y, pt.label === 'D' ? 3.4 : 2.8, 0, Math.PI * 2);
                  ctx.fillStyle = pt.label === 'D' ? '#22D3EE' : '#818CF8';
                  ctx.fill();
                  const txt =
                    pt.label === 'D'
                      ? `D $${formatPrice(h.points.D.price)}`
                      : pt.label;
                  const tw = ctx.measureText(txt).width;
                  ctx.fillStyle = pt.label === 'D' ? '#22D3EE' : '#E2E8F0';
                  ctx.fillText(
                    txt,
                    Math.max(4, Math.min(plotW - tw - 4, pt.x + 4)),
                    Math.max(12, Math.min(plotH - 6, pt.y - 4))
                  );
                }
              }
            }

            // 3.5 Subtle Time-Cycle Inflection Window beam (when expanded or standard)
            if (st.showPatterns && st.size !== 'compact' && patterns.digitalLevels) {
              const turnX = toX(patterns.digitalLevels.nextCycleTurnTime);
              if (turnX !== null && turnX > 10 && turnX < plotW - 10) {
                ctx.save();
                ctx.setLineDash([2, 4]);
                ctx.beginPath();
                ctx.moveTo(turnX, 14);
                ctx.lineTo(turnX, plotH);
                ctx.strokeStyle = 'rgba(192, 132, 252, 0.34)';
                ctx.lineWidth = 0.9;
                ctx.stroke();
                ctx.restore();
                const tag = `CYCLE +${patterns.digitalLevels.barsToTurn}B`;
                ctx.font = '600 8px "JetBrains Mono", monospace';
                const tw = ctx.measureText(tag).width;
                ctx.fillStyle = 'rgba(216, 180, 254, 0.8)';
                ctx.fillText(tag, Math.max(4, Math.min(plotW - tw - 4, turnX - tw / 2)), 11);
              }
            }

            // 4. Classical Target & Breakout Lines (viewport-clamped with full 2D anti-overlap registry)
            const placedLabels: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
            const placeNonOverlappingLabel = (
              rawX: number,
              rawY: number,
              width: number,
              height = 12,
              preferBelow = false
            ): { x: number; y: number } => {
              const x = Math.max(6, Math.min(plotW - width - 6, rawX));
              let y = Math.max(height + 2, Math.min(plotH - 6, rawY));
              const overlaps = (cx: number, cy: number) =>
                placedLabels.some(
                  (r) =>
                    cx < r.x2 + 4 &&
                    cx + width > r.x1 - 4 &&
                    cy - height < r.y2 + 2 &&
                    cy > r.y1 - 2
                );
              const offsets = preferBelow
                ? [0, 14, -14, 28, -28, 42, -42]
                : [0, -14, 14, -28, 28, -42, 42];
              for (const dy of offsets) {
                const candY = Math.max(height + 2, Math.min(plotH - 6, y + dy));
                if (!overlaps(x, candY)) {
                  y = candY;
                  break;
                }
              }
              placedLabels.push({ x1: x, y1: y - height, x2: x + width, y2: y });
              return { x, y };
            };

            if (st.showPatterns && lastX !== null) {
              const targetY = toY(patterns.breakoutTargetPrice);
              const breakY = toY(patterns.breakoutLevel);
              const isBull = patterns.patternBias !== 'BEARISH';

              if (breakY !== null && breakY > 8 && breakY < plotH - 8) {
                ctx.save();
                ctx.setLineDash([3, 3]);
                ctx.beginPath();
                ctx.moveTo(Math.max(0, lastX - barPx * 14), breakY);
                ctx.lineTo(plotW, breakY);
                ctx.strokeStyle = 'rgba(245, 158, 11, 0.5)';
                ctx.lineWidth = 0.9;
                ctx.stroke();
                ctx.restore();

                if (st.size !== 'compact') {
                  ctx.font = '600 8.5px "JetBrains Mono", monospace';
                  const bTxt = `BREAK $${formatPrice(patterns.breakoutLevel)}`;
                  const bw = ctx.measureText(bTxt).width;
                  const pos = placeNonOverlappingLabel(lastX + 6, breakY + 12, bw + 6, 12, true);
                  ctx.fillStyle = 'rgba(6, 10, 18, 0.78)';
                  ctx.fillRect(pos.x - 3, pos.y - 10, bw + 6, 12);
                  ctx.fillStyle = 'rgba(251, 191, 36, 0.92)';
                  ctx.fillText(bTxt, pos.x, pos.y);
                }
              }

              if (targetY !== null && targetY > 10 && targetY < plotH - 10) {
                const targetColor = isBull
                  ? 'rgba(52, 211, 153, 0.95)'
                  : 'rgba(251, 113, 133, 0.95)';
                ctx.save();
                ctx.setLineDash([5, 3]);
                ctx.beginPath();
                ctx.moveTo(Math.max(0, lastX), targetY);
                ctx.lineTo(plotW, targetY);
                ctx.strokeStyle = targetColor;
                ctx.lineWidth = 1.3;
                ctx.stroke();
                ctx.restore();

                ctx.font = '700 9px "JetBrains Mono", monospace';
                const moveSign = patterns.measuredMovePct >= 0 ? '+' : '';
                const label = `TGT $${formatPrice(patterns.breakoutTargetPrice)} (${moveSign}${patterns.measuredMovePct}%)`;
                const tw = ctx.measureText(label).width;
                const pos = placeNonOverlappingLabel(lastX + 6, targetY - 5, tw + 6, 12, false);
                ctx.fillStyle = 'rgba(6, 10, 18, 0.78)';
                ctx.fillRect(pos.x - 3, pos.y - 10, tw + 6, 12);
                ctx.fillStyle = targetColor;
                ctx.fillText(label, pos.x, pos.y);
              }
            }

            // 5. Predicted Forecast Wave Spline + Luminous Flowing Particles
            if (st.showForecast && patterns.ghostCandles.length > 0 && lastX !== null) {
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
                  ctx.save();
                  ctx.beginPath();
                  ctx.moveTo(wavePts[0].x, wavePts[0].y);
                  for (let i = 1; i < wavePts.length; i++) {
                    ctx.lineTo(wavePts[i].x, wavePts[i].y);
                  }
                  ctx.strokeStyle = isBull
                    ? 'rgba(16, 185, 129, 0.88)'
                    : 'rgba(244, 63, 94, 0.88)';
                  ctx.lineWidth = 1.65;
                  ctx.setLineDash([4, 3]);
                  ctx.stroke();
                  ctx.restore();

                  // Flowing starlight energy pulses racing along the predicted wave path
                  const segs = wavePts.length - 1;
                  for (let p = 0; p < 4; p++) {
                    const progress = ((phase * 0.24 + p / 4) % 1) * segs;
                    const idx = Math.min(segs - 1, Math.floor(progress));
                    const frac = progress - idx;
                    const px = wavePts[idx].x + (wavePts[idx + 1].x - wavePts[idx].x) * frac;
                    const py = wavePts[idx].y + (wavePts[idx + 1].y - wavePts[idx].y) * frac;

                    ctx.beginPath();
                    ctx.arc(px, py, 2.3, 0, Math.PI * 2);
                    ctx.fillStyle = isBull ? '#34D399' : '#FB7185';
                    ctx.fill();
                  }

                  ctx.font = '700 8.5px "JetBrains Mono", monospace';
                  for (const pt of wavePts) {
                    if (!pt.label) continue;
                    const isFinal = pt.label.endsWith('Target');
                    ctx.beginPath();
                    ctx.arc(pt.x, pt.y, isFinal ? 3.8 : 2.6, 0, Math.PI * 2);
                    ctx.fillStyle = isFinal
                      ? isBull
                        ? '#10B981'
                        : '#F43F5E'
                      : '#22D3EE';
                    ctx.fill();
                    if (st.size !== 'compact' || isFinal) {
                      const txt = isFinal && st.size === 'compact' ? 'Target' : pt.label;
                      const tw = ctx.measureText(txt).width;
                      const pos = placeNonOverlappingLabel(pt.x - tw * 0.35, pt.y - 9, tw + 6, 12, false);
                      ctx.fillStyle = 'rgba(6, 10, 18, 0.78)';
                      ctx.fillRect(pos.x - 3, pos.y - 10, tw + 6, 12);
                      ctx.fillStyle = isFinal
                        ? isBull
                          ? '#34D399'
                          : '#FDA4AF'
                        : '#67E8F9';
                      ctx.fillText(txt, pos.x, pos.y);
                    }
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
      candleSeriesRef.current = null;
      ghostSeriesRef.current = null;
      ema9Ref.current = null;
      ema21Ref.current = null;
    };
  }, []);

  // Push live candles, predicted ghost candles, EMAs & exact Entry / TP / SL holographic lines
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series || candles.length === 0) return;

    const refPrice = candles[candles.length - 1]?.close || livePrice;
    const priceFormat = getChartPriceFormat(refPrice);
    series.applyOptions({ priceFormat });
    ghostSeriesRef.current?.applyOptions({ priceFormat });
    ema9Ref.current?.applyOptions({ priceFormat });
    ema21Ref.current?.applyOptions({ priceFormat });

    series.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    if (analysis && showForecast && analysis.patterns.ghostCandles.length > 0) {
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

    if (analysis) {
      ema9Ref.current?.setData(
        analysis.emaSeries.ema9.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))
      );
      ema21Ref.current?.setData(
        analysis.emaSeries.ema21.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))
      );
    }

    for (const pl of priceLinesRef.current) {
      try {
        series.removePriceLine(pl);
      } catch {
        // Already removed
      }
    }
    priceLinesRef.current = [];

    if (activePosition && activePosition.symbol === symbol) {
      const beLocked =
        activePosition.stopLoss > 0 &&
        (activePosition.side === 'LONG'
          ? activePosition.stopLoss >= activePosition.entryPrice * 0.9999
          : activePosition.stopLoss <= activePosition.entryPrice * 1.0001);

      const entryLine = series.createPriceLine({
        price: activePosition.entryPrice,
        color: '#22D3EE',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: `ENTRY ${activePosition.side}`,
      });
      if (activePosition.takeProfit > 0) {
        const tpLine = series.createPriceLine({
          price: activePosition.takeProfit,
          color: '#00F5B8',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: 'TP',
        });
        priceLinesRef.current.push(tpLine);
      }
      if (activePosition.stopLoss > 0) {
        const slLine = series.createPriceLine({
          price: activePosition.stopLoss,
          color: beLocked ? '#34D399' : '#FF2E63',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: beLocked ? 'BE SL' : 'SL',
        });
        priceLinesRef.current.push(slLine);
      }
      priceLinesRef.current.push(entryLine);
    } else if (analysis) {
      const tpLine = series.createPriceLine({
        price: analysis.takeProfit1,
        color: '#10B981',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: true,
        title: 'TP1',
      });
      const slLine = series.createPriceLine({
        price: analysis.stopLoss,
        color: '#EF4444',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: true,
        title: 'SL',
      });
      priceLinesRef.current.push(tpLine, slLine);
    }
  }, [candles, analysis, activePosition, symbol, showForecast, livePrice]);

  const latestClose = candles[candles.length - 1]?.close ?? livePrice;
  const shownPrice =
    activePosition && activePosition.symbol === symbol && activePosition.markPrice
      ? activePosition.markPrice
      : latestClose || livePrice;

  const isBullLatest =
    candles.length > 0
      ? candles[candles.length - 1].close >= candles[candles.length - 1].open
      : (change24h ?? 0) >= 0;

  const posPnl = useMemo(() => {
    if (!activePosition || activePosition.symbol !== symbol) return null;
    if (activePosition.isRealExchange && typeof activePosition.unrealizedProfitUsd === 'number') {
      return activePosition.unrealizedProfitUsd;
    }
    return (
      ((activePosition.side === 'LONG'
        ? shownPrice - activePosition.entryPrice
        : activePosition.entryPrice - shownPrice) /
        activePosition.entryPrice) *
      activePosition.notionalUsd
    );
  }, [activePosition, symbol, shownPrice]);

  const posRoe =
    posPnl !== null && activePosition && activePosition.marginUsd > 0
      ? (posPnl / activePosition.marginUsd) * 100
      : null;

  const tradeForecastTelemetry = useMemo(() => {
    if (!activePosition || activePosition.symbol !== symbol) return null;

    const isBreakevenLocked =
      activePosition.stopLoss > 0 &&
      (activePosition.side === 'LONG'
        ? activePosition.stopLoss >= activePosition.entryPrice * 0.9999
        : activePosition.stopLoss <= activePosition.entryPrice * 1.0001);

    const slDistPct =
      activePosition.stopLoss > 0 && shownPrice > 0
        ? Math.abs((activePosition.stopLoss - shownPrice) / shownPrice) * 100
        : null;
    const tpDistPct =
      activePosition.takeProfit > 0 && shownPrice > 0
        ? Math.abs((activePosition.takeProfit - shownPrice) / shownPrice) * 100
        : null;

    let status: 'ALIGNED' | 'CONFLICT_SL' | 'DIVERGENT' | null = null;
    if (analysis) {
      const bias = analysis.patterns.patternBias;
      const forecastSide: 'LONG' | 'SHORT' =
        bias === 'BULLISH'
          ? 'LONG'
          : bias === 'BEARISH'
            ? 'SHORT'
            : analysis.patterns.measuredMovePct >= 0
              ? 'LONG'
              : 'SHORT';
      const aligned = forecastSide === activePosition.side;
      const tgt = analysis.patterns.breakoutTargetPrice;
      const crossesSl =
        activePosition.stopLoss > 0 &&
        (activePosition.side === 'SHORT'
          ? tgt >= activePosition.stopLoss
          : tgt <= activePosition.stopLoss);

      if (aligned) {
        status = 'ALIGNED';
      } else if (crossesSl && !isBreakevenLocked) {
        status = 'CONFLICT_SL';
      } else {
        status = 'DIVERGENT';
      }
    }

    return {
      isBreakevenLocked,
      slDistPct,
      tpDistPct,
      status,
    };
  }, [activePosition, symbol, shownPrice, analysis]);

  const chartHeightClass =
    size === 'expanded'
      ? 'h-[360px] lg:h-[430px]'
      : size === 'medium'
        ? 'h-[225px] lg:h-[255px]'
        : 'h-[172px] lg:h-[192px]';

  return (
    <div
      onClick={onFocus}
      className={`group relative flex flex-col rounded-2xl transition-all duration-300 backdrop-blur-[2px] ${
        size === 'expanded'
          ? 'w-full max-w-[920px]'
          : 'w-full'
      } ${
        tradeForecastTelemetry?.status === 'CONFLICT_SL'
          ? 'border border-rose-400/45 bg-[#030714]/22 shadow-[0_0_28px_-12px_rgba(251,113,133,0.45)]'
          : isFocused
            ? 'border border-cyan-400/35 bg-[#030714]/22 shadow-[0_0_32px_-12px_rgba(34,211,238,0.42)]'
            : 'border border-white/[0.09] bg-[#030714]/14 hover:border-cyan-400/25'
      }`}
    >
      {/* Floating Ultra-Sheer Header over Stars */}
      <div className="px-3 pt-2 pb-1 flex flex-wrap items-center justify-between gap-1.5 text-[11px] font-mono-num">
        <div className="flex items-center gap-2 min-w-0">
          {logoUrl ? (
            <span className="w-5 h-5 rounded-full shrink-0 bg-slate-900/85 ring-1 ring-white/20 flex items-center justify-center overflow-hidden p-0.5">
              <img
                src={logoUrl}
                alt={symbol}
                className="w-full h-full rounded-full object-contain"
              />
            </span>
          ) : (
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{
                backgroundColor:
                  activePosition && activePosition.symbol === symbol
                    ? activePosition.side === 'LONG'
                      ? '#00F5B8'
                      : '#FF2E63'
                    : sectorColor ?? '#38BDF8',
                boxShadow: `0 0 8px ${
                  activePosition && activePosition.symbol === symbol
                    ? activePosition.side === 'LONG'
                      ? '#00F5B8'
                      : '#FF2E63'
                    : sectorColor ?? '#38BDF8'
                }`,
              }}
            />
          )}
          <span className="font-bold text-white tracking-tight">
            {symbol.replace('USDT', '')}/USDT
          </span>
          <span
            dir="ltr"
            className={`font-bold ${isBullLatest ? 'text-emerald-300' : 'text-rose-300'}`}
          >
            ${formatPrice(shownPrice)}
          </span>
          {activePosition && activePosition.symbol === symbol && posPnl !== null ? (
            <span
              dir="ltr"
              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded bg-black/35 border ${
                posPnl >= 0
                  ? 'border-emerald-400/35 text-emerald-300'
                  : 'border-rose-400/35 text-rose-300'
              }`}
            >
              {activePosition.side} {activePosition.leverage}x · {posPnl >= 0 ? '+' : '-'}$
              {Math.abs(posPnl).toFixed(2)}
              {posRoe !== null ? ` (${posRoe >= 0 ? '+' : ''}${posRoe.toFixed(1)}%)` : ''}
            </span>
          ) : typeof change24h === 'number' ? (
            <span
              dir="ltr"
              className={`text-[10px] font-semibold ${
                change24h >= 0 ? 'text-emerald-300/90' : 'text-rose-300/90'
              }`}
            >
              {change24h >= 0 ? '+' : ''}
              {change24h.toFixed(2)}%
            </span>
          ) : null}
          {sectorLabel && size !== 'compact' && (
            <span className="text-[10px] text-slate-300/80 hidden sm:inline">
              · {sectorLabel}
            </span>
          )}
        </div>

        {/* Timeframe + Overlay Toggles + Zoom + Independent Close */}
        <div
          className="flex items-center gap-1 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          {MINI_TFS.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setTf(item)}
              className={`px-1.5 py-0.5 rounded text-[10px] transition-colors cursor-pointer ${
                tf === item
                  ? 'bg-cyan-400/22 text-cyan-100 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {item}
            </button>
          ))}

          <button
            type="button"
            onClick={() => setShowPatterns((v) => !v)}
            className={`px-1.5 py-0.5 rounded text-[10px] transition-colors cursor-pointer ${
              showPatterns
                ? 'bg-cyan-400/18 text-cyan-200'
                : 'text-slate-500 hover:text-slate-200'
            }`}
            title={lang === 'ar' ? 'إظهار/إخفاء النماذج الفنية' : 'Toggle Classical Patterns'}
          >
            {lang === 'ar' ? 'نماذج' : 'Pat'}
          </button>
          <button
            type="button"
            onClick={() => setShowForecast((v) => !v)}
            className={`px-1.5 py-0.5 rounded text-[10px] transition-colors cursor-pointer ${
              showForecast
                ? 'bg-emerald-400/18 text-emerald-200'
                : 'text-slate-500 hover:text-slate-200'
            }`}
            title={lang === 'ar' ? 'إظهار/إخفاء مسار التنبؤ' : 'Toggle Forecast Path'}
          >
            {lang === 'ar' ? 'تنبؤ' : 'Wave'}
          </button>
          {size !== 'compact' && (
            <button
              type="button"
              onClick={() => setShowHarmonic((v) => !v)}
              className={`px-1.5 py-0.5 rounded text-[10px] transition-colors cursor-pointer ${
                showHarmonic
                  ? 'bg-indigo-400/22 text-indigo-200'
                  : 'text-slate-500 hover:text-slate-200'
              }`}
              title="Harmonic XABCD"
            >
              XABCD
            </button>
          )}

          <button
            type="button"
            onClick={onToggleSize}
            className="p-1 rounded text-slate-300 hover:text-cyan-200 hover:bg-white/[0.08] transition-colors cursor-pointer"
            title={
              size === 'expanded'
                ? lang === 'ar'
                  ? 'تصغير الشارت'
                  : 'Restore Size'
                : lang === 'ar'
                  ? 'تكبير الشارت بتركيز كامل'
                  : 'Expand Holographic Chart'
            }
          >
            {size === 'expanded' ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-slate-300 hover:text-rose-300 hover:bg-rose-500/15 transition-colors cursor-pointer"
            title={lang === 'ar' ? 'إغلاق هذه البطاقة' : 'Close Chart Card'}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Trade-vs-Forecast Alignment / Conflict Guard + Exact TP/SL Distance Strip */}
      {activePosition && activePosition.symbol === symbol && tradeForecastTelemetry && (
        <div className="px-3 pb-1 flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
          <div className="flex flex-wrap items-center gap-1.5">
            {tradeForecastTelemetry.status === 'ALIGNED' && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/14 border border-emerald-400/30 text-emerald-200 font-medium">
                <CheckCircle2 className="w-3 h-3 text-emerald-300 shrink-0" />
                <span>
                  {lang === 'ar'
                    ? activePosition.side === 'SHORT'
                      ? 'متوافق مع مسار الهبوط'
                      : 'متوافق مع مسار الصعود'
                    : `Aligned with ${activePosition.side} Forecast`}
                </span>
              </span>
            )}
            {tradeForecastTelemetry.status === 'CONFLICT_SL' && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-rose-500/18 border border-rose-400/45 text-rose-200 font-semibold animate-pulse">
                <AlertTriangle className="w-3 h-3 text-rose-300 shrink-0" />
                <span>
                  {lang === 'ar'
                    ? 'تعارض: التنبؤ انقلب نحو الستوب'
                    : 'Conflict: Forecast Targets Past SL'}
                </span>
              </span>
            )}
            {tradeForecastTelemetry.status === 'DIVERGENT' && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/14 border border-amber-400/35 text-amber-200 font-medium">
                <AlertTriangle className="w-3 h-3 text-amber-300 shrink-0" />
                <span>
                  {lang === 'ar'
                    ? 'تباعد: التنبؤ معاكس للصفقة'
                    : 'Divergent: Forecast Opposes Trade'}
                </span>
              </span>
            )}
            {tradeForecastTelemetry.isBreakevenLocked && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-teal-500/16 border border-teal-400/35 text-teal-200 font-semibold">
                <ShieldCheck className="w-3 h-3 text-teal-300 shrink-0" />
                <span>{lang === 'ar' ? 'مؤمّن عند الدخول' : 'BE Secured'}</span>
              </span>
            )}
          </div>

          <div dir="ltr" className="flex items-center gap-2 font-mono-num text-[9.5px] shrink-0">
            {activePosition.stopLoss > 0 && (
              <span
                className={
                  tradeForecastTelemetry.isBreakevenLocked
                    ? 'text-teal-300'
                    : tradeForecastTelemetry.slDistPct !== null &&
                        tradeForecastTelemetry.slDistPct < 0.45
                      ? 'text-rose-300 font-semibold'
                      : 'text-rose-300/85'
                }
              >
                {tradeForecastTelemetry.isBreakevenLocked ? 'BE' : 'SL'} $
                {formatPrice(activePosition.stopLoss)}
                {tradeForecastTelemetry.slDistPct !== null
                  ? ` (${tradeForecastTelemetry.slDistPct.toFixed(2)}%)`
                  : ''}
              </span>
            )}
            {activePosition.takeProfit > 0 && (
              <span className="text-emerald-300/90">
                TP ${formatPrice(activePosition.takeProfit)}
                {tradeForecastTelemetry.tpDistPct !== null
                  ? ` (${tradeForecastTelemetry.tpDistPct.toFixed(2)}%)`
                  : ''}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Live Detected Classical Pattern & Measured Target Micro-Strip (100% Sheer over Cosmos) */}
      {analysis && (
        <div className="px-3 pb-1 flex flex-wrap items-center justify-between gap-2 text-[10px]">
          <div className="flex items-center gap-1.5 min-w-0 truncate">
            <Sparkles className="w-3 h-3 text-cyan-300/90 shrink-0" />
            <span className="text-cyan-200/95 font-medium truncate">
              {lang === 'ar' ? analysis.patterns.patternNameAr : analysis.patterns.patternNameEn}
            </span>
            <span className="text-slate-500" aria-hidden="true">·</span>
            <span
              className={`font-mono-num ${
                analysis.patterns.patternBias === 'BULLISH'
                  ? 'text-emerald-300'
                  : analysis.patterns.patternBias === 'BEARISH'
                    ? 'text-rose-300'
                    : 'text-sky-300'
              }`}
            >
              {analysis.conviction}%
            </span>
          </div>
          <div dir="ltr" className="font-mono-num text-slate-300/90 shrink-0">
            <span className="text-slate-400">TGT </span>
            <strong
              className={
                analysis.patterns.patternBias === 'BEARISH' ? 'text-rose-300' : 'text-emerald-300'
              }
            >
              ${formatPrice(analysis.patterns.breakoutTargetPrice)} (
              {analysis.patterns.measuredMovePct >= 0 ? '+' : ''}
              {analysis.patterns.measuredMovePct}%)
            </strong>
          </div>
        </div>
      )}

      {/* True Feathered Transparent-Edge Mask Container — Space Cosmos Shines Right Through! */}
      <div
        className={`relative w-full overflow-hidden transition-all duration-300 ${chartHeightClass}`}
        style={{
          maskImage:
            'radial-gradient(ellipse 96% 93% at 50% 50%, #000 72%, rgba(0, 0, 0, 0.72) 88%, transparent 100%)',
          WebkitMaskImage:
            'radial-gradient(ellipse 96% 93% at 50% 50%, #000 72%, rgba(0, 0, 0, 0.72) 88%, transparent 100%)',
        }}
      >
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 80% 76% at 50% 50%, rgba(2, 6, 18, 0.42) 0%, rgba(2, 6, 18, 0.14) 68%, rgba(2, 6, 18, 0) 100%)',
          }}
        />
        <div ref={containerRef} className="relative z-10 w-full h-full" />
        <canvas
          ref={overlayCanvasRef}
          className="pointer-events-none absolute inset-0 z-20"
        />
      </div>
    </div>
  );
}
