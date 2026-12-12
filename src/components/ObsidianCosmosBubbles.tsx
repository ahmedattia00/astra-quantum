import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  Move,
  Radar,
  Rotate3d,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { Lang, TickerItem, VaultPosition } from '../types/market';
import { formatCompactUsd, formatPrice } from '../lib/i18n';
import { cosmosAudio } from '../lib/cosmosAudio';

export type CryptoSectorId = 'L1' | 'PAY' | 'DEFI' | 'AI' | 'L2' | 'MEME' | 'INFRA';

export interface SectorMeta {
  id: CryptoSectorId;
  nameAr: string;
  nameEn: string;
  color: string;
  rgb: string;
  baseAngle: number;
  arcSpan: number;
}

export const CRYPTO_SECTORS: Record<CryptoSectorId, SectorMeta> = {
  L1: {
    id: 'L1',
    nameAr: 'الطبقة الأولى',
    nameEn: 'Layer-1',
    color: '#38BDF8',
    rgb: '56, 189, 248',
    baseAngle: -Math.PI * 0.72,
    arcSpan: Math.PI * 0.56,
  },
  DEFI: {
    id: 'DEFI',
    nameAr: 'التمويل اللامركزي',
    nameEn: 'DeFi & RWA',
    color: '#FBBF24',
    rgb: '251, 191, 36',
    baseAngle: -Math.PI * 0.16,
    arcSpan: Math.PI * 0.44,
  },
  AI: {
    id: 'AI',
    nameAr: 'الذكاء والبيانات',
    nameEn: 'AI & Data',
    color: '#2DD4BF',
    rgb: '45, 212, 191',
    baseAngle: Math.PI * 0.24,
    arcSpan: Math.PI * 0.32,
  },
  PAY: {
    id: 'PAY',
    nameAr: 'المدفوعات',
    nameEn: 'Payments',
    color: '#818CF8',
    rgb: '129, 140, 248',
    baseAngle: Math.PI * 0.54,
    arcSpan: Math.PI * 0.26,
  },
  L2: {
    id: 'L2',
    nameAr: 'شبكات التوسع',
    nameEn: 'Layer-2',
    color: '#60A5FA',
    rgb: '96, 165, 250',
    baseAngle: Math.PI * 0.78,
    arcSpan: Math.PI * 0.22,
  },
  MEME: {
    id: 'MEME',
    nameAr: 'الميمز والزخم',
    nameEn: 'Memes',
    color: '#F472B6',
    rgb: '244, 114, 182',
    baseAngle: Math.PI * 1.0,
    arcSpan: Math.PI * 0.24,
  },
  INFRA: {
    id: 'INFRA',
    nameAr: 'المنصات والألعاب',
    nameEn: 'Exchange & Gaming',
    color: '#FB923C',
    rgb: '251, 146, 60',
    baseAngle: -Math.PI * 1.15,
    arcSpan: Math.PI * 0.26,
  },
};

const FALLBACK_COIN_SECTOR: Record<string, CryptoSectorId> = {
  BTC: 'L1',
  ETH: 'L1',
  SOL: 'L1',
  ADA: 'L1',
  AVAX: 'L1',
  SUI: 'L1',
  TON: 'L1',
  NEAR: 'L1',
  DOT: 'L1',
  ATOM: 'L1',
  APT: 'L1',
  SEI: 'L1',
  HBAR: 'L1',
  ICP: 'L1',
  XRP: 'PAY',
  TRX: 'PAY',
  LTC: 'PAY',
  XLM: 'PAY',
  BCH: 'PAY',
  XMR: 'PAY',
  BNB: 'INFRA',
  OKB: 'INFRA',
  CRO: 'INFRA',
  LEO: 'INFRA',
  SAND: 'INFRA',
  GALA: 'INFRA',
  LINK: 'DEFI',
  UNI: 'DEFI',
  AAVE: 'DEFI',
  ONDO: 'DEFI',
  ENA: 'DEFI',
  LDO: 'DEFI',
  JUP: 'DEFI',
  TAO: 'AI',
  FET: 'AI',
  RENDER: 'AI',
  RNDR: 'AI',
  GRT: 'AI',
  WLD: 'AI',
  FIL: 'AI',
  ARB: 'L2',
  OP: 'L2',
  POL: 'L2',
  STRK: 'L2',
  MNT: 'L2',
  STX: 'L2',
  DOGE: 'MEME',
  SHIB: 'MEME',
  PEPE: 'MEME',
  WIF: 'MEME',
  BONK: 'MEME',
  FLOKI: 'MEME',
};

export function getCoinSector(symbol: string, explicitSector?: string): SectorMeta {
  if (explicitSector && explicitSector in CRYPTO_SECTORS) {
    return CRYPTO_SECTORS[explicitSector as CryptoSectorId];
  }
  const base = symbol.replace(/USDT$/i, '').toUpperCase();
  const id = FALLBACK_COIN_SECTOR[base] ?? 'DEFI';
  return CRYPTO_SECTORS[id];
}

// Persistent offscreen logo image cache so 100 official CoinMarketCap logos render crisp at 60fps
const loadedLogoImages = new Map<string, HTMLImageElement | 'error'>();

function getCachedLogoImage(url?: string): HTMLImageElement | null {
  if (!url) return null;
  const existing = loadedLogoImages.get(url);
  if (existing === 'error') return null;
  if (existing) {
    return existing.complete && existing.naturalWidth > 0 ? existing : null;
  }
  const img = new Image();
  img.decoding = 'async';
  img.onerror = () => {
    loadedLogoImages.set(url, 'error');
  };
  img.src = url;
  loadedLogoImages.set(url, img);
  return null;
}

interface BubbleNode {
  symbol: string;
  base: string;
  name: string;
  rank: number;
  logoUrl?: string;
  sector: SectorMeta;
  price: number;
  change24h: number;
  volume24h: number;
  marketCap: number;
  binanceListed: boolean;
  surgeScore: number;
  isSurging: boolean;
  baseAngle: number;
  orbitFactor: number;
  orbitSpeed: number;
  baseZ: number; // Intrinsic 3D galactic elevation (-1 .. 1)
  radius: number;
  phase: number;
  // Computed live 3D-projected coords each frame
  px: number; // Camera-relative projected X before pan & zoom
  py: number; // Camera-relative projected Y before pan & zoom
  sx: number; // Final screen X
  sy: number; // Final screen Y
  sr: number; // Final screen radius
  zDepth: number; // Normalized rotated 3D depth (-1 far .. +1 near)
  trailAngle: number;
}

export interface FlyToRequest {
  symbol: string;
  nonce: number;
  openChart?: boolean;
}

interface ObsidianCosmosBubblesProps {
  lang: Lang;
  tickers: TickerItem[];
  positions: VaultPosition[];
  openChartSymbols: string[];
  hasExpandedChart: boolean;
  sculptureLayout?: 'center' | 'elevated' | 'top';
  flyToRequest?: FlyToRequest | null;
  onSelectBubble: (ticker: TickerItem) => void;
}

const MIN_ZOOM = 0.12;
const MAX_ZOOM = 6.0;

export function ObsidianCosmosBubbles({
  lang,
  tickers,
  positions,
  openChartSymbols,
  hasExpandedChart,
  sculptureLayout = 'elevated',
  flyToRequest = null,
  onSelectBubble,
}: ObsidianCosmosBubblesProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [selectedSector, setSelectedSector] = useState<CryptoSectorId | 'ALL'>('ALL');
  const [surgeOnly, setSurgeOnly] = useState<boolean>(false);
  const [dragMode, setDragMode] = useState<'PAN' | 'ORBIT360'>('PAN');
  const [coinLimit, setCoinLimit] = useState<25 | 50 | 100>(100);
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [jumpQuery, setJumpQuery] = useState<string>('');
  const [jumpFocused, setJumpFocused] = useState<boolean>(false);
  const [filtersOpen, setFiltersOpen] = useState<boolean>(false);
  const [hoveredBubble, setHoveredBubble] = useState<{
    ticker: TickerItem;
    sector: SectorMeta;
    x: number;
    y: number;
    isSurging: boolean;
    position?: VaultPosition;
  } | null>(null);

  // Full 360° 3D Orbital Camera + Unrestricted Free Pan with Inertial Momentum + Hyper-Jump Warp State
  const camRef = useRef({
    zoom: 1,
    targetZoom: 1,
    panX: 0,
    panY: 0,
    targetPanX: 0,
    targetPanY: 0,
    velPanX: 0,
    velPanY: 0,
    yaw: 0,
    targetYaw: 0,
    pitch: 0.24, // Subtle cinematic 3D galactic inclination
    targetPitch: 0.24,
    parallaxX: 0,
    parallaxY: 0,
    targetParallaxX: 0,
    targetParallaxY: 0,
    warpFlash: 0, // 0..1 hyperspace streak burst on Hyper-Jump
    highlightSymbol: null as string | null,
    highlightUntil: 0,
    followSymbol: null as string | null,
    followFrames: 0,
  });

  // Pointer drag/hover tracking
  const pointerRef = useRef({
    isDown: false,
    activeAction: 'PAN' as 'PAN' | 'ORBIT360',
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    dragDist: 0,
    mouseX: -9999,
    mouseY: -9999,
    hoveredSymbol: null as string | null,
  });

  const nodesRef = useRef<BubbleNode[]>([]);

  const visibleTickers = useMemo(() => tickers.slice(0, coinLimit), [tickers, coinLimit]);

  // Real-time Liquidity Pulse Radar: identify top breakout/surge candidates across all Top 100 coins
  const surgingSymbols = useMemo(() => {
    const scored = visibleTickers.map((tk) => {
      const mcap = tk.marketCap && tk.marketCap > 0 ? tk.marketCap : Math.max(tk.volume24h * 8, 1);
      const turnover = Math.min(2, tk.volume24h / mcap); // High vol/mcap ratio signals institutional surge
      const absChg = Math.abs(tk.change24h);
      const score = absChg * 1.45 + turnover * 16 + (tk.volume24h > 120_000_000 ? 2.2 : 0);
      return { tk, score, absChg };
    });
    scored.sort((a, b) => b.score - a.score);
    const topSurge = scored.filter((s) => s.absChg >= 2.6 || s.score >= 7.5).slice(0, 7);
    return {
      map: new Map(scored.map((s) => [s.tk.symbol, s.score])),
      set: new Set(topSurge.map((s) => s.tk.symbol)),
      leaders: topSurge.slice(0, 4).map((s) => s.tk),
    };
  }, [visibleTickers]);

  const positionMap = useMemo(() => {
    const map = new Map<string, VaultPosition>();
    for (const p of positions) {
      map.set(p.symbol, p);
    }
    return map;
  }, [positions]);

  const openChartSet = useMemo(() => new Set(openChartSymbols), [openChartSymbols]);

  const stateRef = useRef({
    tickers: visibleTickers,
    positionMap,
    openChartSet,
    selectedSector,
    surgeOnly,
    hasExpandedChart,
    sculptureLayout,
    lang,
  });
  stateRef.current = {
    tickers: visibleTickers,
    positionMap,
    openChartSet,
    selectedSector,
    surgeOnly,
    hasExpandedChart,
    sculptureLayout,
    lang,
  };

  // Arrange Top 25 / 50 / 100 into a spacious 3D galactic constellation
  useEffect(() => {
    if (visibleTickers.length === 0) return;

    const bySector = new Map<CryptoSectorId, TickerItem[]>();
    for (const tk of visibleTickers) {
      const sec = getCoinSector(tk.symbol, tk.sector);
      const list = bySector.get(sec.id) ?? [];
      list.push(tk);
      bySector.set(sec.id, list);
    }

    const prevMap = new Map(nodesRef.current.map((n) => [n.symbol, n]));
    const nextNodes: BubbleNode[] = [];
    const densityScale = visibleTickers.length > 60 ? 0.88 : visibleTickers.length > 30 ? 0.94 : 1;

    for (const [secId, list] of bySector.entries()) {
      const sec = CRYPTO_SECTORS[secId];
      const sorted = [...list].sort(
        (a, b) => (a.rank ?? 999) - (b.rank ?? 999) || b.volume24h - a.volume24h
      );

      const ringBands = [0.66, 0.86, 1.06, 1.26, 1.46];
      const ringBuckets: TickerItem[][] = ringBands.map(() => []);
      sorted.forEach((tk, idx) => {
        const ringIdx = idx < 2 ? 0 : idx < 5 ? 1 : idx < 10 ? 2 : idx < 16 ? 3 : 4;
        ringBuckets[ringIdx].push(tk);
      });

      ringBuckets.forEach((bucket, ringIdx) => {
        const count = bucket.length;
        if (count === 0) return;
        const orbitFactor = ringBands[ringIdx];
        const spanBoost = 1 + ringIdx * 0.09;
        const speedBase = 0.00024 - ringIdx * 0.000032;

        bucket.forEach((tk, posInRing) => {
          const base = tk.baseAsset || tk.symbol.replace(/USDT$/i, '');
          const rank = tk.rank ?? 99;
          const existing = prevMap.get(tk.symbol);

          if (tk.logoUrl) getCachedLogoImage(tk.logoUrl);

          const rankNorm = Math.max(0, 1 - Math.log10(Math.max(1, rank)) / 2.05);
          const volNorm = Math.min(
            1,
            Math.max(0, (Math.log10(Math.max(250_000, tk.volume24h)) - 5.6) / 4.0)
          );
          const momNorm = Math.min(1, Math.abs(tk.change24h) / 10);
          const isSurging = surgingSymbols.set.has(tk.symbol);
          const rawRadius =
            (13.5 + rankNorm * 13.5 + volNorm * 5.2 + momNorm * 2.4 + (isSurging ? 2.5 : 0)) *
            densityScale;
          const radius = Math.max(12.5, Math.min(33, rawRadius));

          const frac = count === 1 ? 0.5 : (posInRing + 0.5) / count;
          const stagger = ringIdx % 2 === 0 ? -0.03 : 0.03;
          const angle = sec.baseAngle + (frac - 0.5) * sec.arcSpan * spanBoost + stagger;
          // Distinct 3D galactic elevation per star so 360° spinning reveals true volumetric nebula depth!
          const baseZ = Math.sin(rank * 1.9 + ringIdx * 2.1) * 0.24 + (isSurging ? 0.16 : 0);

          nextNodes.push({
            symbol: tk.symbol,
            base,
            name: tk.name ?? base,
            rank,
            logoUrl: tk.logoUrl,
            sector: sec,
            price: tk.price,
            change24h: tk.change24h,
            volume24h: tk.volume24h,
            marketCap: tk.marketCap ?? 0,
            binanceListed: tk.binanceListed !== false,
            surgeScore: surgingSymbols.map.get(tk.symbol) ?? 0,
            isSurging,
            baseAngle: existing ? existing.baseAngle * 0.25 + angle * 0.75 : angle,
            orbitFactor: existing ? existing.orbitFactor * 0.25 + orbitFactor * 0.75 : orbitFactor,
            orbitSpeed: speedBase,
            baseZ: existing ? existing.baseZ * 0.6 + baseZ * 0.4 : baseZ,
            radius: existing ? existing.radius * 0.65 + radius * 0.35 : radius,
            phase: existing ? existing.phase : rank * 0.73 + ringIdx * 1.4,
            px: existing?.px ?? 0,
            py: existing?.py ?? 0,
            sx: existing?.sx ?? 0,
            sy: existing?.sy ?? 0,
            sr: existing?.sr ?? radius,
            zDepth: existing?.zDepth ?? 0,
            trailAngle: existing?.trailAngle ?? angle,
          });
        });
      });
    }

    nodesRef.current = nextNodes;
  }, [visibleTickers, surgingSymbols]);

  // Hyper-Jump Fly-To Camera Trigger
  const triggerHyperJump = useCallback(
    (targetSymbol: string, openChart = true) => {
      const sym = targetSymbol.toUpperCase();
      // Ensure coin is visible if it's beyond current limit
      const fullIdx = tickers.findIndex((t) => t.symbol === sym);
      if (fullIdx >= coinLimit) {
        setCoinLimit(100);
      }
      setSelectedSector('ALL');
      setSurgeOnly(false);

      const cam = camRef.current;
      cam.velPanX = 0;
      cam.velPanY = 0;
      cam.targetZoom = 2.45;
      cam.warpFlash = 1;
      cam.highlightSymbol = sym;
      cam.highlightUntil = Date.now() + 3600;
      cam.followSymbol = sym;
      cam.followFrames = 48; // Smoothly track moving planet while flying into it!
      setZoomPercent(245);
      cosmosAudio.playHyperJump();

      if (openChart) {
        const found = tickers.find((t) => t.symbol === sym);
        if (found) {
          onSelectBubble(found);
        }
      }
    },
    [tickers, coinLimit, onSelectBubble]
  );

  // React to external Hyper-Jump requests (e.g., new live trade auto-opened or bottom card Fly-To!)
  const lastFlyNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!flyToRequest || flyToRequest.nonce === lastFlyNonceRef.current) return;
    lastFlyNonceRef.current = flyToRequest.nonce;
    triggerHyperJump(flyToRequest.symbol, Boolean(flyToRequest.openChart));
  }, [flyToRequest, triggerHyperJump]);

  const applyZoomFactor = useCallback((factor: number) => {
    const cam = camRef.current;
    cam.followSymbol = null;
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, cam.targetZoom * factor));
    cam.targetZoom = next;
    setZoomPercent(Math.round(next * 100));
    cosmosAudio.playZoomMotion(next, factor > 1);
  }, []);

  const resetCamera = useCallback(() => {
    const cam = camRef.current;
    cam.followSymbol = null;
    cam.velPanX = 0;
    cam.velPanY = 0;
    cam.targetZoom = 1;
    cam.targetPanX = 0;
    cam.targetPanY = 0;
    cam.targetYaw = 0;
    cam.targetPitch = 0.24;
    setZoomPercent(100);
    setSelectedSector('ALL');
    setSurgeOnly(false);
    cosmosAudio.playChartAction('close');
  }, []);

  // Main 60FPS 360° 3D Free-Roaming Galactic Observatory Renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = window.innerWidth;
    let height = window.innerHeight;

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    syncSize();
    window.addEventListener('resize', syncSize);

    // Pre-generate 32 hyperspace warp streak angles for Hyper-Jump visual burst
    const warpAngles = Array.from({ length: 36 }, (_, i) => (i / 36) * Math.PI * 2 + (i % 3) * 0.04);

    let rafId = 0;
    let tick = 0;

    const render = () => {
      if (!reducedMotion) tick += 1;

      const cam = camRef.current;
      const ptr = pointerRef.current;

      // Apply smooth inertial glide after releasing pan drag
      if (!ptr.isDown && (Math.abs(cam.velPanX) > 0.1 || Math.abs(cam.velPanY) > 0.1)) {
        cam.targetPanX += cam.velPanX;
        cam.targetPanY += cam.velPanY;
        cam.velPanX *= 0.92;
        cam.velPanY *= 0.92;
      }

      cam.zoom += (cam.targetZoom - cam.zoom) * 0.12;
      cam.panX += (cam.targetPanX - cam.panX) * 0.13;
      cam.panY += (cam.targetPanY - cam.panY) * 0.13;
      cam.yaw += (cam.targetYaw - cam.yaw) * 0.12;
      cam.pitch += (cam.targetPitch - cam.pitch) * 0.12;
      cam.parallaxX += (cam.targetParallaxX - cam.parallaxX) * 0.06;
      cam.parallaxY += (cam.targetParallaxY - cam.parallaxY) * 0.06;

      if (cam.warpFlash > 0.008) cam.warpFlash *= 0.91;
      else cam.warpFlash = 0;

      const st = stateRef.current;
      const nodes = nodesRef.current;
      const now = Date.now();

      ctx.clearRect(0, 0, width, height);

      if (nodes.length > 0) {
        const cx = width * 0.5;
        const cy = height * 0.49;
        const galaxyRadius = Math.min(width * 0.45, 620);
        const cosYaw = Math.cos(cam.yaw);
        const sinYaw = Math.sin(cam.yaw);
        const cosPitch = Math.cos(cam.pitch);
        const sinPitch = Math.sin(cam.pitch);
        const fov = 1150;

        // 3D helper projecting any point in the rotating 360° galactic disk
        const project3D = (x3: number, y3: number, z3: number) => {
          // 1. Rotate around vertical/galactic spin axis (360° Yaw)
          const rx = x3 * cosYaw - y3 * sinYaw;
          const ry = x3 * sinYaw + y3 * cosYaw;
          // 2. Tilt 3D galactic inclination (Pitch)
          const py = ry * cosPitch - z3 * sinPitch;
          const pz = ry * sinPitch + z3 * cosPitch;
          // 3. True perspective depth factor
          const persp = fov / Math.max(260, fov - pz);
          return { px: rx * persp, py: py * persp, pz, persp };
        };

        // Balance sculpture anchor for live Profit-Engine energy conduits
        const balanceCoreX = width * 0.5;
        const balanceCoreY =
          st.sculptureLayout === 'top'
            ? height * 0.16
            : st.sculptureLayout === 'elevated'
              ? height * 0.195
              : height * 0.43;

        // 1. Compute true 3D orbital coordinates for all coins
        for (const n of nodes) {
          const ang = n.baseAngle + (reducedMotion ? 0 : tick * n.orbitSpeed);
          n.trailAngle = ang;
          const driftR = reducedMotion ? 0 : Math.sin(tick * 0.015 + n.phase) * 5;
          const rad = galaxyRadius * n.orbitFactor + driftR;

          const x3 = Math.cos(ang) * rad;
          const y3 = Math.sin(ang) * rad * 0.82;
          const z3 =
            n.baseZ * galaxyRadius * 0.55 +
            (reducedMotion ? 0 : Math.sin(tick * 0.016 + n.phase) * 18);

          const proj = project3D(x3, y3, z3);
          n.px = proj.px;
          n.py = proj.py;
          n.zDepth = Math.max(-1, Math.min(1, proj.pz / (galaxyRadius * 0.9)));

          // If Hyper-Jump is locking onto this planet, smoothly steer pan straight to center it!
          if (cam.followSymbol === n.symbol && cam.followFrames > 0) {
            cam.targetPanX = -n.px * cam.targetZoom;
            cam.targetPanY = -n.py * cam.targetZoom;
            cam.followFrames -= 1;
            if (cam.followFrames === 0) cam.followSymbol = null;
          }

          const pFactor = 0.35 + (n.zDepth + 1) * 0.45;
          n.sx = n.px * cam.zoom + cx + cam.panX + cam.parallaxX * pFactor;
          n.sy = n.py * cam.zoom + cy + cam.panY + cam.parallaxY * pFactor;
          // True wide-range perspective radius scaling: shrinks into distant stars at 12% zoom, expands huge at 600% zoom!
          n.sr = Math.max(2.2, n.radius * proj.persp * cam.zoom);
        }

        // Hit-testing pointer against visible crystal orbs (foreground priority)
        let hitNode: BubbleNode | null = null;
        if (!st.hasExpandedChart) {
          const hitOrder = [...nodes].sort((a, b) => b.zDepth - a.zDepth || b.sr - a.sr);
          for (const n of hitOrder) {
            if (st.selectedSector !== 'ALL' && n.sector.id !== st.selectedSector) continue;
            if (st.surgeOnly && !n.isSurging && !st.positionMap.has(n.symbol)) continue;
            const dx = ptr.mouseX - n.sx;
            const dy = ptr.mouseY - n.sy;
            const hitR = Math.max(10, n.sr + 6);
            if (dx * dx + dy * dy <= hitR * hitR) {
              hitNode = n;
              break;
            }
          }
        }
        const hoveredSectorId: CryptoSectorId | null = hitNode
          ? hitNode.sector.id
          : st.selectedSector !== 'ALL'
            ? st.selectedSector
            : null;

        const globalAlpha = st.hasExpandedChart ? 0.25 : 1;
        ctx.save();
        ctx.globalAlpha = globalAlpha;

        // 2. 3D Tilted Astrolabe Orbital Rings (rotate smoothly in 360° with the galaxy!)
        const rings = [0.66, 0.86, 1.06, 1.26, 1.46];
        for (let r = 0; r < rings.length; r++) {
          ctx.save();
          ctx.beginPath();
          const steps = 64;
          const ringRad = galaxyRadius * rings[r];
          for (let s = 0; s <= steps; s++) {
            const a = (s / steps) * Math.PI * 2;
            const p = project3D(Math.cos(a) * ringRad, Math.sin(a) * ringRad * 0.82, 0);
            const sx = p.px * cam.zoom + cx + cam.panX + cam.parallaxX * 0.3;
            const sy = p.py * cam.zoom + cy + cam.panY + cam.parallaxY * 0.3;
            if (s === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.closePath();
          ctx.setLineDash(r % 2 === 0 ? [2, 12] : [1, 16]);
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.065)';
          ctx.lineWidth = 0.75;
          ctx.stroke();
          ctx.restore();
        }

        // 3. Astronomical Geometric Sector Constellations (3D MST Star-Maps)
        const grouped = new Map<CryptoSectorId, BubbleNode[]>();
        for (const n of nodes) {
          const arr = grouped.get(n.sector.id) ?? [];
          arr.push(n);
          grouped.set(n.sector.id, arr);
        }

        for (const [secId, secNodes] of grouped.entries()) {
          if (secNodes.length === 0) continue;
          const sec = CRYPTO_SECTORS[secId];
          const isHighlighted = hoveredSectorId === secId && !st.surgeOnly;
          const isDimmed = st.surgeOnly || (hoveredSectorId !== null && hoveredSectorId !== secId);
          const secOpacity = isHighlighted ? 1 : isDimmed ? 0.1 : 0.5;

          if (secNodes.length >= 2) {
            const connected = new Set<number>([0]);
            const edges: Array<[BubbleNode, BubbleNode]> = [];

            while (connected.size < secNodes.length) {
              let bestDist = Infinity;
              let bestU = 0;
              let bestV = 0;
              for (const u of connected) {
                const nu = secNodes[u];
                for (let v = 0; v < secNodes.length; v++) {
                  if (connected.has(v)) continue;
                  const nv = secNodes[v];
                  const d2 = (nu.sx - nv.sx) ** 2 + (nu.sy - nv.sy) ** 2;
                  if (d2 < bestDist) {
                    bestDist = d2;
                    bestU = u;
                    bestV = v;
                  }
                }
              }
              connected.add(bestV);
              edges.push([secNodes[bestU], secNodes[bestV]]);
            }

            // Sheer Sector Nebula Polygon
            const anchors = secNodes.slice(0, Math.min(6, secNodes.length));
            if (anchors.length >= 3) {
              const sortedAnchors = [...anchors].sort(
                (a, b) =>
                  Math.atan2(a.sy - (cy + cam.panY), a.sx - (cx + cam.panX)) -
                  Math.atan2(b.sy - (cy + cam.panY), b.sx - (cx + cam.panX))
              );
              ctx.beginPath();
              ctx.moveTo(sortedAnchors[0].sx, sortedAnchors[0].sy);
              for (let i = 1; i < sortedAnchors.length; i++) {
                ctx.lineTo(sortedAnchors[i].sx, sortedAnchors[i].sy);
              }
              ctx.closePath();
              ctx.fillStyle = `rgba(${sec.rgb}, ${isHighlighted ? 0.055 : 0.014 * secOpacity})`;
              ctx.fill();
            }

            ctx.save();
            ctx.strokeStyle = `rgba(${sec.rgb}, ${isHighlighted ? 0.48 : 0.18 * secOpacity})`;
            ctx.lineWidth = isHighlighted ? 1.1 : 0.65;

            for (let i = 0; i < edges.length; i++) {
              const [a, b] = edges[i];
              ctx.beginPath();
              ctx.moveTo(a.sx, a.sy);
              ctx.lineTo(b.sx, b.sy);
              ctx.stroke();

              if (!reducedMotion && cam.zoom >= 0.35 && (isHighlighted ? i % 2 === 0 : i % 5 === 0)) {
                const progress = (tick * 0.0055 + i * 0.31) % 1;
                const px = a.sx + (b.sx - a.sx) * progress;
                const py = a.sy + (b.sy - a.sy) * progress;
                ctx.beginPath();
                ctx.arc(px, py, isHighlighted ? 1.8 : 1.15, 0, Math.PI * 2);
                ctx.fillStyle = `rgba(${sec.rgb}, ${isHighlighted ? 0.92 : 0.45 * secOpacity})`;
                ctx.fill();
              }
            }
            ctx.restore();
          }

          // Floating Astronomical Sector Coordinate Label (hides cleanly when super zoomed out)
          if (cam.zoom >= 0.42 && !st.surgeOnly) {
            const centX = secNodes.reduce((s, n) => s + n.sx, 0) / secNodes.length;
            const centY = secNodes.reduce((s, n) => s + n.sy, 0) / secNodes.length;
            const angFromCenter = Math.atan2(centY - (cy + cam.panY), centX - (cx + cam.panX));
            const tagX = centX + Math.cos(angFromCenter) * 44 * Math.min(1.25, cam.zoom);
            const tagY = centY + Math.sin(angFromCenter) * 34 * Math.min(1.25, cam.zoom);

            ctx.save();
            ctx.font = `600 ${Math.round(9.5 * Math.min(1.25, Math.max(0.85, cam.zoom)))}px "IBM Plex Sans Arabic", "JetBrains Mono", sans-serif`;
            ctx.textAlign = 'center';
            ctx.fillStyle = `rgba(${sec.rgb}, ${isHighlighted ? 0.92 : 0.38 * secOpacity})`;
            const labelText =
              st.lang === 'ar'
                ? `✦ ${sec.nameAr} (${secNodes.length})`
                : `✦ ${sec.nameEn} (${secNodes.length})`;
            ctx.fillText(labelText, tagX, tagY);
            ctx.restore();
          }
        }

        // 4. LIVING PROFIT-ENGINE QUANTUM ENERGY CONDUITS (Open Trades -> Balance Sculpture)
        if (st.positionMap.size > 0) {
          for (const n of nodes) {
            const pos = st.positionMap.get(n.symbol);
            if (!pos) continue;

            const isProfit = (pos.unrealizedProfitUsd ?? 0) >= 0;
            const beamRgb = isProfit ? '34, 211, 238' : '168, 85, 247';
            const sparkColor = isProfit ? '#34D399' : '#C084FC';

            const midX = (n.sx + balanceCoreX) * 0.5 + (n.sx < balanceCoreX ? -55 : 55);
            const midY = (n.sy + balanceCoreY) * 0.5 - 42;

            ctx.save();
            const beamGrad = ctx.createLinearGradient(n.sx, n.sy, balanceCoreX, balanceCoreY);
            beamGrad.addColorStop(0, `rgba(${beamRgb}, 0.52)`);
            beamGrad.addColorStop(0.5, `rgba(${beamRgb}, 0.22)`);
            beamGrad.addColorStop(1, `rgba(${beamRgb}, 0.04)`);

            ctx.beginPath();
            ctx.moveTo(n.sx, n.sy);
            ctx.quadraticCurveTo(midX, midY, balanceCoreX, balanceCoreY);
            ctx.strokeStyle = beamGrad;
            ctx.lineWidth = 1.35;
            ctx.setLineDash([4, 6]);
            ctx.stroke();
            ctx.setLineDash([]);

            if (!reducedMotion) {
              for (let p = 0; p < 3; p++) {
                const u = (tick * 0.0085 + p / 3 + n.phase * 0.1) % 1;
                const inv = 1 - u;
                const qx = inv * inv * n.sx + 2 * inv * u * midX + u * u * balanceCoreX;
                const qy = inv * inv * n.sy + 2 * inv * u * midY + u * u * balanceCoreY;

                const glow = ctx.createRadialGradient(qx, qy, 0.5, qx, qy, 7);
                glow.addColorStop(0, sparkColor);
                glow.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.fillStyle = glow;
                ctx.beginPath();
                ctx.arc(qx, qy, 7, 0, Math.PI * 2);
                ctx.fill();

                ctx.beginPath();
                ctx.arc(qx, qy, 2.2, 0, Math.PI * 2);
                ctx.fillStyle = '#FFFFFF';
                ctx.fill();
              }
            }
            ctx.restore();
          }
        }

        // 5. Render Every Crystal-Clear Galactic Coin Orb (Depth-sorted: far -> near)
        const drawOrder = [...nodes].sort((a, b) => {
          if (hitNode?.symbol === a.symbol) return 1;
          if (hitNode?.symbol === b.symbol) return -1;
          return a.zDepth - b.zDepth || a.sr - b.sr;
        });

        for (const n of drawOrder) {
          if (
            n.sx < -n.sr * 3.5 ||
            n.sx > width + n.sr * 3.5 ||
            n.sy < -n.sr * 3.5 ||
            n.sy > height + n.sr * 3.5
          ) {
            continue;
          }

          const isHovered = hitNode?.symbol === n.symbol;
          const activePos = st.positionMap.get(n.symbol);
          const isOpenTrade = Boolean(activePos);
          const isOpenChart = st.openChartSet.has(n.symbol);
          const isJumpTarget = cam.highlightSymbol === n.symbol && now < cam.highlightUntil;
          const isDimmed =
            (st.surgeOnly && !n.isSurging && !isOpenTrade && !isJumpTarget) ||
            (!st.surgeOnly &&
              hoveredSectorId !== null &&
              hoveredSectorId !== n.sector.id &&
              !isOpenTrade &&
              !isJumpTarget);

          const isUp = n.change24h >= 0;
          const arcColor = isUp ? '#2DD4BF' : '#FB7185';
          const arcRgb = isUp ? '45, 212, 191' : '251, 113, 133';
          const depthAlpha = 0.68 + (n.zDepth + 1) * 0.16;
          const alpha = isDimmed
            ? 0.14
            : isHovered || isOpenTrade || isJumpTarget || n.isSurging
              ? 1
              : depthAlpha;
          const r = n.sr * (isHovered ? 1.15 : 1);

          ctx.save();
          ctx.globalAlpha = globalAlpha * alpha;

          // Ultra-distant zoomed-out star mode (when user zooms far out < 35% so 100 coins become twinkling miniature galaxies!)
          if (r < 6.5) {
            const starGlow = ctx.createRadialGradient(n.sx, n.sy, 0.4, n.sx, n.sy, r * 2.8);
            starGlow.addColorStop(0, '#FFFFFF');
            starGlow.addColorStop(0.4, `rgba(${n.sector.rgb}, 0.78)`);
            starGlow.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = starGlow;
            ctx.beginPath();
            ctx.arc(n.sx, n.sy, r * 2.8, 0, Math.PI * 2);
            ctx.fill();

            if (isOpenTrade || n.isSurging) {
              ctx.beginPath();
              ctx.arc(n.sx, n.sy, r + 4, 0, Math.PI * 2);
              ctx.strokeStyle = isOpenTrade ? '#22D3EE' : arcColor;
              ctx.lineWidth = 1;
              ctx.stroke();
            }
            ctx.restore();
            continue;
          }

          // 5a. LIQUIDITY PULSE RADAR SONAR RINGS (Expanding Breakout Pulse!)
          if ((n.isSurging || isJumpTarget) && !isDimmed && !reducedMotion) {
            const sonarRgb = isJumpTarget
              ? '56, 189, 248'
              : isUp
                ? '45, 212, 191'
                : '251, 113, 133';
            for (let ring = 0; ring < 2; ring++) {
              const cycle = ((tick * 0.016 + ring * 0.5 + n.phase * 0.2) % 1);
              const sonarR = r + 4 + cycle * Math.min(54, r * 1.9);
              const sonarAlpha = (1 - cycle) * (isJumpTarget ? 0.72 : 0.45);
              ctx.beginPath();
              ctx.arc(n.sx, n.sy, sonarR, 0, Math.PI * 2);
              ctx.strokeStyle = `rgba(${sonarRgb}, ${sonarAlpha})`;
              ctx.lineWidth = isJumpTarget ? 1.8 : 1.2;
              ctx.stroke();
            }
          }

          // 5b. Delicate 3D Orbital Starlight Comet-Wake Trail
          if (!reducedMotion && (n.rank <= 42 || isOpenTrade || n.isSurging) && !isDimmed) {
            const prevAng = n.trailAngle - 0.16;
            const rad = galaxyRadius * n.orbitFactor;
            const prevProj = project3D(
              Math.cos(prevAng) * rad,
              Math.sin(prevAng) * rad * 0.82,
              n.baseZ * galaxyRadius * 0.55
            );
            const pFactor = 0.35 + (n.zDepth + 1) * 0.45;
            const tx = prevProj.px * cam.zoom + cx + cam.panX + cam.parallaxX * pFactor;
            const ty = prevProj.py * cam.zoom + cy + cam.panY + cam.parallaxY * pFactor;
            const wakeGrad = ctx.createLinearGradient(n.sx, n.sy, tx, ty);
            wakeGrad.addColorStop(0, `rgba(${n.sector.rgb}, ${isOpenTrade || n.isSurging ? 0.36 : 0.16})`);
            wakeGrad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.beginPath();
            ctx.moveTo(n.sx, n.sy);
            ctx.lineTo(tx, ty);
            ctx.strokeStyle = wakeGrad;
            ctx.lineWidth = Math.max(1, r * 0.11);
            ctx.lineCap = 'round';
            ctx.stroke();
          }

          // 5c. Subtle Ambient Nebula Halo outside crystal orb
          const haloR = r * (isHovered || isJumpTarget ? 2.2 : isOpenTrade ? 2.0 : 1.55);
          const halo = ctx.createRadialGradient(n.sx, n.sy, r * 0.75, n.sx, n.sy, haloR);
          halo.addColorStop(
            0,
            `rgba(${n.sector.rgb}, ${isHovered || isJumpTarget ? 0.3 : isOpenTrade ? 0.24 : 0.11})`
          );
          halo.addColorStop(0.6, `rgba(${arcRgb}, ${isHovered ? 0.12 : 0.04})`);
          halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(n.sx, n.sy, haloR, 0, Math.PI * 2);
          ctx.fill();

          // 5d. Active Trade Counter-Rotating Spacecraft Targeting Rings
          if (isOpenTrade) {
            const rot = reducedMotion ? 0 : tick * 0.018;
            ctx.save();
            ctx.translate(n.sx, n.sy);
            ctx.rotate(rot);
            ctx.setLineDash([7, 5]);
            ctx.strokeStyle = 'rgba(34, 211, 238, 0.92)';
            ctx.lineWidth = 1.45;
            ctx.beginPath();
            ctx.arc(0, 0, r + 7.5, 0, Math.PI * 2);
            ctx.stroke();

            ctx.rotate(-rot * 2.1);
            ctx.setLineDash([2, 8]);
            ctx.strokeStyle = 'rgba(52, 211, 153, 0.65)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(0, 0, r + 11.5, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          } else if (isOpenChart) {
            ctx.save();
            ctx.setLineDash([3, 4]);
            ctx.strokeStyle = `rgba(${n.sector.rgb}, 0.85)`;
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.arc(n.sx, n.sy, r + 6, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          // 5e. Razor-Thin Futuristic Plasma Telemetry Arc Gauge (Outside Crystal Lens)
          const gaugeR = r + Math.max(2.2, Math.min(5, r * 0.12));
          ctx.beginPath();
          ctx.arc(n.sx, n.sy, gaugeR, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
          ctx.lineWidth = 1;
          ctx.stroke();

          const magFrac = Math.min(1, Math.max(0.14, Math.abs(n.change24h) / 9));
          const sweep = magFrac * Math.PI * 1.35;
          const startAng = -Math.PI * 0.5;
          const endAng = isUp ? startAng + sweep : startAng - sweep;

          ctx.save();
          ctx.beginPath();
          ctx.arc(n.sx, n.sy, gaugeR, startAng, endAng, !isUp);
          ctx.strokeStyle = arcColor;
          ctx.lineWidth = isHovered ? 2.2 : 1.55;
          ctx.lineCap = 'round';
          ctx.shadowColor = arcColor;
          ctx.shadowBlur = isHovered ? 10 : 5;
          ctx.stroke();

          const tipX = n.sx + Math.cos(endAng) * gaugeR;
          const tipY = n.sy + Math.sin(endAng) * gaugeR;
          ctx.beginPath();
          ctx.arc(tipX, tipY, isHovered ? 2.2 : 1.4, 0, Math.PI * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.restore();

          // 5f. Pure Deep-Obsidian Crystal Glass Lens Core (Zero Green/Red Mud!)
          const lensGrad = ctx.createRadialGradient(
            n.sx - r * 0.25,
            n.sy - r * 0.25,
            r * 0.05,
            n.sx,
            n.sy,
            r
          );
          lensGrad.addColorStop(0, 'rgba(30, 41, 68, 0.86)');
          lensGrad.addColorStop(0.65, 'rgba(7, 11, 24, 0.92)');
          lensGrad.addColorStop(1, 'rgba(3, 6, 16, 0.96)');

          ctx.beginPath();
          ctx.arc(n.sx, n.sy, r, 0, Math.PI * 2);
          ctx.fillStyle = lensGrad;
          ctx.fill();

          ctx.strokeStyle =
            isHovered || isJumpTarget
              ? 'rgba(255, 255, 255, 0.94)'
              : 'rgba(226, 232, 240, 0.24)';
          ctx.lineWidth = isHovered || isJumpTarget ? 1.6 : 0.9;
          ctx.stroke();

          // 5g. CRYSTAL-CLEAR HD OFFICIAL COIN LOGO (Unobstructed Centerpiece!)
          const logoImg = getCachedLogoImage(n.logoUrl);
          if (logoImg) {
            const logoR = r * 0.72;
            const studioLight = ctx.createRadialGradient(
              n.sx,
              n.sy,
              logoR * 0.1,
              n.sx,
              n.sy,
              logoR * 1.15
            );
            studioLight.addColorStop(0, 'rgba(248, 250, 252, 0.22)');
            studioLight.addColorStop(0.75, 'rgba(226, 232, 240, 0.08)');
            studioLight.addColorStop(1, 'rgba(255, 255, 255, 0)');
            ctx.fillStyle = studioLight;
            ctx.beginPath();
            ctx.arc(n.sx, n.sy, logoR * 1.12, 0, Math.PI * 2);
            ctx.fill();

            ctx.save();
            ctx.beginPath();
            ctx.arc(n.sx, n.sy, logoR, 0, Math.PI * 2);
            ctx.clip();
            ctx.drawImage(logoImg, n.sx - logoR, n.sy - logoR, logoR * 2, logoR * 2);
            ctx.restore();
          } else {
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = `700 ${Math.max(7, r * 0.48).toFixed(1)}px "JetBrains Mono", monospace`;
            ctx.fillStyle = '#F8FAFC';
            ctx.fillText(n.base.slice(0, 4), n.sx, n.sy);
          }

          // Top-left crystal specular glint crescent
          ctx.beginPath();
          ctx.arc(n.sx, n.sy, r * 0.86, -Math.PI * 0.82, -Math.PI * 0.35);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
          ctx.lineWidth = Math.max(0.8, r * 0.055);
          ctx.lineCap = 'round';
          ctx.stroke();

          // 5h. Floating Holographic Space Telemetry Caption Below Crystal Orb (Scales gracefully with deep zoom!)
          if (r >= 10.5) {
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            const labelY = n.sy + gaugeR + 3.5;

            if (r >= 18 || isHovered || isOpenTrade || isJumpTarget || n.isSurging) {
              const symSize = Math.max(8.5, Math.min(13.5, r * 0.36));
              ctx.font = `700 ${symSize.toFixed(1)}px "JetBrains Mono", monospace`;
              ctx.fillStyle = '#F8FAFC';
              const line1 =
                r >= 21 || isHovered || isJumpTarget
                  ? `${n.base} $${formatPrice(n.price)}`
                  : n.base;
              ctx.fillText(line1, n.sx, labelY);

              const pctSize = Math.max(7.8, Math.min(11.5, r * 0.29));
              ctx.font = `600 ${pctSize.toFixed(1)}px "JetBrains Mono", monospace`;
              if (activePos && typeof activePos.unrealizedProfitUsd === 'number') {
                const pUp = activePos.unrealizedProfitUsd >= 0;
                ctx.fillStyle = pUp ? '#34D399' : '#FDA4AF';
                ctx.fillText(
                  `${activePos.side} ${pUp ? '+' : '-'}$${Math.abs(activePos.unrealizedProfitUsd).toFixed(2)}`,
                  n.sx,
                  labelY + symSize + 1.5
                );
              } else {
                ctx.fillStyle = isUp ? '#5EEAD4' : '#FDA4AF';
                const surgeTag = n.isSurging ? ' ⚡' : '';
                ctx.fillText(
                  `${isUp ? '+' : ''}${n.change24h.toFixed(1)}%${surgeTag}`,
                  n.sx,
                  labelY + symSize + 1.5
                );
              }

              // Deep Zoom Extra Telemetry (shows Rank + 24h Liquidity when zoomed way in!)
              if (r >= 44) {
                ctx.font = '500 10px "JetBrains Mono", monospace';
                ctx.fillStyle = `rgba(${n.sector.rgb}, 0.92)`;
                ctx.fillText(
                  `#${n.rank} · Vol ${formatCompactUsd(n.volume24h)}`,
                  n.sx,
                  labelY + symSize + pctSize + 4
                );
              }
            } else {
              ctx.font = '600 8px "JetBrains Mono", monospace';
              ctx.fillStyle = 'rgba(226, 232, 240, 0.82)';
              ctx.fillText(n.base, n.sx, labelY);
            }
          }

          ctx.restore();
        }

        // 6. HYPERSPACE WARP-STREAK BURST ON HYPER-JUMP!
        if (cam.warpFlash > 0.02) {
          ctx.save();
          const f = cam.warpFlash;
          for (const wa of warpAngles) {
            const innerR = (1 - f) * 140 + 42;
            const outerR = innerR + 90 + f * 240;
            const x1 = cx + Math.cos(wa) * innerR;
            const y1 = cy + Math.sin(wa) * innerR;
            const x2 = cx + Math.cos(wa) * outerR;
            const y2 = cy + Math.sin(wa) * outerR;
            const sg = ctx.createLinearGradient(x1, y1, x2, y2);
            sg.addColorStop(0, 'rgba(56, 189, 248, 0)');
            sg.addColorStop(0.5, `rgba(125, 211, 252, ${f * 0.55})`);
            sg.addColorStop(1, `rgba(255, 255, 255, ${f * 0.85})`);
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.strokeStyle = sg;
            ctx.lineWidth = 1.4;
            ctx.stroke();
          }
          ctx.restore();
        }

        ctx.restore();

        // Sync hovered tooltip only when hovered coin changes
        const nextHoverSym = hitNode?.symbol ?? null;
        if (nextHoverSym !== ptr.hoveredSymbol) {
          ptr.hoveredSymbol = nextHoverSym;
          if (hitNode) {
            cosmosAudio.playPlanetHover({
              rank: hitNode.rank,
              change24h: hitNode.change24h,
              isSurging: hitNode.isSurging,
              screenXRatio: Math.max(0, Math.min(1, hitNode.sx / Math.max(1, width))),
            });
            const foundTk = st.tickers.find((tk) => tk.symbol === hitNode!.symbol);
            if (foundTk) {
              setHoveredBubble({
                ticker: foundTk,
                sector: hitNode.sector,
                x: hitNode.sx,
                y: hitNode.sy,
                isSurging: hitNode.isSurging,
                position: st.positionMap.get(hitNode.symbol),
              });
            }
          } else {
            setHoveredBubble(null);
          }
        }
      }

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(render);
      }
    };

    render();
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncSize);
    };
  }, []);

  // Mouse Wheel Smooth Cursor-Anchored Deep-Space Zoom (12% to 600%!)
  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (hasExpandedChart) return;
    e.preventDefault();
    const cam = camRef.current;
    cam.followSymbol = null;
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const cx = rect.width * 0.5;
    const cy = rect.height * 0.49;

    const zoomFactor = e.deltaY < 0 ? 1.15 : 0.87;
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, cam.targetZoom * zoomFactor));
    const ratio = nextZoom / cam.targetZoom;

    cam.targetPanX = (mx - cx) - ((mx - cx) - cam.targetPanX) * ratio;
    cam.targetPanY = (my - cy) - ((my - cy) - cam.targetPanY) * ratio;
    cam.targetZoom = nextZoom;
    setZoomPercent(Math.round(nextZoom * 100));
    cosmosAudio.playZoomMotion(nextZoom, e.deltaY < 0);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (hasExpandedChart) return;
    const ptr = pointerRef.current;
    const cam = camRef.current;
    cam.followSymbol = null;
    cam.velPanX = 0;
    cam.velPanY = 0;

    // Right-click OR Shift+Drag OR Orbit360 mode spins the 3D galaxy 360°; otherwise unrestricted Free Pan!
    const isOrbit = e.button === 2 || e.shiftKey || dragMode === 'ORBIT360';
    ptr.isDown = true;
    ptr.activeAction = isOrbit ? 'ORBIT360' : 'PAN';
    ptr.startX = e.clientX;
    ptr.startY = e.clientY;
    ptr.lastX = e.clientX;
    ptr.lastY = e.clientY;
    ptr.dragDist = 0;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ptr = pointerRef.current;
    ptr.mouseX = e.clientX - rect.left;
    ptr.mouseY = e.clientY - rect.top;

    // Gentle 3D galactic observatory parallax tilt following pointer
    const nx = (ptr.mouseX / Math.max(1, rect.width) - 0.5) * 2;
    const ny = (ptr.mouseY / Math.max(1, rect.height) - 0.5) * 2;
    camRef.current.targetParallaxX = -nx * 14;
    camRef.current.targetParallaxY = -ny * 10;

    if (ptr.isDown) {
      const dx = e.clientX - ptr.lastX;
      const dy = e.clientY - ptr.lastY;
      ptr.lastX = e.clientX;
      ptr.lastY = e.clientY;
      const stepSpeed = Math.hypot(dx, dy);
      ptr.dragDist += stepSpeed;

      const cam = camRef.current;
      if (ptr.activeAction === 'ORBIT360') {
        // Full 360° unconstrained Yaw spin + smooth 3D Pitch inclination tilt!
        cam.targetYaw += dx * 0.0065;
        cam.targetPitch = Math.max(-1.22, Math.min(1.22, cam.targetPitch + dy * 0.0055));
        if (stepSpeed > 2) {
          cosmosAudio.playOrbitSpin(stepSpeed, cam.targetPitch, dx);
        }
      } else {
        // Unrestricted Free Pan — drag coins smoothly anywhere, even right out of frame!
        cam.targetPanX += dx;
        cam.targetPanY += dy;
        cam.velPanX = dx * 0.55;
        cam.velPanY = dy * 0.55;
        if (stepSpeed > 6) {
          cosmosAudio.playPanGlide(stepSpeed, dx);
        }
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ptr = pointerRef.current;
    const wasClick = ptr.isDown && ptr.dragDist < 7;
    ptr.isDown = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore release if not captured
    }

    if (wasClick && !hasExpandedChart) {
      const rect = e.currentTarget.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const hitOrder = [...nodesRef.current].sort((a, b) => b.zDepth - a.zDepth || b.sr - a.sr);
      for (const n of hitOrder) {
        if (selectedSector !== 'ALL' && n.sector.id !== selectedSector) continue;
        if (surgeOnly && !n.isSurging && !positionMap.has(n.symbol)) continue;
        const dx = mx - n.sx;
        const dy = my - n.sy;
        const hitR = Math.max(10, n.sr + 7);
        if (dx * dx + dy * dy <= hitR * hitR) {
          const found = visibleTickers.find((tk) => tk.symbol === n.symbol);
          if (found) {
            cosmosAudio.playSelectPing();
            onSelectBubble(found);
          }
          break;
        }
      }
    }
  };

  const handlePointerLeave = () => {
    pointerRef.current.mouseX = -9999;
    pointerRef.current.mouseY = -9999;
    pointerRef.current.hoveredSymbol = null;
    camRef.current.targetParallaxX = 0;
    camRef.current.targetParallaxY = 0;
    setHoveredBubble(null);
  };

  const activeSectors = useMemo(() => {
    const present = new Set<CryptoSectorId>();
    for (const tk of visibleTickers) {
      present.add(getCoinSector(tk.symbol, tk.sector).id);
    }
    return (Object.keys(CRYPTO_SECTORS) as CryptoSectorId[]).filter((id) => present.has(id));
  }, [visibleTickers]);

  // Quick Hyper-Jump Search Results across all Top 100 coins
  const jumpMatches = useMemo(() => {
    const q = jumpQuery.trim().toLowerCase();
    if (!q) return [];
    return tickers
      .filter(
        (tk) =>
          tk.baseAsset.toLowerCase().includes(q) ||
          tk.symbol.toLowerCase().includes(q) ||
          (tk.name && tk.name.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [tickers, jumpQuery]);

  return (
    <>
      {/* Full-Viewport Interactive 360° Free-Roaming Galactic Observatory */}
      <canvas
        ref={canvasRef}
        onContextMenu={(e) => e.preventDefault()}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        className={`absolute inset-0 z-[5] w-full h-full touch-none ${
          hoveredBubble
            ? 'cursor-pointer'
            : hasExpandedChart
              ? 'pointer-events-none'
              : 'cursor-grab active:cursor-grabbing'
        }`}
      />

      {/* Sleek Hover Astronomical Tooltip with HD Coin Logo, Surge Indicator & CMC Rank */}
      {hoveredBubble && !hasExpandedChart && (
        <div
          className="pointer-events-none fixed z-30 rounded-xl bg-[#040816]/86 backdrop-blur-md border border-white/15 px-3.5 py-2.5 text-[11px] font-mono-num shadow-[0_12px_36px_rgba(0,0,0,0.58)] min-w-[225px]"
          style={{
            left: Math.min(window.innerWidth - 250, Math.max(12, hoveredBubble.x + 28)),
            top: Math.min(window.innerHeight - 180, Math.max(66, hoveredBubble.y - 44)),
          }}
        >
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              {hoveredBubble.ticker.logoUrl && (
                <img
                  src={hoveredBubble.ticker.logoUrl}
                  alt={hoveredBubble.ticker.baseAsset}
                  className="w-6 h-6 rounded-full shrink-0 bg-white/10 ring-1 ring-white/20"
                />
              )}
              <div className="min-w-0">
                <div className="font-bold text-white truncate">
                  {hoveredBubble.ticker.baseAsset}
                  {hoveredBubble.ticker.rank ? (
                    <span className="text-[10px] text-slate-400 ms-1.5">
                      #{hoveredBubble.ticker.rank}
                    </span>
                  ) : null}
                </div>
                {hoveredBubble.ticker.name && (
                  <div className="text-[9.5px] text-slate-400 truncate">
                    {hoveredBubble.ticker.name}
                  </div>
                )}
              </div>
            </div>
            <span
              className="text-[10px] font-medium shrink-0"
              style={{ color: hoveredBubble.sector.color }}
            >
              ✦ {lang === 'ar' ? hoveredBubble.sector.nameAr : hoveredBubble.sector.nameEn}
            </span>
          </div>

          <div dir="ltr" className="mt-1.5 flex items-center justify-between gap-3">
            <span className="text-slate-100 font-bold text-xs">
              ${formatPrice(hoveredBubble.ticker.price)}
            </span>
            <span
              className={
                hoveredBubble.ticker.change24h >= 0
                  ? 'text-teal-300 font-semibold'
                  : 'text-rose-300 font-semibold'
              }
            >
              {hoveredBubble.ticker.change24h >= 0 ? '+' : ''}
              {hoveredBubble.ticker.change24h.toFixed(2)}%
            </span>
          </div>

          <div className="mt-1 space-y-0.5 text-[10px] text-slate-400">
            {hoveredBubble.ticker.marketCap && hoveredBubble.ticker.marketCap > 0 ? (
              <div className="flex items-center justify-between gap-3">
                <span>{lang === 'ar' ? 'القيمة السوقية' : 'Market Cap'}</span>
                <span dir="ltr" className="text-slate-200">
                  {formatCompactUsd(hoveredBubble.ticker.marketCap)}
                </span>
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-3">
              <span>{lang === 'ar' ? 'سيولة 24س' : '24h Vol'}</span>
              <span dir="ltr" className="text-slate-200">
                {formatCompactUsd(hoveredBubble.ticker.volume24h)}
              </span>
            </div>
          </div>

          {hoveredBubble.isSurging && (
            <div className="mt-1 pt-1 border-t border-white/10 text-[10px] text-amber-300 font-semibold">
              ⚡ {lang === 'ar' ? 'نبض سيولة وزخم قوي الآن' : 'Live Liquidity Surge Detected'}
            </div>
          )}

          {hoveredBubble.position && (
            <div className="mt-1 pt-1 border-t border-white/10 text-[10px] text-cyan-300">
              {lang === 'ar' ? 'محرك الربح يعمل على هذه الصفقة' : 'Live Profit Engine Active'} ·{' '}
              {hoveredBubble.position.side} {hoveredBubble.position.leverage}x
            </div>
          )}
          <div className="mt-1 text-[10px] text-cyan-200/85">
            {hoveredBubble.ticker.binanceListed === false
              ? lang === 'ar'
                ? 'سعر مباشر من CoinMarketCap'
                : 'Live CoinMarketCap feed'
              : lang === 'ar'
                ? 'اضغط لعرض الشارت المستقل بالتنبؤ'
                : 'Click to open forecast chart'}
          </div>
        </div>
      )}

      {/* Compact Collapsible Cosmic Filter & Radar Dock (Keeps Galaxy 100% Unobstructed on Mobile & Desktop!) */}
      {!hasExpandedChart && (
        <div className="pointer-events-auto fixed start-3 sm:start-4 top-16 z-20 flex flex-col gap-1.5 max-w-[285px]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFiltersOpen((v) => !v)}
              className={`min-h-[38px] px-3 rounded-xl border backdrop-blur-md text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                filtersOpen || selectedSector !== 'ALL' || surgeOnly
                  ? 'border-cyan-400/50 bg-cyan-500/18 text-cyan-100'
                  : 'border-white/14 bg-[#040816]/60 text-slate-200 hover:text-white'
              }`}
            >
              {filtersOpen ? (
                <X className="w-3.5 h-3.5 text-cyan-300" />
              ) : (
                <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-300" />
              )}
              <span>
                {surgeOnly
                  ? lang === 'ar'
                    ? 'نبض السيولة'
                    : 'Surge Radar'
                  : selectedSector !== 'ALL'
                    ? lang === 'ar'
                      ? CRYPTO_SECTORS[selectedSector].nameAr
                      : CRYPTO_SECTORS[selectedSector].nameEn
                    : lang === 'ar'
                      ? 'فلاتر والبحث'
                      : 'Filters'}
              </span>
            </button>

            {/* Ultra-compact quick Zoom & Reset micro strip */}
            <div className="flex items-center gap-0.5 rounded-xl bg-[#040816]/55 backdrop-blur-md border border-white/12 px-1 py-0.5 text-[10px] font-mono-num">
              <button
                type="button"
                onClick={() => applyZoomFactor(1.38)}
                className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-200 hover:text-cyan-200 hover:bg-white/10 transition-colors cursor-pointer"
                title={lang === 'ar' ? 'زوم إن عميق حتى 600%' : 'Deep Zoom In (up to 600%)'}
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <span dir="ltr" className="hidden sm:inline px-1 text-[10px] text-cyan-200 min-w-[34px] text-center">
                {zoomPercent}%
              </span>
              <button
                type="button"
                onClick={() => applyZoomFactor(0.72)}
                className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-200 hover:text-cyan-200 hover:bg-white/10 transition-colors cursor-pointer"
                title={lang === 'ar' ? 'زوم أوت بعيد جداً حتى 12%' : 'Far Zoom Out (down to 12%)'}
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={resetCamera}
                className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                title={lang === 'ar' ? 'إعادة ضبط الكاميرا للمركز' : 'Reset 360° Camera'}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {filtersOpen && (
            <div className="rounded-2xl bg-[#040816]/88 backdrop-blur-xl border border-cyan-400/25 p-2.5 shadow-2xl flex flex-col gap-2">
              {/* Hyper-Jump Cosmic Search Bar */}
              <div className="relative">
                <div className="flex items-center gap-1.5 rounded-xl bg-white/[0.04] border border-white/14 focus-within:border-cyan-400/55 px-2.5 py-1.5 text-[11px]">
                  <Search className="w-3.5 h-3.5 text-cyan-300/85 shrink-0" />
                  <input
                    type="text"
                    value={jumpQuery}
                    onFocus={() => setJumpFocused(true)}
                    onBlur={() => window.setTimeout(() => setJumpFocused(false), 180)}
                    onChange={(e) => setJumpQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && jumpMatches[0]) {
                        triggerHyperJump(jumpMatches[0].symbol, true);
                        setJumpQuery('');
                        setJumpFocused(false);
                        setFiltersOpen(false);
                      }
                    }}
                    placeholder={
                      lang === 'ar'
                        ? 'بحث سريع عن عملة (BTC, SOL...)'
                        : 'Jump to coin (BTC, SOL...)'
                    }
                    className="w-full bg-transparent text-white placeholder:text-slate-400 focus:outline-none text-xs"
                  />
                </div>

                {jumpFocused && jumpMatches.length > 0 && (
                  <div className="absolute top-full mt-1 inset-x-0 rounded-xl bg-[#040816]/96 backdrop-blur-lg border border-cyan-400/30 shadow-2xl overflow-hidden divide-y divide-white/[0.06] z-40">
                    {jumpMatches.map((tk) => (
                      <button
                        key={tk.symbol}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          triggerHyperJump(tk.symbol, true);
                          setJumpQuery('');
                          setJumpFocused(false);
                          setFiltersOpen(false);
                        }}
                        className="w-full px-2.5 py-2 flex items-center justify-between gap-2 text-xs hover:bg-cyan-400/15 transition-colors cursor-pointer font-mono-num"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {tk.logoUrl && (
                            <img
                              src={tk.logoUrl}
                              alt={tk.baseAsset}
                              className="w-4 h-4 rounded-full shrink-0"
                            />
                          )}
                          <span className="font-bold text-white">{tk.baseAsset}</span>
                          <span className="text-[10px] text-slate-400 truncate">{tk.name}</span>
                        </div>
                        <span
                          dir="ltr"
                          className={tk.change24h >= 0 ? 'text-teal-300' : 'text-rose-300'}
                        >
                          ${formatPrice(tk.price)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Pan / 360° + Top Count + Surge Radar */}
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center rounded-lg bg-white/[0.04] border border-white/10 p-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => {
                      setDragMode('PAN');
                      cosmosAudio.playSectorShift(1);
                    }}
                    className={`flex items-center gap-1 px-2 py-1 rounded-md transition-colors cursor-pointer ${
                      dragMode === 'PAN'
                        ? 'bg-cyan-400/22 text-cyan-100 font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Move className="w-3 h-3" />
                    <span>{lang === 'ar' ? 'سحب' : 'Pan'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDragMode('ORBIT360');
                      cosmosAudio.playSectorShift(4);
                    }}
                    className={`flex items-center gap-1 px-2 py-1 rounded-md transition-colors cursor-pointer ${
                      dragMode === 'ORBIT360'
                        ? 'bg-indigo-400/28 text-indigo-100 font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Rotate3d className="w-3 h-3" />
                    <span>360°</span>
                  </button>
                </div>

                <div className="flex items-center rounded-lg bg-white/[0.04] border border-white/10 p-0.5 text-[10px] font-mono-num">
                  {([25, 50, 100] as const).map((lim, limIdx) => (
                    <button
                      key={lim}
                      type="button"
                      onClick={() => {
                        setCoinLimit(lim);
                        cosmosAudio.playSectorShift(limIdx + 2);
                      }}
                      className={`px-1.5 py-1 rounded-md transition-colors cursor-pointer ${
                        coinLimit === lim
                          ? 'bg-cyan-400/22 text-cyan-100 font-semibold'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {lim}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const next = !surgeOnly;
                    setSurgeOnly(next);
                    setSelectedSector('ALL');
                    cosmosAudio.playRadarSweep(next);
                  }}
                  className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold border transition-colors cursor-pointer ${
                    surgeOnly
                      ? 'border-amber-400/60 bg-amber-400/18 text-amber-200'
                      : 'border-white/10 bg-white/[0.04] text-slate-300 hover:text-amber-200'
                  }`}
                >
                  <Radar className="w-3 h-3 text-amber-300" />
                  <span>{lang === 'ar' ? 'السيولة' : 'Surge'}</span>
                </button>
              </div>

              {surgeOnly && surgingSymbols.leaders.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 rounded-xl bg-amber-500/8 border border-amber-400/20 p-1.5">
                  {surgingSymbols.leaders.map((tk) => (
                    <button
                      key={tk.symbol}
                      type="button"
                      onClick={() => {
                        triggerHyperJump(tk.symbol, true);
                        setFiltersOpen(false);
                      }}
                      className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-amber-400/20 text-[10px] font-mono-num text-white transition-colors cursor-pointer"
                    >
                      <span>{tk.baseAsset}</span>
                      <span dir="ltr" className={tk.change24h >= 0 ? 'text-teal-300' : 'text-rose-300'}>
                        {tk.change24h >= 0 ? '+' : ''}
                        {tk.change24h.toFixed(1)}%
                      </span>
                      <Sparkles className="w-2.5 h-2.5 text-amber-300" />
                    </button>
                  ))}
                </div>
              )}

              {/* Clean Sector Filter Buttons */}
              <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSector('ALL');
                    setSurgeOnly(false);
                    cosmosAudio.playSectorShift(0);
                  }}
                  className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] border transition-colors cursor-pointer ${
                    selectedSector === 'ALL' && !surgeOnly
                      ? 'border-cyan-400/50 bg-cyan-500/18 text-cyan-100 font-semibold'
                      : 'border-white/10 bg-white/[0.03] text-slate-300 hover:text-white'
                  }`}
                >
                  <Compass className="w-3 h-3" />
                  <span>{lang === 'ar' ? `الكل (${visibleTickers.length})` : `All (${visibleTickers.length})`}</span>
                </button>
                {activeSectors.map((secId, secIdx) => {
                  const sec = CRYPTO_SECTORS[secId];
                  const active = selectedSector === secId && !surgeOnly;
                  return (
                    <button
                      key={secId}
                      type="button"
                      onClick={() => {
                        setSurgeOnly(false);
                        setSelectedSector(active ? 'ALL' : secId);
                        cosmosAudio.playSectorShift(active ? 0 : secIdx + 1);
                      }}
                      className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] border transition-colors cursor-pointer ${
                        active
                          ? 'bg-white/12 text-white font-semibold'
                          : 'border-white/10 bg-white/[0.03] text-slate-300 hover:text-white'
                      }`}
                      style={
                        active
                          ? { borderColor: sec.color, boxShadow: `0 0 12px -4px ${sec.color}` }
                          : undefined
                      }
                    >
                      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: sec.color }} />
                      <span>{lang === 'ar' ? sec.nameAr : sec.nameEn}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
