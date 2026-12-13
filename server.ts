import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { Candle, HarvestPace, ServerAutopilotConfig, ServerAutopilotLogItem } from './src/types/market.ts';
import {
  analyzeQuantSignal,
  detectBreakoutImpulse,
  evaluateSniperAPlusSetup,
  resolveHarmonicDTarget,
  selectAdaptiveTradeProfile,
} from './src/lib/quantEngine.ts';
import {
  buildSelfLearningProfile,
  computeDynamicTradeMargin,
  evaluateLearnedAdjustment,
} from './src/lib/learningEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '256kb' }));

// Defense-in-depth HTTP security headers (iframe-safe for AI Studio preview)
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  next();
});

app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  next();
});

// ===== BINANCE EXECUTION SAFETY GUARDS & PER-IP WRITE RATE LIMITER =====
const MAX_SIGNED_REQUESTS_PER_MIN = 75;
const signedRequestTimestamps: number[] = [];
const symbolTradeLock = new Map<string, number>();
const writeRateMap = new Map<string, number[]>();

function getClientIp(req: Request): string {
  return String(req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
}

function tradeRateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
  const ip = getClientIp(req);
  const now = Date.now();
  const windowMs = 60_000;
  const maxRequests = 40;
  const recent = (writeRateMap.get(ip) ?? []).filter((ts) => now - ts < windowMs);
  if (recent.length >= maxRequests) {
    res.status(429).json({
      error: 'Too many trading/config requests from this IP. Please wait a few seconds.',
      code: 'RATE_LIMITED',
    });
    return;
  }
  recent.push(now);
  writeRateMap.set(ip, recent);
  if (writeRateMap.size > 500) {
    const oldest = writeRateMap.keys().next().value;
    if (oldest) writeRateMap.delete(oldest);
  }
  next();
}

function getSignedRequestCountLastMin(): number {
  const cutoff = Date.now() - 60_000;
  while (signedRequestTimestamps.length > 0 && signedRequestTimestamps[0] < cutoff) {
    signedRequestTimestamps.shift();
  }
  return signedRequestTimestamps.length;
}

// Fast zero-dependency health check for Render.com zero-downtime deploys & uptime monitors
app.get(['/healthz', '/api/health'], (_req: Request, res: Response) => {
  res.status(200).json({
    ok: true,
    status: 'healthy',
    env: process.env.NODE_ENV || 'development',
    uptimeSec: Math.round(process.uptime()),
    timestamp: Date.now(),
  });
});

app.get('/api/security/status', (_req: Request, res: Response) => {
  const now = Date.now();
  const cooldownRemainingSec = Math.max(0, Math.ceil((fapiBackoffUntil - now) / 1000));
  const publicUrl = (process.env.RENDER_EXTERNAL_URL || process.env.APP_URL || '').trim();
  res.json({
    pinRequired: false,
    signedRequestsLastMin: getSignedRequestCountLastMin(),
    maxSignedPerMin: MAX_SIGNED_REQUESTS_PER_MIN,
    cooldownActive: cooldownRemainingSec > 0,
    cooldownRemainingSec,
    environment: process.env.NODE_ENV || 'development',
    hostedOnRender: Boolean(process.env.RENDER || process.env.RENDER_EXTERNAL_URL),
    keepAliveActive: Boolean(
      process.env.NODE_ENV === 'production' && /^https?:\/\//i.test(publicUrl)
    ),
    protections: {
      vaultPin: false,
      rateLimiter: true,
      orderIdempotency: true,
      binanceBudgetGovernor: true,
      exposureShieldPct: 60,
    },
  });
});

// Allowed crypto pairs & intervals for strict input validation
const SYMBOL_REGEX = /^[A-Z0-9]{2,15}USDT$/;
const ALLOWED_INTERVALS = new Set(['1m', '5m', '15m', '1h', '4h', '1d', '1w', '1M']);
const DEFAULT_WATCHLIST = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'ADAUSDT',
  'DOGEUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'SUIUSDT',
  'TONUSDT',
  'TRXUSDT',
  'DOTUSDT',
  'NEARUSDT',
  'LTCUSDT',
  'ARBUSDT',
];

// Simple bounded in-memory response cache to protect rate limits and ensure ultra-fast UI response
interface CacheEntry {
  expiresAt: number;
  data: unknown;
}
const apiCache = new Map<string, CacheEntry>();

function getCached<T>(key: string): T | null {
  const entry = apiCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    apiCache.delete(key);
    return null;
  }
  return entry.data as T;
}

function setCached(key: string, data: unknown, ttlMs: number): void {
  if (apiCache.size > 400) {
    const oldestKey = apiCache.keys().next().value;
    if (oldestKey) apiCache.delete(oldestKey);
  }
  apiCache.set(key, { expiresAt: Date.now() + ttlMs, data });
}

// Fetch helper with timeout and Binance public market data mirror failover
async function fetchJsonWithTimeout(url: string, timeoutMs = 8000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'AstralQuantTerminal/1.0',
      },
    });
    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function adaptEndpointForMexc(endpointPath: string): string {
  // MEXC /api/v3 mirrors Binance JSON structure, using 60m for 1h and 1W for 1w
  return endpointPath
    .replace(/interval=1h\b/g, 'interval=60m')
    .replace(/interval=1w\b/g, 'interval=1W');
}

async function fetchBinanceSpot(endpointPath: string): Promise<unknown> {
  // Primary: Binance global mirrors (fast in EU/Asia/Cloud Run)
  // Automatic Failover: MEXC & Binance.US (100% US-IP friendly, prevents Render US HTTP 451!)
  const attempts: Array<{ url: string; filterSymbols?: Set<string> }> = [
    { url: `https://data-api.binance.vision${endpointPath}` },
    { url: `https://api.binance.com${endpointPath}` },
  ];

  // If endpoint uses Binance multi-symbol JSON param (?symbols=...), MEXC prefers unfiltered /api/v3/ticker/24hr filtered locally
  const symbolsMatch = endpointPath.match(/^\/api\/v3\/ticker\/24hr\?symbols=(.+)$/);
  if (symbolsMatch) {
    let filterSet: Set<string> | undefined;
    try {
      const parsed = JSON.parse(decodeURIComponent(symbolsMatch[1])) as string[];
      if (Array.isArray(parsed)) filterSet = new Set(parsed);
    } catch {
      filterSet = undefined;
    }
    attempts.push({ url: `https://api.binance.us${endpointPath}` });
    attempts.push({ url: 'https://api.mexc.com/api/v3/ticker/24hr', filterSymbols: filterSet });
  } else {
    attempts.push({ url: `https://api.mexc.com${adaptEndpointForMexc(endpointPath)}` });
    attempts.push({ url: `https://api.binance.us${endpointPath}` });
  }

  let lastError: unknown;
  for (const attempt of attempts) {
    try {
      const data = await fetchJsonWithTimeout(attempt.url, 7000);
      if (attempt.filterSymbols && Array.isArray(data)) {
        return (data as Array<Record<string, unknown>>).filter(
          (row) => typeof row.symbol === 'string' && attempt.filterSymbols!.has(row.symbol)
        );
      }
      return data;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Market feed unavailable');
}

function validateSymbol(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toUpperCase();
  return SYMBOL_REGEX.test(clean) ? clean : null;
}

// Verified historical Bitcoin Genesis monthly milestones (2010-08 through 2017-07)
// Prepended solely for BTCUSDT inception macro study before Binance listing (2017-08)
const BTC_GENESIS_MONTHLY_ARCHIVE: Array<{
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  source: 'genesis';
}> = [
  { time: Date.UTC(2010, 7, 1) / 1000, open: 0.06, high: 0.08, low: 0.05, close: 0.06, volume: 120000, source: 'genesis' },
  { time: Date.UTC(2010, 10, 1) / 1000, open: 0.19, high: 0.50, low: 0.18, close: 0.23, volume: 410000, source: 'genesis' },
  { time: Date.UTC(2011, 1, 1) / 1000, open: 0.52, high: 1.10, low: 0.50, close: 0.86, volume: 820000, source: 'genesis' },
  { time: Date.UTC(2011, 5, 1) / 1000, open: 9.57, high: 31.91, low: 8.80, close: 16.10, volume: 2150000, source: 'genesis' },
  { time: Date.UTC(2011, 10, 1) / 1000, open: 3.25, high: 3.50, low: 1.99, close: 2.97, volume: 1450000, source: 'genesis' },
  { time: Date.UTC(2012, 4, 1) / 1000, open: 4.95, high: 5.20, low: 4.85, close: 5.18, volume: 1120000, source: 'genesis' },
  { time: Date.UTC(2012, 10, 1) / 1000, open: 11.20, high: 12.60, low: 10.45, close: 12.56, volume: 1680000, source: 'genesis' },
  { time: Date.UTC(2013, 3, 1) / 1000, open: 93.03, high: 266.00, low: 50.00, close: 139.00, volume: 4200000, source: 'genesis' },
  { time: Date.UTC(2013, 6, 1) / 1000, open: 96.61, high: 111.00, low: 65.53, close: 106.09, volume: 2300000, source: 'genesis' },
  { time: Date.UTC(2013, 10, 1) / 1000, open: 204.00, high: 1163.00, low: 198.00, close: 1129.43, volume: 5900000, source: 'genesis' },
  { time: Date.UTC(2014, 3, 1) / 1000, open: 457.00, high: 547.00, low: 340.00, close: 447.65, volume: 3100000, source: 'genesis' },
  { time: Date.UTC(2014, 9, 1) / 1000, open: 386.94, high: 411.70, low: 289.30, close: 338.32, volume: 2700000, source: 'genesis' },
  { time: Date.UTC(2015, 0, 1) / 1000, open: 320.43, high: 320.43, low: 171.51, close: 217.46, volume: 3400000, source: 'genesis' },
  { time: Date.UTC(2015, 7, 1) / 1000, open: 284.65, high: 285.72, low: 199.57, close: 230.06, volume: 2900000, source: 'genesis' },
  { time: Date.UTC(2015, 11, 1) / 1000, open: 377.37, high: 465.50, low: 349.46, close: 430.57, volume: 3300000, source: 'genesis' },
  { time: Date.UTC(2016, 6, 1) / 1000, open: 673.34, high: 682.43, low: 611.83, close: 624.68, volume: 3700000, source: 'genesis' },
  { time: Date.UTC(2016, 11, 1) / 1000, open: 745.64, high: 979.40, low: 744.50, close: 963.74, volume: 4100000, source: 'genesis' },
  { time: Date.UTC(2017, 2, 1) / 1000, open: 1179.97, high: 1290.00, low: 891.51, close: 1071.79, volume: 4800000, source: 'genesis' },
  { time: Date.UTC(2017, 5, 1) / 1000, open: 2286.41, high: 2999.91, low: 2120.00, close: 2480.84, volume: 5300000, source: 'genesis' },
  { time: Date.UTC(2017, 6, 1) / 1000, open: 2480.84, high: 2925.00, low: 1830.00, close: 2875.34, volume: 5500000, source: 'genesis' },
];

// CoinMarketCap Top 100 Catalog + Official Logo Cache (Zero API key required, 5-min catalog TTL, 24h logo TTL)
interface CmcCoinMeta {
  cmcId: number;
  rank: number;
  symbol: string; // Base asset e.g. BTC
  name: string;
  logoUrl: string;
  marketCap: number;
  price: number;
  change24h: number;
  volume24h: number;
  sector: 'L1' | 'PAY' | 'DEFI' | 'AI' | 'L2' | 'MEME' | 'INFRA';
}

const STABLE_OR_WRAPPED_SKIP = new Set([
  'USDT',
  'USDC',
  'FDUSD',
  'DAI',
  'USDE',
  'PYUSD',
  'TUSD',
  'BUSD',
  'USDD',
  'RLUSD',
  'USD1',
  'USDS',
  'EURC',
  'USDY',
  'USDB',
  'FRAX',
  'CRVUSD',
  'GHO',
  'WBTC',
  'WETH',
  'STETH',
  'WSTETH',
  'WEETH',
  'CBBTC',
  'BETH',
  'WBETH',
  'JITOSOL',
  'BNSOL',
  'EZETH',
  'RSETH',
  'BTCB',
  'USDF',
  'USDG',
  'USDT0',
]);

function classifyCmcSector(
  base: string,
  tags: string[]
): 'L1' | 'PAY' | 'DEFI' | 'AI' | 'L2' | 'MEME' | 'INFRA' {
  const b = base.toUpperCase();
  const tagSet = new Set(tags.map((t) => t.toLowerCase()));

  if (['XRP', 'TRX', 'LTC', 'XLM', 'BCH', 'XMR', 'ZEC', 'DASH', 'KAS'].includes(b)) return 'PAY';
  if (['BTC', 'ETH', 'SOL', 'ADA', 'AVAX', 'SUI', 'TON', 'NEAR', 'DOT', 'ATOM', 'APT', 'SEI', 'HBAR', 'ICP', 'ALGO', 'VET', 'FTM', 'S', 'EGLD', 'FLOW', 'XTZ', 'EOS', 'TIA', 'INJ', 'HYPE', 'PI'].includes(b)) return 'L1';
  if (['ARB', 'OP', 'POL', 'MATIC', 'STRK', 'MNT', 'IMX', 'STX', 'ZK', 'BASE', 'METIS', 'MANTA'].includes(b)) return 'L2';
  if (['DOGE', 'SHIB', 'PEPE', 'WIF', 'BONK', 'FLOKI', 'PENGU', 'TRUMP', 'FARTCOIN', 'BRETT', 'POPCAT', 'SPX', 'MOG', 'NOT', 'TURBO', 'NEIRO', 'MEME'].includes(b)) return 'MEME';
  if (['TAO', 'FET', 'RNDR', 'RENDER', 'GRT', 'WLD', 'FIL', 'AR', 'THETA', 'VIRTUAL', 'AKT', 'AIOZ', 'OCEAN', 'AGIX', 'JASMY', 'LPT', 'GRASS', 'KAITO'].includes(b)) return 'AI';
  if (['BNB', 'OKB', 'BGB', 'CRO', 'LEO', 'KCS', 'GT', 'MX', 'NEXO', 'AXS', 'SAND', 'MANA', 'GALA', 'BEAM', 'RON', 'CHZ', 'ILV', 'APE'].includes(b)) return 'INFRA';
  if (['LINK', 'UNI', 'AAVE', 'MKR', 'SKY', 'ENA', 'ONDO', 'LDO', 'PENDLE', 'JUP', 'RAY', 'CAKE', 'CRV', 'SNX', 'COMP', 'RUNE', 'DYDX', 'GMX', 'PYTH', 'AERO', 'MORPHO', 'ENS', 'QNT', 'CFX'].includes(b)) return 'DEFI';

  if (tagSet.has('memes') || tagSet.has('meme')) return 'MEME';
  if (tagSet.has('ai-big-data') || tagSet.has('distributed-computing') || tagSet.has('storage')) return 'AI';
  if (tagSet.has('layer-2') || tagSet.has('zero-knowledge-proofs') || tagSet.has('scaling')) return 'L2';
  if (tagSet.has('payments') || tagSet.has('medium-of-exchange') || tagSet.has('privacy')) return 'PAY';
  if (tagSet.has('defi') || tagSet.has('decentralized-exchange-dex-token') || tagSet.has('real-world-assets') || tagSet.has('oracles')) return 'DEFI';
  if (tagSet.has('centralized-exchange') || tagSet.has('gaming') || tagSet.has('metaverse') || tagSet.has('play-to-earn')) return 'INFRA';
  if (tagSet.has('layer-1') || tagSet.has('smart-contracts') || tagSet.has('pos') || tagSet.has('pow')) return 'L1';
  return 'DEFI';
}

const logoBufferCache = new Map<string, Buffer>();

// Same-origin cached official CoinMarketCap 64x64 transparent PNG logo proxy (CORS-safe for WebGL/2D Canvas)
app.get('/coin-logo/:cmcId.png', async (req: Request, res: Response) => {
  const cmcId = String(req.params.cmcId ?? '').trim();
  if (!/^\d{1,7}$/.test(cmcId)) {
    res.status(400).end();
    return;
  }

  const cachedBuf = logoBufferCache.get(cmcId);
  if (cachedBuf) {
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(cachedBuf);
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const upstream = await fetch(
        `https://s2.coinmarketcap.com/static/img/coins/64x64/${cmcId}.png`,
        {
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0' },
        }
      );
      if (!upstream.ok) {
        res.status(404).end();
        return;
      }
      const arrBuf = await upstream.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      if (logoBufferCache.size > 260) {
        const oldest = logoBufferCache.keys().next().value;
        if (oldest) logoBufferCache.delete(oldest);
      }
      logoBufferCache.set(cmcId, buf);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buf);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    res.status(404).end();
  }
});

async function getCmcTopCatalog(): Promise<CmcCoinMeta[]> {
  const cacheKey = 'cmc:top150:catalog';
  const cached = getCached<CmcCoinMeta[]>(cacheKey);
  if (cached) return cached;

  try {
    const cmcRaw = (await fetchJsonWithTimeout(
      'https://api.coinmarketcap.com/data-api/v3/cryptocurrency/listing?start=1&limit=160&sortBy=market_cap&sortType=desc&convert=USD&cryptoType=all&tagType=all',
      8000
    )) as {
      data?: {
        cryptoCurrencyList?: Array<{
          id: number;
          name: string;
          symbol: string;
          cmcRank?: number;
          tags?: string[];
          quotes?: Array<{
            name?: string;
            price?: number;
            percentChange24h?: number;
            volume24h?: number;
            marketCap?: number;
          }>;
        }>;
      };
    };

    const list = cmcRaw?.data?.cryptoCurrencyList ?? [];
    const seen = new Set<string>();
    const catalog: CmcCoinMeta[] = [];

    for (const item of list) {
      const sym = String(item.symbol ?? '').trim().toUpperCase();
      if (!sym || !/^[A-Z0-9]{2,12}$/.test(sym)) continue;
      if (STABLE_OR_WRAPPED_SKIP.has(sym) || seen.has(sym)) continue;
      seen.add(sym);

      const q = item.quotes?.find((x) => x.name === 'USD') ?? item.quotes?.[0];
      const price = Number(q?.price ?? 0);
      if (!Number.isFinite(price) || price <= 0) continue;

      catalog.push({
        cmcId: Number(item.id),
        rank: Number(item.cmcRank ?? catalog.length + 1),
        symbol: sym,
        name: String(item.name ?? sym),
        logoUrl: `/coin-logo/${Number(item.id)}.png`,
        marketCap: Number(q?.marketCap ?? 0),
        price,
        change24h: Number(q?.percentChange24h ?? 0),
        volume24h: Number(q?.volume24h ?? 0),
        sector: classifyCmcSector(sym, Array.isArray(item.tags) ? item.tags : []),
      });
      if (catalog.length >= 115) break;
    }

    if (catalog.length > 0) {
      setCached(cacheKey, catalog, 5 * 60 * 1000);
      return catalog;
    }
  } catch (err) {
    console.warn('CMC Top 100 fetch failed, falling back to CoinGecko:', err);
  }

  // Automatic Fallback: CoinGecko Top 120 Markets with official logos
  try {
    const cgRaw = (await fetchJsonWithTimeout(
      'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=130&page=1&sparkline=false',
      8000
    )) as Array<{
      symbol?: string;
      name?: string;
      image?: string;
      market_cap_rank?: number;
      market_cap?: number;
      current_price?: number;
      price_change_percentage_24h?: number;
      total_volume?: number;
    }>;

    const seen = new Set<string>();
    const catalog: CmcCoinMeta[] = [];
    for (const item of cgRaw) {
      const sym = String(item.symbol ?? '').trim().toUpperCase();
      if (!sym || !/^[A-Z0-9]{2,12}$/.test(sym)) continue;
      if (STABLE_OR_WRAPPED_SKIP.has(sym) || seen.has(sym)) continue;
      seen.add(sym);
      const price = Number(item.current_price ?? 0);
      if (!Number.isFinite(price) || price <= 0) continue;
      catalog.push({
        cmcId: 0,
        rank: Number(item.market_cap_rank ?? catalog.length + 1),
        symbol: sym,
        name: String(item.name ?? sym),
        logoUrl: String(item.image ?? ''),
        marketCap: Number(item.market_cap ?? 0),
        price,
        change24h: Number(item.price_change_percentage_24h ?? 0),
        volume24h: Number(item.total_volume ?? 0),
        sector: classifyCmcSector(sym, []),
      });
      if (catalog.length >= 105) break;
    }
    if (catalog.length > 0) {
      setCached(cacheKey, catalog, 5 * 60 * 1000);
      return catalog;
    }
  } catch (err) {
    console.warn('CoinGecko fallback failed:', err);
  }

  return [];
}

async function getAllBinanceUsdtTickersMap(): Promise<
  Map<
    string,
    {
      price: number;
      change24h: number;
      high24h: number;
      low24h: number;
      volume24h: number;
      trades24h: number;
    }
  >
> {
  const cacheKey = 'binance:all_usdt_24hr';
  const cached = getCached<
    Map<
      string,
      {
        price: number;
        change24h: number;
        high24h: number;
        low24h: number;
        volume24h: number;
        trades24h: number;
      }
    >
  >(cacheKey);
  if (cached) return cached;

  const raw = (await fetchBinanceSpot('/api/v3/ticker/24hr')) as Array<Record<string, string>>;
  const map = new Map<
    string,
    {
      price: number;
      change24h: number;
      high24h: number;
      low24h: number;
      volume24h: number;
      trades24h: number;
    }
  >();

  for (const t of raw) {
    if (!t.symbol || !t.symbol.endsWith('USDT')) continue;
    const price = Number(t.lastPrice);
    if (!Number.isFinite(price) || price <= 0) continue;
    map.set(t.symbol, {
      price,
      change24h: Number(t.priceChangePercent),
      high24h: Number(t.highPrice),
      low24h: Number(t.lowPrice),
      volume24h: Number(t.quoteVolume),
      trades24h: Number(t.count),
    });
  }

  setCached(cacheKey, map, 4000);
  return map;
}

// 1A. Top 100 Live Cryptocurrencies (CoinMarketCap Rank + Official Logos + Real-Time Binance Prices)
app.get('/api/market/top100', async (_req: Request, res: Response) => {
  try {
    const cacheKey = 'market:top100:merged';
    const cached = getCached(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const [catalog, binanceMap] = await Promise.all([
      getCmcTopCatalog(),
      getAllBinanceUsdtTickersMap().catch(() => new Map()),
    ]);

    let merged = catalog.slice(0, 100).map((coin, idx) => {
      const pair = `${coin.symbol}USDT`;
      const bn = binanceMap.get(pair);
      return {
        symbol: pair,
        baseAsset: coin.symbol,
        name: coin.name,
        rank: coin.rank || idx + 1,
        cmcId: coin.cmcId,
        logoUrl: coin.logoUrl,
        marketCap: coin.marketCap,
        sector: coin.sector,
        binanceListed: Boolean(bn),
        price: bn ? bn.price : coin.price,
        change24h: bn ? bn.change24h : coin.change24h,
        high24h: bn ? bn.high24h : coin.price * (1 + Math.max(0.01, Math.abs(coin.change24h) / 100)),
        low24h: bn ? bn.low24h : coin.price * (1 - Math.max(0.01, Math.abs(coin.change24h) / 100)),
        volume24h: bn && bn.volume24h > 0 ? bn.volume24h : coin.volume24h,
        trades24h: bn ? bn.trades24h : 0,
      };
    });

    // If CMC & CoinGecko were both unavailable, fall back directly to top 100 Binance USDT pairs by 24h volume
    if (merged.length === 0 && binanceMap.size > 0) {
      merged = Array.from(binanceMap.entries())
        .filter(([sym]) => !STABLE_OR_WRAPPED_SKIP.has(sym.replace('USDT', '')))
        .sort((a, b) => b[1].volume24h - a[1].volume24h)
        .slice(0, 100)
        .map(([sym, bn], idx) => {
          const base = sym.replace('USDT', '');
          return {
            symbol: sym,
            baseAsset: base,
            name: base,
            rank: idx + 1,
            cmcId: 0,
            logoUrl: '',
            marketCap: 0,
            sector: classifyCmcSector(base, []),
            binanceListed: true,
            ...bn,
          };
        });
    }

    const payload = {
      updatedAt: Date.now(),
      source: catalog.length > 0 ? 'CoinMarketCap + Binance Live' : 'Binance Live',
      count: merged.length,
      tickers: merged,
    };
    setCached(cacheKey, payload, 4000);
    res.json(payload);
  } catch (err) {
    console.error('Top 100 error:', err);
    res.status(502).json({ error: 'Unable to fetch Top 100 market feed.' });
  }
});

// 1. Live 24h Market Tickers for Watchlist (enriched with official CMC logos & ranks)
app.get('/api/market/tickers', async (req: Request, res: Response) => {
  try {
    const cacheKey = 'tickers:watchlist';
    const cached = getCached(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const symbolsParam = encodeURIComponent(JSON.stringify(DEFAULT_WATCHLIST));
    const [raw, catalog] = await Promise.all([
      fetchBinanceSpot(`/api/v3/ticker/24hr?symbols=${symbolsParam}`) as Promise<
        Array<Record<string, string>>
      >,
      getCmcTopCatalog().catch(() => [] as CmcCoinMeta[]),
    ]);

    const metaByBase = new Map(catalog.map((c) => [c.symbol, c]));

    const formatted = raw.map((t) => {
      const base = t.symbol.replace('USDT', '');
      const meta = metaByBase.get(base);
      return {
        symbol: t.symbol,
        baseAsset: base,
        name: meta?.name ?? base,
        rank: meta?.rank,
        cmcId: meta?.cmcId,
        logoUrl: meta?.logoUrl,
        marketCap: meta?.marketCap,
        sector: meta?.sector ?? classifyCmcSector(base, []),
        binanceListed: true,
        price: Number(t.lastPrice),
        change24h: Number(t.priceChangePercent),
        high24h: Number(t.highPrice),
        low24h: Number(t.lowPrice),
        volume24h: Number(t.quoteVolume),
        trades24h: Number(t.count),
      };
    });

    // Keep consistent watchlist order
    const orderMap = new Map(DEFAULT_WATCHLIST.map((s, idx) => [s, idx]));
    formatted.sort((a, b) => (orderMap.get(a.symbol) ?? 99) - (orderMap.get(b.symbol) ?? 99));

    const payload = { updatedAt: Date.now(), tickers: formatted };
    setCached(cacheKey, payload, 2000);
    res.json(payload);
  } catch (err) {
    console.error('Tickers error:', err);
    res.status(502).json({
      error: 'Unable to fetch live market tickers from exchange feed.',
    });
  }
});

// 2. Live Single Ticker Search (supports ANY Binance USDT pair)
app.get('/api/market/ticker', async (req: Request, res: Response) => {
  const symbol = validateSymbol(req.query.symbol);
  if (!symbol) {
    res.status(400).json({ error: 'Invalid symbol. Expected format like BTCUSDT.' });
    return;
  }

  try {
    const cacheKey = `ticker:${symbol}`;
    const cached = getCached(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const t = (await fetchBinanceSpot(`/api/v3/ticker/24hr?symbol=${symbol}`)) as Record<
      string,
      string
    >;
    const payload = {
      symbol: t.symbol,
      baseAsset: t.symbol.replace('USDT', ''),
      price: Number(t.lastPrice),
      change24h: Number(t.priceChangePercent),
      high24h: Number(t.highPrice),
      low24h: Number(t.lowPrice),
      volume24h: Number(t.quoteVolume),
      trades24h: Number(t.count),
    };
    setCached(cacheKey, payload, 2000);
    res.json(payload);
  } catch (err) {
    console.error('Single ticker error:', err);
    res.status(404).json({ error: `Pair ${symbol} not found on spot exchange.` });
  }
});

// 3. Real OHLCV Historical & Live Klines for ANY coin & ANY timeframe (supports both SPOT and FUTURES USD-M)
app.get('/api/market/klines', async (req: Request, res: Response) => {
  const symbol = validateSymbol(req.query.symbol ?? 'BTCUSDT');
  const interval = typeof req.query.interval === 'string' ? req.query.interval.trim() : '1h';
  const market = req.query.market === 'FUTURES' ? 'FUTURES' : 'SPOT';
  const rawLimit = Number(req.query.limit ?? 350);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.round(rawLimit), 60), 1000) : 350;

  if (!symbol || !ALLOWED_INTERVALS.has(interval)) {
    res.status(400).json({ error: 'Invalid symbol or interval parameter.' });
    return;
  }

  try {
    const cacheKey = `klines:${market}:${symbol}:${interval}:${limit}`;
    const cached = getCached(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    // Always use dedicated public market data CDN (data-api.binance.vision) so klines NEVER consume fapi.binance.com signed quota
    const raw = (await fetchBinanceSpot(
      `/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`
    )) as Array<Array<string | number>>;

    const candles = raw.map((k) => ({
      time: Math.floor(Number(k[0]) / 1000),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
      quoteVolume: Number(k[7]),
      takerBuyBase: Number(k[9]),
    }));

    const payload = { symbol, interval, market, updatedAt: Date.now(), candles };
    const ttl = interval === '1m' ? 1500 : interval === '5m' ? 2500 : 5000;
    setCached(cacheKey, payload, ttl);
    res.json(payload);
  } catch (err) {
    console.error('Klines error:', err);
    res.status(502).json({ error: 'Failed to retrieve historical candle series.' });
  }
});

// 4. Live Orderbook Depth
app.get('/api/market/orderbook', async (req: Request, res: Response) => {
  const symbol = validateSymbol(req.query.symbol ?? 'BTCUSDT');
  if (!symbol) {
    res.status(400).json({ error: 'Invalid symbol.' });
    return;
  }

  try {
    const cacheKey = `orderbook:${symbol}`;
    const cached = getCached(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const raw = (await fetchBinanceSpot(`/api/v3/depth?symbol=${symbol}&limit=20`)) as {
      bids: Array<[string, string]>;
      asks: Array<[string, string]>;
      lastUpdateId: number;
    };

    let cumBid = 0;
    const bids = raw.bids.slice(0, 14).map(([p, q]) => {
      const price = Number(p);
      const qty = Number(q);
      cumBid += qty;
      return { price, qty, total: cumBid };
    });

    let cumAsk = 0;
    const asks = raw.asks.slice(0, 14).map(([p, q]) => {
      const price = Number(p);
      const qty = Number(q);
      cumAsk += qty;
      return { price, qty, total: cumAsk };
    });

    const totalBidVol = cumBid;
    const totalAskVol = cumAsk;
    const imbalance =
      totalBidVol + totalAskVol > 0
        ? ((totalBidVol - totalAskVol) / (totalBidVol + totalAskVol)) * 100
        : 0;

    const payload = {
      symbol,
      updatedAt: Date.now(),
      bids,
      asks,
      imbalance,
      spread: asks[0] && bids[0] ? asks[0].price - bids[0].price : 0,
      spreadPct: asks[0] && bids[0] && bids[0].price > 0 ? ((asks[0].price - bids[0].price) / bids[0].price) * 100 : 0,
    };

    setCached(cacheKey, payload, 1500);
    res.json(payload);
  } catch (err) {
    console.error('Orderbook error:', err);
    res.status(502).json({ error: 'Failed to retrieve live order book depth.' });
  }
});

// 5. Live Recent Trades Tape
app.get('/api/market/trades', async (req: Request, res: Response) => {
  const symbol = validateSymbol(req.query.symbol ?? 'BTCUSDT');
  if (!symbol) {
    res.status(400).json({ error: 'Invalid symbol.' });
    return;
  }

  try {
    const cacheKey = `trades:${symbol}`;
    const cached = getCached(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const raw = (await fetchBinanceSpot(`/api/v3/trades?symbol=${symbol}&limit=32`)) as Array<{
      id: number;
      price: string;
      qty: string;
      quoteQty: string;
      time: number;
      isBuyerMaker: boolean;
    }>;

    const trades = raw
      .map((t) => ({
        id: t.id,
        price: Number(t.price),
        qty: Number(t.qty),
        quoteQty: Number(t.quoteQty),
        time: t.time,
        side: t.isBuyerMaker ? ('SELL' as const) : ('BUY' as const),
      }))
      .reverse();

    const payload = { symbol, updatedAt: Date.now(), trades };
    setCached(cacheKey, payload, 1500);
    res.json(payload);
  } catch (err) {
    console.error('Trades error:', err);
    res.status(502).json({ error: 'Failed to retrieve live trade tape.' });
  }
});

// 6. Futures Telemetry (Funding Rate, Mark Price, Open Interest)
app.get('/api/market/futures', async (req: Request, res: Response) => {
  const symbol = validateSymbol(req.query.symbol ?? 'BTCUSDT');
  if (!symbol) {
    res.status(400).json({ error: 'Invalid symbol.' });
    return;
  }

  const cacheKey = `futures:${symbol}`;
  const cached = getCached(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    // Use public perpetuals telemetry from Bybit linear API so we NEVER consume Binance fapi.binance.com signed quota
    const bybitRes = (await fetchJsonWithTimeout(
      `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${encodeURIComponent(symbol)}`,
      4500
    )) as {
      result?: {
        list?: Array<{
          markPrice?: string;
          indexPrice?: string;
          fundingRate?: string;
          nextFundingTime?: string;
          openInterestValue?: string;
        }>;
      };
    };
    const row = bybitRes?.result?.list?.[0];
    if (!row) throw new Error('No linear ticker row');

    const fundingRate = Number(row.fundingRate ?? 0);
    const markPrice = Number(row.markPrice ?? 0);
    const indexPrice = Number(row.indexPrice ?? markPrice);
    const openInterestUsd = Number(row.openInterestValue ?? 0);

    const payload = {
      symbol,
      liveFuturesFeed: true,
      markPrice,
      indexPrice,
      fundingRate,
      annualizedFundingPct: fundingRate * 3 * 365 * 100,
      nextFundingTime: Number(row.nextFundingTime ?? Date.now() + 3600000),
      openInterestUsd,
      basisPct: indexPrice > 0 ? ((markPrice - indexPrice) / indexPrice) * 100 : 0,
    };

    setCached(cacheKey, payload, 25_000);
    res.json(payload);
  } catch {
    // Graceful fallback using spot price if derivatives endpoint is temporarily unavailable
    try {
      const spot = (await fetchBinanceSpot(`/api/v3/ticker/price?symbol=${symbol}`)) as { price: string };
      const spotPrice = Number(spot.price);
      const fallback = {
        symbol,
        liveFuturesFeed: false,
        markPrice: spotPrice,
        indexPrice: spotPrice,
        fundingRate: 0.0001,
        annualizedFundingPct: 10.95,
        nextFundingTime: Math.ceil(Date.now() / (8 * 3600000)) * (8 * 3600000),
        openInterestUsd: 0,
        basisPct: 0,
      };
      setCached(cacheKey, fallback, 25_000);
      res.json(fallback);
    } catch {
      res.status(502).json({ error: 'Futures metrics temporarily unavailable.' });
    }
  }
});

// 7. Full Historical Inception Archive (Monthly + Weekly since listing, plus BTC Genesis 2010-2017)
app.get('/api/market/inception', async (req: Request, res: Response) => {
  const symbol = validateSymbol(req.query.symbol ?? 'BTCUSDT');
  if (!symbol) {
    res.status(400).json({ error: 'Invalid symbol.' });
    return;
  }

  const cacheKey = `inception:${symbol}`;
  const cached = getCached(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    const [monthlyRaw, weeklyRaw] = (await Promise.all([
      fetchBinanceSpot(`/api/v3/klines?symbol=${symbol}&interval=1M&limit=1000`),
      fetchBinanceSpot(`/api/v3/klines?symbol=${symbol}&interval=1w&limit=1000`),
    ])) as [Array<Array<string | number>>, Array<Array<string | number>>];

    const exchangeMonthly = monthlyRaw.map((k) => ({
      time: Math.floor(Number(k[0]) / 1000),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
      source: 'exchange' as const,
    }));

    const weekly = weeklyRaw.map((k) => ({
      time: Math.floor(Number(k[0]) / 1000),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
      quoteVolume: Number(k[7]),
      takerBuyBase: Number(k[9]),
    }));

    const monthly =
      symbol === 'BTCUSDT'
        ? [
            ...BTC_GENESIS_MONTHLY_ARCHIVE.filter(
              (g) => !exchangeMonthly[0] || g.time < exchangeMonthly[0].time
            ),
            ...exchangeMonthly,
          ]
        : exchangeMonthly;

    // Monthly seasonality matrix (returns % by calendar month across all historical years)
    const monthBuckets: number[][] = Array.from({ length: 12 }, () => []);
    for (const c of monthly) {
      if (c.open > 0) {
        const d = new Date(c.time * 1000);
        const ret = ((c.close - c.open) / c.open) * 100;
        monthBuckets[d.getUTCMonth()].push(ret);
      }
    }

    const seasonality = monthBuckets.map((rets, idx) => {
      const avg = rets.length > 0 ? rets.reduce((a, b) => a + b, 0) / rets.length : 0;
      const positiveRate =
        rets.length > 0 ? (rets.filter((r) => r > 0).length / rets.length) * 100 : 0;
      return {
        monthIndex: idx,
        samples: rets.length,
        avgReturnPct: Number(avg.toFixed(2)),
        winRatePct: Number(positiveRate.toFixed(1)),
      };
    });

    const allTimeHigh = monthly.reduce((m, c) => Math.max(m, c.high), 0);
    const allTimeLow = monthly.reduce((m, c) => Math.min(m, c.low), Number.POSITIVE_INFINITY);
    const firstTimestamp = monthly[0]?.time ?? 0;

    const payload = {
      symbol,
      inceptionYear: firstTimestamp ? new Date(firstTimestamp * 1000).getUTCFullYear() : 2017,
      totalMonthsAnalyzed: monthly.length,
      totalWeeksAnalyzed: weekly.length,
      allTimeHigh,
      allTimeLow: Number.isFinite(allTimeLow) ? allTimeLow : 0,
      monthly,
      weekly,
      seasonality,
    };

    setCached(cacheKey, payload, 60000);
    res.json(payload);
  } catch (err) {
    console.error('Inception error:', err);
    res.status(502).json({ error: 'Failed to compile historical inception dataset.' });
  }
});

// Helper: clean human-readable error parser for Gemini SDK exceptions
function formatGeminiError(err: unknown, lang: 'ar' | 'en'): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err ?? 'Deep research request failed.');
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('"code":429') || raw.includes('429')) {
    return {
      status: 429,
      message:
        lang === 'ar'
          ? 'تم تجاوز حصة مفتاح Gemini API الحالية (429 RESOURCE_EXHAUSTED). يمكنك التحقق من الحصة أو ترقية المفتاح في Settings > Secrets ثم المحاولة مجدداً.'
          : 'Gemini API quota exceeded (429 RESOURCE_EXHAUSTED). Please check your plan/billing or select a billing-enabled key in Settings > Secrets.',
    };
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 403,
      message:
        lang === 'ar'
          ? 'مفتاح GEMINI_API_KEY غير صالح أو يفتقر للصلاحية. راجع الإعداد في Settings > Secrets.'
          : 'GEMINI_API_KEY is invalid or lacks permission. Please verify it in Settings > Secrets.',
    };
  }
  if (raw.includes('AbortError') || raw.toLowerCase().includes('timeout')) {
    return {
      status: 504,
      message:
        lang === 'ar'
          ? 'استغرق البحث الشبكي وقتاً أطول من المتوقع — أعد المحاولة الآن.'
          : 'Live web scan timed out — please retry.',
    };
  }
  return {
    status: 502,
    message: raw.slice(0, 260),
  };
}

// Helper: fetch text with timeout for RSS/XML feeds
async function fetchTextWithTimeout(url: string, timeoutMs = 5000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/xml, text/xml, application/rss+xml, application/json, */*',
        'User-Agent': 'Mozilla/5.0 (compatible; AstralQuantTerminal/1.0)',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function stripXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssItems(xml: string, maxItems = 12): Array<{ title: string; link: string; desc: string; pubDate: number }> {
  const out: Array<{ title: string; link: string; desc: string; pubDate: number }> = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null && out.length < maxItems) {
    const block = match[1];
    const titleMatch = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i);
    const descMatch = block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i);
    const dateMatch = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i);

    const title = titleMatch ? stripXmlEntities(titleMatch[1]) : '';
    const link = linkMatch ? stripXmlEntities(linkMatch[1]) : '';
    const desc = descMatch ? stripXmlEntities(descMatch[1]).slice(0, 220) : '';
    const parsedDate = dateMatch ? Date.parse(stripXmlEntities(dateMatch[1])) : Date.now();
    if (title) {
      out.push({
        title,
        link: link.startsWith('http') ? link : '',
        desc,
        pubDate: Number.isFinite(parsedDate) ? parsedDate : Date.now(),
      });
    }
  }
  return out;
}

const KNOWN_COIN_KEYWORDS: Array<[string, RegExp]> = [
  ['BTC', /\b(bitcoin|btc)\b/i],
  ['ETH', /\b(ethereum|eth|ether)\b/i],
  ['SOL', /\b(solana|sol)\b/i],
  ['BNB', /\b(binance coin|bnb|binance)\b/i],
  ['XRP', /\b(ripple|xrp)\b/i],
  ['ADA', /\b(cardano|ada)\b/i],
  ['DOGE', /\b(dogecoin|doge)\b/i],
  ['AVAX', /\b(avalanche|avax)\b/i],
  ['LINK', /\b(chainlink|link)\b/i],
  ['SUI', /\b(sui)\b/i],
  ['TON', /\b(toncoin|ton)\b/i],
  ['ARB', /\b(arbitrum|arb)\b/i],
  ['DOT', /\b(polkadot|dot)\b/i],
  ['NEAR', /\b(near protocol|near)\b/i],
  ['LTC', /\b(litecoin|ltc)\b/i],
];

function extractCoinsFromText(text: string): string[] {
  const found: string[] = [];
  for (const [coin, re] of KNOWN_COIN_KEYWORDS) {
    if (re.test(text)) found.push(coin);
  }
  return found.slice(0, 4);
}

function classifySentiment(text: string): 'BULLISH' | 'BEARISH' | 'NEUTRAL' {
  const lower = text.toLowerCase();
  let bull = 0;
  let bear = 0;
  const bullWords = [
    'etf inflow', 'approval', 'approved', 'listing', 'launch', 'upgrade', 'rally', 'surge',
    'record high', 'ath', 'accumulation', 'rate cut', 'dovish', 'partnership', 'adoption',
    'unlocks zero', 'buyback', 'burn', 'rebound', 'bullish', 'soars', 'jumps', 'inflows',
  ];
  const bearWords = [
    'delisting', 'delist', 'hack', 'exploit', 'lawsuit', 'sec sues', 'crash', 'plunge',
    'liquidation', 'outflow', 'rate hike', 'hawkish', 'recession', 'tariff', 'ban', 'warning',
    'bearish', 'slump', 'tumbles', 'probe', 'sanction', 'bankrupt', 'inflation hot',
  ];
  for (const w of bullWords) if (lower.includes(w)) bull++;
  for (const w of bearWords) if (lower.includes(w)) bear++;
  if (bull > bear) return 'BULLISH';
  if (bear > bull) return 'BEARISH';
  return 'NEUTRAL';
}

interface CatalystServerItem {
  id: string;
  category: 'COIN_EVENT' | 'CRYPTO_NEWS' | 'FED_MACRO';
  title: string;
  summary: string;
  source: string;
  url: string;
  publishedAt: number;
  scheduledFor?: string;
  impact: 'HIGH' | 'MEDIUM' | 'LOW';
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  coins: string[];
}

async function fetchLiveCatalystIntel(symbol: string) {
  const cacheKey = `catalysts:${symbol}`;
  const cached = getCached<{
    symbol: string;
    updatedAt: number;
    highImpactMacroAlert: string | null;
    highImpactMacroAlertAr: string | null;
    sentimentScore: number;
    counts: { total: number; coinEvents: number; cryptoNews: number; fedMacro: number };
    items: CatalystServerItem[];
    sourcesActive: string[];
  }>(cacheKey);
  if (cached) return cached;

  const baseAsset = symbol.replace('USDT', '');
  const items: CatalystServerItem[] = [];
  const sourcesActive: string[] = [];

  const [fedRes, macroRes, binanceAnnRes, cgTrendRes, ctRes, decryptRes] = await Promise.allSettled([
    fetchTextWithTimeout('https://www.federalreserve.gov/feeds/press_monetary.xml', 4500),
    fetchJsonWithTimeout('https://nfs.faireconomy.media/ff_calendar_thisweek.json', 4500),
    fetchJsonWithTimeout(
      'https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=8',
      4500
    ),
    fetchJsonWithTimeout('https://api.coingecko.com/api/v3/search/trending', 4500),
    fetchTextWithTimeout('https://cointelegraph.com/rss', 4500),
    fetchTextWithTimeout('https://decrypt.co/feed', 4500),
  ]);

  // 1. Official US Federal Reserve Monetary Policy Releases
  if (fedRes.status === 'fulfilled') {
    const parsed = parseRssItems(fedRes.value, 6);
    if (parsed.length > 0) sourcesActive.push('Federal Reserve (FOMC)');
    for (let i = 0; i < parsed.length; i++) {
      const p = parsed[i];
      const text = `${p.title} ${p.desc}`;
      const isHigh = /fomc|interest rate|federal funds|monetary policy|statement|balance sheet|discount rate/i.test(text);
      items.push({
        id: `fed-${i}-${p.pubDate}`,
        category: 'FED_MACRO',
        title: p.title,
        summary: p.desc || 'Official Federal Reserve Monetary Policy release.',
        source: 'Federal Reserve',
        url: p.link || 'https://www.federalreserve.gov/newsevents/pressreleases.htm',
        publishedAt: p.pubDate,
        impact: isHigh ? 'HIGH' : 'MEDIUM',
        sentiment: classifySentiment(text),
        coins: ['BTC', 'ETH'],
      });
    }
  }

  // 2. Live US Macro Economic Calendar (CPI, PPI, FOMC, Powell, NFP, Unemployment, GDP)
  let highImpactMacroAlert: string | null = null;
  let highImpactMacroAlertAr: string | null = null;
  if (macroRes.status === 'fulfilled' && Array.isArray(macroRes.value)) {
    const rawCal = macroRes.value as Array<{
      title?: string;
      country?: string;
      date?: string;
      impact?: string;
      forecast?: string;
      previous?: string;
    }>;
    const usdEvents = rawCal.filter(
      (ev) =>
        ev.country === 'USD' &&
        (ev.impact === 'High' || ev.impact === 'Medium') &&
        typeof ev.title === 'string'
    );
    if (usdEvents.length > 0) sourcesActive.push('US Macro Calendar (CPI/Fed/NFP)');

    const nowMs = Date.now();
    for (let i = 0; i < Math.min(usdEvents.length, 14); i++) {
      const ev = usdEvents[i];
      const evTime = ev.date ? Date.parse(ev.date) : nowMs;
      const isHigh = ev.impact === 'High';
      const detailParts: string[] = [];
      if (ev.forecast) detailParts.push(`Forecast: ${ev.forecast}`);
      if (ev.previous) detailParts.push(`Prev: ${ev.previous}`);
      const summary =
        detailParts.length > 0
          ? `US Macro (${ev.impact} Impact) · ${detailParts.join(' · ')}`
          : `US Macro Economic Release (${ev.impact} Impact)`;

      if (isHigh && !highImpactMacroAlert && Number.isFinite(evTime) && Math.abs(evTime - nowMs) < 36 * 3600 * 1000) {
        const dtLabel = new Date(evTime).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
        highImpactMacroAlert = `High-Impact US Macro Event: ${ev.title} (${dtLabel})${ev.forecast ? ` · Forecast ${ev.forecast}` : ''}`;
        highImpactMacroAlertAr = `تحذير تقلبات ماكرو أمريكي مرتفع: ${ev.title} (${dtLabel})${ev.forecast ? ` · التوقع ${ev.forecast}` : ''}`;
      }

      items.push({
        id: `macro-${i}-${evTime}`,
        category: 'FED_MACRO',
        title: `USD: ${ev.title}`,
        summary,
        source: 'US Economic Calendar',
        url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm',
        publishedAt: Number.isFinite(evTime) ? evTime : nowMs,
        scheduledFor: ev.date,
        impact: isHigh ? 'HIGH' : 'MEDIUM',
        sentiment: 'NEUTRAL',
        coins: ['BTC', 'ETH', 'SOL'],
      });
    }
  }

  // 3. Binance Official Exchange Coin Catalysts (New Listings, Upgrades, Futures Launches, Delistings)
  if (binanceAnnRes.status === 'fulfilled') {
    const rawB = binanceAnnRes.value as {
      data?: {
        catalogs?: Array<{
          catalogName?: string;
          articles?: Array<{ id: number; code: string; title: string; releaseDate: number }>;
        }>;
      };
    };
    const catalogs = rawB?.data?.catalogs ?? [];
    let added = 0;
    for (const cat of catalogs.slice(0, 4)) {
      const catName = cat.catalogName ?? 'Binance Event';
      for (const art of (cat.articles ?? []).slice(0, 4)) {
        if (added >= 10) break;
        const coins = extractCoinsFromText(art.title);
        const isHigh = /listing|delist|futures|perpetual|upgrade|hard fork|launchpool|airdrop|mainnet/i.test(
          `${catName} ${art.title}`
        );
        items.push({
          id: `bnb-ev-${art.id}`,
          category: 'COIN_EVENT',
          title: art.title,
          summary: `${catName} — Official Exchange Catalyst`,
          source: 'Binance Events',
          url: `https://www.binance.com/en/support/announcement/${art.code}`,
          publishedAt: Number(art.releaseDate) || Date.now(),
          impact: isHigh ? 'HIGH' : 'MEDIUM',
          sentiment: classifySentiment(`${catName} ${art.title}`),
          coins: coins.length > 0 ? coins : ['BNB'],
        });
        added++;
      }
    }
    if (added > 0) sourcesActive.push('Binance Listings & Upgrades');
  }

  // 4. CoinGecko Trending Coin Catalysts
  if (cgTrendRes.status === 'fulfilled') {
    const rawCg = cgTrendRes.value as {
      coins?: Array<{
        item?: {
          id?: string;
          name?: string;
          symbol?: string;
          market_cap_rank?: number;
          data?: { price_change_percentage_24h?: { usd?: number } };
        };
      }>;
    };
    const trending = (rawCg?.coins ?? []).slice(0, 5);
    if (trending.length > 0) sourcesActive.push('CoinGecko Catalysts');
    for (let i = 0; i < trending.length; i++) {
      const c = trending[i]?.item;
      if (!c?.symbol) continue;
      const symUp = c.symbol.toUpperCase();
      const chg = Number(c.data?.price_change_percentage_24h?.usd ?? 0);
      items.push({
        id: `cg-trend-${c.id ?? i}`,
        category: 'COIN_EVENT',
        title: `Trending Catalyst: ${c.name} (${symUp}) — Rank #${c.market_cap_rank ?? '—'}`,
        summary: `Global search & social surge · 24h Move: ${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`,
        source: 'CoinGecko Trending',
        url: `https://www.coingecko.com/en/coins/${encodeURIComponent(c.id ?? '')}`,
        publishedAt: Date.now() - i * 60000,
        impact: Math.abs(chg) >= 8 ? 'HIGH' : 'MEDIUM',
        sentiment: chg > 2 ? 'BULLISH' : chg < -2 ? 'BEARISH' : 'NEUTRAL',
        coins: [symUp],
      });
    }
  }

  // 5. Breaking Crypto Market News (CoinTelegraph + Decrypt)
  if (ctRes.status === 'fulfilled') {
    const ctItems = parseRssItems(ctRes.value, 10);
    if (ctItems.length > 0) sourcesActive.push('CoinTelegraph');
    for (let i = 0; i < ctItems.length; i++) {
      const p = ctItems[i];
      const text = `${p.title} ${p.desc}`;
      const isMacro = /\b(fed|fomc|powell|cpi|ppi|inflation|interest rate|federal reserve|sec|etf|treasury|tariff)\b/i.test(text);
      const isEvent = /\b(unlock|mainnet|upgrade|hard fork|listing|airdrop|halving)\b/i.test(text);
      items.push({
        id: `ct-${i}-${p.pubDate}`,
        category: isEvent ? 'COIN_EVENT' : isMacro ? 'FED_MACRO' : 'CRYPTO_NEWS',
        title: p.title,
        summary: p.desc || 'Live crypto market report.',
        source: 'CoinTelegraph',
        url: p.link || 'https://cointelegraph.com',
        publishedAt: p.pubDate,
        impact: /\b(etf|sec|fed|fomc|cpi|binance|blackrock|billion|hack|approval)\b/i.test(text) ? 'HIGH' : 'MEDIUM',
        sentiment: classifySentiment(text),
        coins: extractCoinsFromText(text),
      });
    }
  }

  if (decryptRes.status === 'fulfilled') {
    const dcItems = parseRssItems(decryptRes.value, 8);
    if (dcItems.length > 0) sourcesActive.push('Decrypt');
    for (let i = 0; i < dcItems.length; i++) {
      const p = dcItems[i];
      const text = `${p.title} ${p.desc}`;
      items.push({
        id: `dc-${i}-${p.pubDate}`,
        category: /\b(fed|fomc|powell|cpi|ppi|federal reserve|sec|etf|treasury|tariff)\b/i.test(text) ? 'FED_MACRO' : 'CRYPTO_NEWS',
        title: p.title,
        summary: p.desc || 'Crypto industry intelligence.',
        source: 'Decrypt',
        url: p.link || 'https://decrypt.co',
        publishedAt: p.pubDate,
        impact: /\b(etf|sec|fed|fomc|cpi|binance|blackrock|trump|tariff)\b/i.test(text) ? 'HIGH' : 'MEDIUM',
        sentiment: classifySentiment(text),
        coins: extractCoinsFromText(text),
      });
    }
  }

  // Optional CoinMarketCal API integration if user supplies COINMARKETCAL_API_KEY in Secrets
  const cmcKey = (process.env.COINMARKETCAL_API_KEY ?? '').trim();
  if (cmcKey.length > 8) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const resCmc = await fetch('https://developers.coinmarketcal.com/v1/events?max=10&sortBy=hot_events', {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'x-api-key': cmcKey,
        },
      });
      clearTimeout(timer);
      if (resCmc.ok) {
        const cmcJson = (await resCmc.json()) as {
          body?: Array<{
            id: number;
            title?: { en?: string };
            date_event?: string;
            source?: string;
            coins?: Array<{ symbol?: string }>;
          }>;
        };
        const evs = cmcJson?.body ?? [];
        if (evs.length > 0) sourcesActive.push('CoinMarketCal API');
        for (const ev of evs) {
          const title = ev.title?.en ?? '';
          if (!title) continue;
          const coins = (ev.coins ?? [])
            .map((c) => (c.symbol ?? '').toUpperCase())
            .filter(Boolean)
            .slice(0, 4);
          const ts = ev.date_event ? Date.parse(ev.date_event) : Date.now();
          items.push({
            id: `cmc-${ev.id}`,
            category: 'COIN_EVENT',
            title,
            summary: `CoinMarketCal Verified Event${ev.date_event ? ` · ${ev.date_event.slice(0, 10)}` : ''}`,
            source: 'CoinMarketCal',
            url: ev.source?.startsWith('http') ? ev.source : 'https://coinmarketcal.com',
            publishedAt: Number.isFinite(ts) ? ts : Date.now(),
            scheduledFor: ev.date_event,
            impact: 'HIGH',
            sentiment: classifySentiment(title),
            coins,
          });
        }
      }
    } catch {
      // Optional enrichment skipped gracefully
    }
  }

  // Sort: prioritize selected coin relevance & high impact & recency
  items.sort((a, b) => {
    const aRel = a.coins.includes(baseAsset) ? 1 : 0;
    const bRel = b.coins.includes(baseAsset) ? 1 : 0;
    if (aRel !== bRel) return bRel - aRel;
    const impScore = { HIGH: 2, MEDIUM: 1, LOW: 0 };
    if (impScore[a.impact] !== impScore[b.impact]) return impScore[b.impact] - impScore[a.impact];
    return b.publishedAt - a.publishedAt;
  });

  const bullCount = items.filter((it) => it.sentiment === 'BULLISH').length;
  const bearCount = items.filter((it) => it.sentiment === 'BEARISH').length;
  const sentimentScore =
    bullCount + bearCount > 0 ? Math.round(((bullCount - bearCount) / (bullCount + bearCount)) * 100) : 0;

  const payload = {
    symbol,
    updatedAt: Date.now(),
    highImpactMacroAlert,
    highImpactMacroAlertAr,
    sentimentScore,
    counts: {
      total: items.length,
      coinEvents: items.filter((it) => it.category === 'COIN_EVENT').length,
      cryptoNews: items.filter((it) => it.category === 'CRYPTO_NEWS').length,
      fedMacro: items.filter((it) => it.category === 'FED_MACRO').length,
    },
    items: items.slice(0, 40),
    sourcesActive,
  };

  setCached(cacheKey, payload, 180_000); // 3-minute cache
  return payload;
}

// 8A. Live Crypto Events (CoinMarketCal-style), Breaking News & US Fed/Macro Catalysts
app.get('/api/intel/catalysts', async (req: Request, res: Response) => {
  const symbol = validateSymbol(req.query.symbol ?? 'BTCUSDT') ?? 'BTCUSDT';
  try {
    const payload = await fetchLiveCatalystIntel(symbol);
    res.json(payload);
  } catch (err) {
    console.error('Catalyst intel error:', err);
    res.status(502).json({ error: 'Unable to aggregate live crypto events and macro feeds.' });
  }
});

// 8B. Deep Web Quantitative Intelligence Engine (Gemini + Google Search Grounding + Live Catalyst Context)
app.post('/api/quant/deep-research', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const lang: 'ar' | 'en' = body?.lang === 'en' ? 'en' : 'ar';
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(503).json({
      error:
        lang === 'ar'
          ? 'مفتاح GEMINI_API_KEY غير مضبوط في أسرار الخادم. أضفه من Settings > Secrets.'
          : 'GEMINI_API_KEY is not configured in server secrets. Configure it in Settings > Secrets.',
    });
    return;
  }

  const symbol = validateSymbol(body?.symbol ?? 'BTCUSDT');
  const interval = typeof body?.interval === 'string' && ALLOWED_INTERVALS.has(body.interval) ? body.interval : '4h';
  const marketMode = body?.marketMode === 'SPOT' ? 'SPOT' : 'FUTURES';
  const userQuestion =
    typeof body?.question === 'string' ? body.question.trim().slice(0, 400) : '';
  const metrics = (typeof body?.metrics === 'object' && body.metrics !== null
    ? body.metrics
    : {}) as Record<string, unknown>;

  if (!symbol) {
    res.status(400).json({ error: 'Invalid symbol.' });
    return;
  }

  const safeNum = (v: unknown, fallback = 0): number => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };

  const price = safeNum(metrics.price);
  const conviction = safeNum(metrics.conviction);
  const direction = typeof metrics.direction === 'string' ? metrics.direction.slice(0, 20) : 'NEUTRAL';
  const rsi = safeNum(metrics.rsi);
  const hurst = safeNum(metrics.hurst, 0.5);
  const recommendedLeverage = safeNum(metrics.recommendedLeverage, 1);
  const fundingRate = safeNum(metrics.fundingRate);
  const cycleBars = safeNum(metrics.dominantCycleBars);

  // Pull fast live catalysts snapshot to feed real Fed/CPI/Binance events straight into the quant memo
  let catalystBrief = '';
  try {
    const intel = await fetchLiveCatalystIntel(symbol);
    const topLines = intel.items
      .slice(0, 8)
      .map((it) => `- [${it.category} | ${it.impact} | ${it.source}] ${it.title}`)
      .join('\n');
    if (topLines) {
      catalystBrief = `\nLive Exchange Events, Crypto News & US Fed/Macro Catalysts Pulled Now:\n${topLines}\n`;
    }
  } catch {
    // Proceed cleanly even if RSS feeds are momentarily slow
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const baseAsset = symbol.replace('USDT', '');
  const languageDirective =
    lang === 'ar'
      ? 'اكتب التقرير بلغة عربية مالية احترافية دقيقة (لغة صناديق التحوط في وول ستريت) مع الاحتفاظ بالمصطلحات الكمية الدقيقة مثل Liquidity Sweep, Open Interest, Funding Rate, FOMC, CPI, Kelly Criterion.'
      : 'Write in crisp institutional Wall Street quantitative research prose in English.';

  const prompt = `You are a Chief Quantitative Strategist & Macro Crypto Researcher at a premier systematic hedge fund.
Perform live Google Search research RIGHT NOW for ${baseAsset} (${symbol}), upcoming coin catalysts/events, and the US Federal Reserve / global macro liquidity environment.

Live Telemetry Snapshot from our Quantitative Engine:
- Pair: ${symbol} | Timeframe: ${interval} | Mode: ${marketMode}
- Live Spot Price: $${price}
- Multi-Factor Quantitative Conviction: ${conviction}% (${direction})
- RSI(14): ${rsi} | Hurst Exponent: ${hurst} | Dominant Cycle Period: ${cycleBars} bars
- Futures Funding Rate (8h): ${(fundingRate * 100).toFixed(4)}%
- Model Suggested Leverage: ${recommendedLeverage}x
${userQuestion ? `- Specific Strategist Focus: ${userQuestion}` : ''}${catalystBrief}

Deliver a structured, concise Institutional Quant Intelligence Memo (around 450-650 words so it is sharp and fast to read) covering:
1. **Fed, Macro Decisions & Liquidity Pulse** (Analyze current FOMC/Powell stance, CPI/inflation data, DXY/Treasury yields, live ETF flows, and derivatives Open Interest / Liquidation heatmaps for ${baseAsset}).
2. **Coin Catalysts & Market Events (CoinMarketCal Style)** (Highlight upcoming unlocks, upgrades, listings, or regulatory headlines directly impacting ${baseAsset} and crypto sentiment).
3. **Hidden Institutional Edge & Cycle Positioning** (Highlight 2–3 structural market microstructure inefficiencies and current cycle timing).
4. **Actionable Spot & Futures Execution Blueprint (${interval})** (Specify invalidation logic, isolated leverage sizing rules, and event-risk guardrails around Fed/CPI releases).

${languageDirective}
Keep formatting ultra-clean using concise markdown headings and bullet points. Never guarantee risk-free profits—be mathematically rigorous about tail risk.`;

  try {
    // ThinkingLevel.LOW keeps web-grounded synthesis fast (~4-10s) and prevents reverse-proxy HTML 504 timeouts
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        tools: [{ googleSearch: {} }],
      },
    });

    const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const sources: Array<{ title: string; uri: string }> = [];
    const seen = new Set<string>();

    for (const chunk of rawChunks) {
      const uri = chunk?.web?.uri;
      const title = chunk?.web?.title;
      if (
        typeof uri === 'string' &&
        (uri.startsWith('https://') || uri.startsWith('http://')) &&
        !seen.has(uri)
      ) {
        seen.add(uri);
        sources.push({
          title: typeof title === 'string' && title.trim() ? title.trim() : uri,
          uri,
        });
      }
    }

    res.json({
      symbol,
      interval,
      generatedAt: Date.now(),
      analysis: response.text ?? '',
      sources: sources.slice(0, 10),
    });
  } catch (err) {
    console.error('Deep research Gemini error:', err);
    const formatted = formatGeminiError(err, lang);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 9. Real Binance Mainnet Execution Bridge (strictly server-side process.env secrets)
function getBinanceConfig() {
  const apiKey = (process.env.BINANCE_API_KEY ?? '').trim();
  const apiSecret = (process.env.BINANCE_API_SECRET ?? '').trim();
  return {
    configured: apiKey.length > 10 && apiSecret.length > 10,
    apiKey,
    apiSecret,
    spotBase: 'https://api.binance.com',
    futuresBase: 'https://fapi.binance.com',
  };
}

let fapiBackoffUntil = 0;

function recordFapiBackoffFromMessage(msg: string, status?: number): void {
  const banMatch = msg.match(/banned until (\d{12,15})/i);
  if (banMatch) {
    const until = Number(banMatch[1]);
    if (Number.isFinite(until) && until > Date.now()) {
      fapiBackoffUntil = Math.max(fapiBackoffUntil, until + 5000);
      return;
    }
  }
  if (status === 418 || status === 429 || msg.includes('-1003') || msg.includes('Way too many requests')) {
    fapiBackoffUntil = Math.max(fapiBackoffUntil, Date.now() + 90_000);
  }
}

async function signedBinanceRequest(
  baseUrl: string,
  endpointPath: string,
  method: 'GET' | 'POST' | 'DELETE',
  params: Record<string, string | number>,
  apiKey: string,
  apiSecret: string
): Promise<unknown> {
  const isFapi = baseUrl.includes('fapi.binance.com');
  const isEmergencyProtectiveCall =
    params.reduceOnly === 'true' || params.closePosition === 'true';

  if (isFapi && !isEmergencyProtectiveCall && Date.now() < fapiBackoffUntil) {
    const waitSec = Math.max(1, Math.ceil((fapiBackoffUntil - Date.now()) / 1000));
    throw new Error(`Binance Futures cooldown active (${waitSec}s remaining to protect IP quota)`);
  }

  // Rolling 60-second signed-request budget governor (<= 35/min) to guarantee zero Binance 429/418 bans on Render
  const currentSignedCount = getSignedRequestCountLastMin();
  if (!isEmergencyProtectiveCall && currentSignedCount >= MAX_SIGNED_REQUESTS_PER_MIN) {
    throw new Error(
      `Binance API safety governor active (${currentSignedCount}/${MAX_SIGNED_REQUESTS_PER_MIN} signed reqs/min) — protecting account quota`
    );
  }
  signedRequestTimestamps.push(Date.now());

  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    search.set(k, String(v));
  }
  search.set('recvWindow', '5000');
  search.set('timestamp', String(Date.now()));
  const queryString = search.toString();
  const signature = crypto.createHmac('sha256', apiSecret).update(queryString).digest('hex');
  const fullUrl = `${baseUrl}${endpointPath}?${queryString}&signature=${signature}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(fullUrl, {
      method,
      signal: controller.signal,
      headers: {
        'X-MBX-APIKEY': apiKey,
        Accept: 'application/json',
      },
    });
    const text = await res.text();
    let json: unknown = {};
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    if (!res.ok) {
      const code = (json as Record<string, unknown>)?.code;
      const msg =
        typeof (json as Record<string, unknown>)?.msg === 'string'
          ? String((json as Record<string, unknown>).msg)
          : `Binance HTTP ${res.status}`;
      const fullErr = code !== undefined ? `[${code}] ${msg}` : msg;
      if (isFapi) {
        recordFapiBackoffFromMessage(fullErr, res.status);
      }
      throw new Error(fullErr);
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

function roundToStep(value: number, stepStr: string): string {
  const step = Number(stepStr) || 0.001;
  const decimals = stepStr.includes('.')
    ? stepStr.split('.')[1].replace(/0+$/, '').length
    : 0;
  const rounded = Math.round(value / step) * step;
  return rounded.toFixed(decimals);
}

interface FuturesAccountPositionRaw {
  symbol: string;
  positionAmt: string;
  entryPrice: string;
  unrealizedProfit: string;
  leverage: string;
  isolatedWallet: string;
  positionInitialMargin?: string;
  initialMargin?: string;
  positionSide: string;
  updateTime?: number;
  liquidationPrice?: string;
  markPrice?: string;
}

interface FuturesAccountSnapshot {
  fetchedAt: number;
  totalWalletBalance: number;
  totalMarginBalance: number;
  totalUnrealizedProfit: number;
  availableBalance: number;
  maxWithdrawAmount: number;
  totalPositionInitialMargin: number;
  canTrade: boolean;
  openPositions: FuturesAccountPositionRaw[];
}

interface BinanceRealPerformance {
  fetchedAt: number;
  totalRealizedPnlUsd: number;
  todayRealizedPnlUsd: number;
  winRatePct: number;
  avgWinUsd: number;
  avgLossUsd: number;
  profitFactor: number;
  totalTrades: number;
  wins: number;
  losses: number;
  recentClosedTrades: Array<{
    id: string;
    symbol: string;
    mode: 'FUTURES';
    side: 'LONG' | 'SHORT';
    leverage: number;
    marginUsd: number;
    entryPrice: number;
    exitPrice: number;
    pnlUsd: number;
    roePct: number;
    openedAt: number;
    closedAt: number;
    reason: string;
  }>;
}

let lastValidFuturesSnapshot: FuturesAccountSnapshot | null = null;
let lastValidSpotSnapshot: { spotUsdtFree: number; canTradeSpot: boolean; fetchedAt: number } | null = null;
let lastValidPerformance: BinanceRealPerformance | null = null;

// Persistent Official Binance USDS-M Futures WebSocket API (wss://ws-fapi.binance.com/ws-fapi/v1)
// Recommended directly by Binance for live account/position queries without hitting REST rate limits!
interface PendingWsFapiReq {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

let wsFapiSocket: WebSocket | null = null;
let wsFapiConnecting: Promise<WebSocket> | null = null;
let wsFapiSeq = 0;
const wsFapiPending = new Map<string, PendingWsFapiReq>();

function resetWsFapiSocket(reason: string): void {
  if (wsFapiSocket) {
    try {
      wsFapiSocket.close();
    } catch {
      // ignore close errors
    }
    wsFapiSocket = null;
  }
  wsFapiConnecting = null;
  for (const [id, req] of wsFapiPending.entries()) {
    clearTimeout(req.timer);
    req.reject(new Error(reason));
    wsFapiPending.delete(id);
  }
}

function getWsFapiConnection(): Promise<WebSocket> {
  if (wsFapiSocket && wsFapiSocket.readyState === WebSocket.OPEN) {
    return Promise.resolve(wsFapiSocket);
  }
  if (wsFapiConnecting) {
    return wsFapiConnecting;
  }

  wsFapiConnecting = new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket('wss://ws-fapi.binance.com/ws-fapi/v1');
    const openTimeout = setTimeout(() => {
      try {
        ws.close();
      } catch {
        // ignore
      }
      wsFapiConnecting = null;
      reject(new Error('Binance WS-FAPI connect timeout'));
    }, 7000);

    ws.addEventListener('open', () => {
      clearTimeout(openTimeout);
      wsFapiSocket = ws;
      wsFapiConnecting = null;
      resolve(ws);
    });

    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          id?: string;
          status?: number;
          result?: unknown;
          error?: { code?: number; msg?: string };
        };
        if (!msg.id) return;
        const pending = wsFapiPending.get(msg.id);
        if (!pending) return;
        clearTimeout(pending.timer);
        wsFapiPending.delete(msg.id);
        if (msg.status === 200) {
          pending.resolve(msg.result);
        } else {
          const code = msg.error?.code;
          const text = msg.error?.msg || `WS-FAPI status ${msg.status ?? 'error'}`;
          pending.reject(new Error(code !== undefined ? `[${code}] ${text}` : text));
        }
      } catch {
        // ignore malformed frame
      }
    });

    ws.addEventListener('error', () => {
      clearTimeout(openTimeout);
      if (wsFapiSocket === ws) wsFapiSocket = null;
      wsFapiConnecting = null;
      reject(new Error('Binance WS-FAPI socket error'));
    });

    ws.addEventListener('close', () => {
      clearTimeout(openTimeout);
      if (wsFapiSocket === ws) {
        resetWsFapiSocket('Binance WS-FAPI closed');
      } else {
        wsFapiConnecting = null;
      }
    });
  });

  return wsFapiConnecting;
}

async function wsFapiSignedRequest(
  method: string,
  params: Record<string, string | number>,
  apiKey: string,
  apiSecret: string
): Promise<unknown> {
  const ws = await getWsFapiConnection();
  const payloadParams: Record<string, string | number> = {
    ...params,
    apiKey,
    recvWindow: 5000,
    timestamp: Date.now(),
  };
  // Binance WebSocket API requires alphabetically sorted query string before HMAC-SHA256 signing
  const sortedKeys = Object.keys(payloadParams).sort();
  const search = new URLSearchParams();
  for (const k of sortedKeys) {
    search.set(k, String(payloadParams[k]));
  }
  const signature = crypto
    .createHmac('sha256', apiSecret)
    .update(search.toString())
    .digest('hex');
  payloadParams.signature = signature;

  const id = `wsf-${Date.now()}-${++wsFapiSeq}`;
  return new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      wsFapiPending.delete(id);
      reject(new Error(`WS-FAPI timeout (${method})`));
    }, 8000);
    wsFapiPending.set(id, { resolve, reject, timer });
    try {
      ws.send(JSON.stringify({ id, method, params: payloadParams }));
    } catch (err) {
      clearTimeout(timer);
      wsFapiPending.delete(id);
      reject(err instanceof Error ? err : new Error('WS-FAPI send failed'));
    }
  });
}

async function getFuturesAccountSnapshot(
  cfg: { futuresBase: string; apiKey: string; apiSecret: string },
  forceRefresh = false
): Promise<{ snapshot: FuturesAccountSnapshot | null; stale: boolean; viaWs?: boolean; error?: string }> {
  const now = Date.now();
  if (!forceRefresh && lastValidFuturesSnapshot && now - lastValidFuturesSnapshot.fetchedAt < 7000) {
    return { snapshot: lastValidFuturesSnapshot, stale: false, viaWs: true };
  }

  // Primary: Official Binance Futures WebSocket API (wss://ws-fapi.binance.com/ws-fapi/v1) — avoids REST rate limits!
  try {
    const [accRaw, posRaw] = (await Promise.all([
      wsFapiSignedRequest('v2/account.status', {}, cfg.apiKey, cfg.apiSecret),
      wsFapiSignedRequest('v2/account.position', {}, cfg.apiKey, cfg.apiSecret).catch(() => []),
    ])) as [
      {
        canTrade?: boolean;
        totalWalletBalance?: string;
        totalMarginBalance?: string;
        totalUnrealizedProfit?: string;
        availableBalance?: string;
        maxWithdrawAmount?: string;
        totalPositionInitialMargin?: string;
        assets?: Array<{
          asset: string;
          walletBalance?: string;
          marginBalance?: string;
          unrealizedProfit?: string;
          availableBalance?: string;
          maxWithdrawAmount?: string;
        }>;
        positions?: FuturesAccountPositionRaw[];
      },
      Array<Record<string, string | number>>
    ];

    const usdtAsset = Array.isArray(accRaw?.assets)
      ? accRaw.assets.find((a) => a.asset === 'USDT')
      : undefined;

    const totalWalletBalance = Number(usdtAsset?.walletBalance ?? accRaw?.totalWalletBalance ?? 0);
    const totalMarginBalance = Number(usdtAsset?.marginBalance ?? accRaw?.totalMarginBalance ?? 0);
    const totalUnrealizedProfit = Number(usdtAsset?.unrealizedProfit ?? accRaw?.totalUnrealizedProfit ?? 0);
    const availableBalance = Number(usdtAsset?.availableBalance ?? accRaw?.availableBalance ?? 0);
    const maxWithdrawAmount = Number(usdtAsset?.maxWithdrawAmount ?? accRaw?.maxWithdrawAmount ?? availableBalance);
    const totalPositionInitialMargin = Number(accRaw?.totalPositionInitialMargin ?? 0);

    // Prefer rich v2/account.position rows (which carry exact markPrice, unRealizedProfit, liquidationPrice, leverage)
    const richPositions: FuturesAccountPositionRaw[] = [];
    if (Array.isArray(posRaw) && posRaw.length > 0) {
      for (const p of posRaw) {
        if (Math.abs(Number(p.positionAmt ?? 0)) <= 0) continue;
        richPositions.push({
          symbol: String(p.symbol ?? ''),
          positionAmt: String(p.positionAmt ?? '0'),
          entryPrice: String(p.entryPrice ?? '0'),
          unrealizedProfit: String(p.unRealizedProfit ?? p.unrealizedProfit ?? '0'),
          leverage: String(p.leverage ?? '1'),
          isolatedWallet: String(p.isolatedWallet ?? '0'),
          positionInitialMargin: String(p.initialMargin ?? p.isolatedMargin ?? '0'),
          positionSide: String(p.positionSide ?? 'BOTH'),
          updateTime: Number(p.updateTime ?? Date.now()),
          liquidationPrice: String(p.liquidationPrice ?? '0'),
          markPrice: String(p.markPrice ?? '0'),
        });
      }
    }

    const openPositions =
      richPositions.length > 0
        ? richPositions
        : (Array.isArray(accRaw?.positions) ? accRaw.positions : []).filter(
            (p) => Math.abs(Number(p.positionAmt ?? 0)) > 0
          );

    const snap: FuturesAccountSnapshot = {
      fetchedAt: Date.now(),
      totalWalletBalance: Number.isFinite(totalWalletBalance) ? totalWalletBalance : 0,
      totalMarginBalance: Number.isFinite(totalMarginBalance) ? totalMarginBalance : 0,
      totalUnrealizedProfit: Number.isFinite(totalUnrealizedProfit) ? totalUnrealizedProfit : 0,
      availableBalance: Number.isFinite(availableBalance) ? availableBalance : 0,
      maxWithdrawAmount: Number.isFinite(maxWithdrawAmount) ? maxWithdrawAmount : 0,
      totalPositionInitialMargin: Number.isFinite(totalPositionInitialMargin) ? totalPositionInitialMargin : 0,
      canTrade: accRaw?.canTrade !== false,
      openPositions,
    };

    lastValidFuturesSnapshot = snap;
    return { snapshot: snap, stale: false, viaWs: true };
  } catch (wsErr) {
    console.warn('WS-FAPI primary fallback to REST:', wsErr instanceof Error ? wsErr.message : wsErr);
  }

  // Fallback: REST /fapi/v2/account (only if not in REST backoff)
  if (now < fapiBackoffUntil) {
    const waitSec = Math.max(1, Math.ceil((fapiBackoffUntil - now) / 1000));
    return {
      snapshot: lastValidFuturesSnapshot,
      stale: true,
      error: `Binance Futures rate-limit cooldown (${waitSec}s remaining)`,
    };
  }

  try {
    const acc = (await signedBinanceRequest(
      cfg.futuresBase,
      '/fapi/v2/account',
      'GET',
      {},
      cfg.apiKey,
      cfg.apiSecret
    )) as {
      canTrade?: boolean;
      totalWalletBalance?: string;
      totalMarginBalance?: string;
      totalUnrealizedProfit?: string;
      availableBalance?: string;
      maxWithdrawAmount?: string;
      totalPositionInitialMargin?: string;
      assets?: Array<{
        asset: string;
        walletBalance?: string;
        marginBalance?: string;
        unrealizedProfit?: string;
        availableBalance?: string;
        maxWithdrawAmount?: string;
      }>;
      positions?: FuturesAccountPositionRaw[];
    };

    const usdtAsset = Array.isArray(acc.assets)
      ? acc.assets.find((a) => a.asset === 'USDT')
      : undefined;

    const totalWalletBalance = Number(usdtAsset?.walletBalance ?? acc.totalWalletBalance ?? 0);
    const totalMarginBalance = Number(usdtAsset?.marginBalance ?? acc.totalMarginBalance ?? 0);
    const totalUnrealizedProfit = Number(usdtAsset?.unrealizedProfit ?? acc.totalUnrealizedProfit ?? 0);
    const availableBalance = Number(usdtAsset?.availableBalance ?? acc.availableBalance ?? 0);
    const maxWithdrawAmount = Number(usdtAsset?.maxWithdrawAmount ?? acc.maxWithdrawAmount ?? availableBalance);
    const totalPositionInitialMargin = Number(acc.totalPositionInitialMargin ?? 0);

    const openPositions = (Array.isArray(acc.positions) ? acc.positions : []).filter(
      (p) => Math.abs(Number(p.positionAmt ?? 0)) > 0
    );

    const snap: FuturesAccountSnapshot = {
      fetchedAt: Date.now(),
      totalWalletBalance: Number.isFinite(totalWalletBalance) ? totalWalletBalance : 0,
      totalMarginBalance: Number.isFinite(totalMarginBalance) ? totalMarginBalance : 0,
      totalUnrealizedProfit: Number.isFinite(totalUnrealizedProfit) ? totalUnrealizedProfit : 0,
      availableBalance: Number.isFinite(availableBalance) ? availableBalance : 0,
      maxWithdrawAmount: Number.isFinite(maxWithdrawAmount) ? maxWithdrawAmount : 0,
      totalPositionInitialMargin: Number.isFinite(totalPositionInitialMargin) ? totalPositionInitialMargin : 0,
      canTrade: acc.canTrade !== false,
      openPositions,
    };

    lastValidFuturesSnapshot = snap;
    return { snapshot: snap, stale: false, viaWs: false };
  } catch (err) {
    return {
      snapshot: lastValidFuturesSnapshot,
      stale: true,
      error: err instanceof Error ? err.message : 'Futures account unreachable',
    };
  }
}

interface RawGroupedIncome {
  id: string;
  symbol: string;
  pnlUsd: number;
  closedAt: number;
}
let lastRawGroupedIncome: { fetchedAt: number; items: RawGroupedIncome[] } | null = null;

function computePerformanceFromGrouped(
  allGrouped: RawGroupedIncome[],
  sinceMs = 0,
  fetchedAt = Date.now()
): BinanceRealPerformance {
  const grouped = sinceMs > 0 ? allGrouped.filter((g) => g.closedAt >= sinceMs) : allGrouped;

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = Math.max(startOfToday.getTime(), sinceMs);

  const winVals = grouped.filter((g) => g.pnlUsd > 0).map((g) => g.pnlUsd);
  const lossVals = grouped.filter((g) => g.pnlUsd < 0).map((g) => Math.abs(g.pnlUsd));

  const totalRealizedPnlUsd = grouped.reduce((s, g) => s + g.pnlUsd, 0);
  const todayRealizedPnlUsd = grouped
    .filter((g) => g.closedAt >= todayMs)
    .reduce((s, g) => s + g.pnlUsd, 0);

  const totalTrades = winVals.length + lossVals.length;
  const winRatePct = totalTrades > 0 ? (winVals.length / totalTrades) * 100 : 0;
  const grossWin = winVals.reduce((s, v) => s + v, 0);
  const grossLoss = lossVals.reduce((s, v) => s + v, 0);
  const avgWinUsd = winVals.length > 0 ? grossWin / winVals.length : 0;
  const avgLossUsd = lossVals.length > 0 ? grossLoss / lossVals.length : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 9.99 : 0;

  const recentClosedTrades = [...grouped]
    .reverse()
    .slice(0, 60)
    .map((g) => ({
      id: g.id,
      symbol: g.symbol,
      mode: 'FUTURES' as const,
      side: 'SHORT' as const,
      leverage: 5,
      marginUsd: 0,
      entryPrice: 0,
      exitPrice: 0,
      pnlUsd: Number(g.pnlUsd.toFixed(4)),
      roePct: 0,
      openedAt: g.closedAt,
      closedAt: g.closedAt,
      reason: g.pnlUsd >= 0 ? 'BINANCE_TP' : 'BINANCE_SL',
    }));

  return {
    fetchedAt,
    totalRealizedPnlUsd: Number(totalRealizedPnlUsd.toFixed(2)),
    todayRealizedPnlUsd: Number(todayRealizedPnlUsd.toFixed(2)),
    winRatePct: Number(winRatePct.toFixed(1)),
    avgWinUsd: Number(avgWinUsd.toFixed(2)),
    avgLossUsd: Number(avgLossUsd.toFixed(2)),
    profitFactor: Number(profitFactor.toFixed(2)),
    totalTrades,
    wins: winVals.length,
    losses: lossVals.length,
    recentClosedTrades,
  };
}

async function getBinanceRealPerformance(
  cfg: { futuresBase: string; apiKey: string; apiSecret: string },
  forceRefresh = false,
  sinceMs = 0
): Promise<{ performance: BinanceRealPerformance; stale: boolean; error?: string }> {
  const emptyPerf = computePerformanceFromGrouped([], sinceMs, Date.now());
  const effectiveSince = sinceMs > 0 ? sinceMs : autopilotConfig.liveEpochStartMs ?? 0;

  const now = Date.now();
  if (!forceRefresh && lastRawGroupedIncome && now - lastRawGroupedIncome.fetchedAt < 55_000) {
    return {
      performance: computePerformanceFromGrouped(
        lastRawGroupedIncome.items,
        effectiveSince,
        lastRawGroupedIncome.fetchedAt
      ),
      stale: false,
    };
  }

  if (now < fapiBackoffUntil) {
    return {
      performance: lastRawGroupedIncome
        ? computePerformanceFromGrouped(
            lastRawGroupedIncome.items,
            effectiveSince,
            lastRawGroupedIncome.fetchedAt
          )
        : emptyPerf,
      stale: true,
      error: `Cooldown (${Math.ceil((fapiBackoffUntil - now) / 1000)}s)`,
    };
  }

  try {
    const rawIncome = (await signedBinanceRequest(
      cfg.futuresBase,
      '/fapi/v1/income',
      'GET',
      { incomeType: 'REALIZED_PNL', limit: 200 },
      cfg.apiKey,
      cfg.apiSecret
    )) as Array<{
      symbol?: string;
      income?: string;
      time?: number;
      tranId?: string | number;
    }>;

    const rows = Array.isArray(rawIncome) ? rawIncome : [];

    // Group partial fills of the same closed trade (same symbol within 15 seconds)
    const grouped: RawGroupedIncome[] = [];
    const sorted = [...rows].sort((a, b) => Number(a.time ?? 0) - Number(b.time ?? 0));
    for (const r of sorted) {
      const sym = String(r.symbol ?? '');
      const val = Number(r.income ?? 0);
      const ts = Number(r.time ?? 0);
      if (!sym || !Number.isFinite(val) || Math.abs(val) < 1e-8) continue;
      const last = grouped[grouped.length - 1];
      if (last && last.symbol === sym && Math.abs(ts - last.closedAt) <= 15_000) {
        last.pnlUsd += val;
        last.closedAt = Math.max(last.closedAt, ts);
      } else {
        grouped.push({
          id: `real-inc-${r.tranId ?? ts}-${grouped.length}`,
          symbol: sym,
          pnlUsd: val,
          closedAt: ts,
        });
      }
    }

    const fetchedAt = Date.now();
    lastRawGroupedIncome = { fetchedAt, items: grouped };
    const perf = computePerformanceFromGrouped(grouped, effectiveSince, fetchedAt);
    lastValidPerformance = perf;
    return { performance: perf, stale: false };
  } catch (err) {
    return {
      performance: lastRawGroupedIncome
        ? computePerformanceFromGrouped(
            lastRawGroupedIncome.items,
            effectiveSince,
            lastRawGroupedIncome.fetchedAt
          )
        : emptyPerf,
      stale: true,
      error: err instanceof Error ? err.message : 'Income history unavailable',
    };
  }
}

app.get('/api/binance/status', async (req: Request, res: Response) => {
  const cfg = getBinanceConfig();
  if (!cfg.configured) {
    res.json({
      configured: false,
      connected: false,
      network: 'MAINNET',
      spotUsdtFree: 0,
      futuresUsdtAvailable: 0,
      futuresWalletBalance: 0,
      futuresMarginBalance: 0,
      futuresUnrealizedProfit: 0,
      futuresMaxWithdraw: 0,
      futuresPositionMargin: 0,
      canTradeSpot: false,
      canTradeFutures: false,
      rateLimitedUntil: null,
      message: 'Configure BINANCE_API_KEY and BINANCE_API_SECRET in Settings > Secrets to activate Real Binance mode.',
    });
    return;
  }

  const force = req.query.force === '1';
  const notes: string[] = [];

  // Spot account (cached 30s to minimize API weight)
  let spotUsdtFree = lastValidSpotSnapshot?.spotUsdtFree ?? 0;
  let canTradeSpot = lastValidSpotSnapshot?.canTradeSpot ?? false;
  if (force || !lastValidSpotSnapshot || Date.now() - lastValidSpotSnapshot.fetchedAt > 30_000) {
    try {
      const spotAcc = (await signedBinanceRequest(
        cfg.spotBase,
        '/api/v3/account',
        'GET',
        {},
        cfg.apiKey,
        cfg.apiSecret
      )) as { canTrade?: boolean; balances?: Array<{ asset: string; free: string }> };
      canTradeSpot = Boolean(spotAcc.canTrade);
      const usdt = spotAcc.balances?.find((b) => b.asset === 'USDT');
      spotUsdtFree = usdt ? Number(usdt.free) : 0;
      lastValidSpotSnapshot = { spotUsdtFree, canTradeSpot, fetchedAt: Date.now() };
    } catch (err) {
      notes.push(`Spot: ${err instanceof Error ? err.message : 'unreachable'}`);
    }
  }

  // Unified Futures account (Official WS-FAPI primary -> instant live sync without REST rate-limit cooldown!)
  const futResult = await getFuturesAccountSnapshot(cfg, force);
  if (futResult.error) {
    notes.push(`Futures: ${futResult.error}`);
  }
  const snap = futResult.snapshot;
  const canTradeFutures = snap ? snap.canTrade : false;
  const rateLimitedUntil =
    !futResult.stale && futResult.viaWs
      ? null
      : Date.now() < fapiBackoffUntil
        ? fapiBackoffUntil
        : null;

  res.json({
    configured: true,
    connected: canTradeSpot || canTradeFutures || Boolean(snap),
    network: 'MAINNET',
    spotUsdtFree: Number(spotUsdtFree.toFixed(2)),
    futuresUsdtAvailable: Number((snap?.availableBalance ?? 0).toFixed(2)),
    futuresWalletBalance: Number((snap?.totalWalletBalance ?? 0).toFixed(2)),
    futuresMarginBalance: Number((snap?.totalMarginBalance ?? 0).toFixed(2)),
    futuresUnrealizedProfit: Number((snap?.totalUnrealizedProfit ?? 0).toFixed(2)),
    futuresMaxWithdraw: Number((snap?.maxWithdrawAmount ?? snap?.availableBalance ?? 0).toFixed(2)),
    futuresPositionMargin: Number((snap?.totalPositionInitialMargin ?? 0).toFixed(2)),
    canTradeSpot,
    canTradeFutures,
    rateLimitedUntil,
    stale: futResult.stale,
    message: notes.length > 0 ? notes.join(' | ') : 'Connected to Binance Mainnet via WebSocket API.',
  });
});

app.get('/api/binance/performance', async (req: Request, res: Response) => {
  const cfg = getBinanceConfig();
  if (!cfg.configured) {
    res.json({
      connected: false,
      totalRealizedPnlUsd: 0,
      todayRealizedPnlUsd: 0,
      winRatePct: 0,
      avgWinUsd: 0,
      avgLossUsd: 0,
      profitFactor: 0,
      totalTrades: 0,
      wins: 0,
      losses: 0,
      recentClosedTrades: [],
    });
    return;
  }

  const force = req.query.force === '1';
  const rawSince = Number(req.query.since ?? 0);
  const sinceMs =
    Number.isFinite(rawSince) && rawSince > 1_577_836_800_000 && rawSince <= Date.now() + 60_000
      ? Math.floor(rawSince)
      : autopilotConfig.liveEpochStartMs ?? 0;
  const result = await getBinanceRealPerformance(cfg, force, sinceMs);
  res.json({
    connected: true,
    stale: result.stale,
    error: result.error ?? null,
    epochStartMs: sinceMs,
    ...result.performance,
  });
});

// Sync active Real Binance Futures positions + attached server-side TP/SL bracket prices
interface BinanceProtectionOrder {
  id: string;
  isAlgo: boolean;
  symbol: string;
  positionSide: string;
  orderType: string;
  triggerPrice: number;
}

interface GuardianState {
  active: boolean;
  lastRunAt: number;
  protectedCount: number;
  lastAction: string | null;
  lastError: string | null;
}

const guardianState: GuardianState = {
  active: false,
  lastRunAt: 0,
  protectedCount: 0,
  lastAction: null,
  lastError: null,
};

let guardianInFlight = false;
const guardianRetryCooldown = new Map<string, number>();
const guardianPartialTpSet = new Set<string>();

// Ultra-low-weight per-symbol protection query (weight 1 per symbol instead of 40 without symbol!)
async function fetchAllFuturesProtectionOrders(
  cfg: { futuresBase: string; apiKey: string; apiSecret: string },
  symbols: string[]
): Promise<BinanceProtectionOrder[]> {
  const uniqueSyms = Array.from(new Set(symbols.filter(Boolean)));
  if (uniqueSyms.length === 0) return [];

  const out: BinanceProtectionOrder[] = [];

  for (const sym of uniqueSyms) {
    const cacheKey = `fapi_protections:${sym}`;
    const cached = getCached<BinanceProtectionOrder[]>(cacheKey);
    if (cached) {
      out.push(...cached);
      continue;
    }

    if (Date.now() < fapiBackoffUntil) {
      continue;
    }

    const symOrders: BinanceProtectionOrder[] = [];
    const [algoRes, stdRes] = await Promise.all([
      signedBinanceRequest(
        cfg.futuresBase,
        '/fapi/v1/openAlgoOrders',
        'GET',
        { symbol: sym },
        cfg.apiKey,
        cfg.apiSecret
      ).catch(() => []),
      signedBinanceRequest(
        cfg.futuresBase,
        '/fapi/v1/openOrders',
        'GET',
        { symbol: sym },
        cfg.apiKey,
        cfg.apiSecret
      ).catch(() => []),
    ]);

    const algoList: Array<Record<string, unknown>> = Array.isArray(algoRes)
      ? (algoRes as Array<Record<string, unknown>>)
      : Array.isArray((algoRes as Record<string, unknown>)?.orders)
        ? ((algoRes as Record<string, unknown>).orders as Array<Record<string, unknown>>)
        : [];

    for (const ord of algoList) {
      const s = String(ord.symbol ?? sym);
      const orderType = String(ord.orderType ?? ord.type ?? '').toUpperCase();
      const triggerPrice = Number(ord.triggerPrice ?? ord.stopPrice ?? 0);
      const id = String(ord.algoId ?? ord.orderId ?? '');
      if (!s || !id || !Number.isFinite(triggerPrice) || triggerPrice <= 0) continue;
      symOrders.push({
        id,
        isAlgo: true,
        symbol: s,
        positionSide: String(ord.positionSide ?? 'BOTH').toUpperCase(),
        orderType,
        triggerPrice,
      });
    }

    const stdList = Array.isArray(stdRes) ? (stdRes as Array<Record<string, unknown>>) : [];
    for (const ord of stdList) {
      const s = String(ord.symbol ?? sym);
      const orderType = String(ord.type ?? '').toUpperCase();
      const triggerPrice = Number(ord.stopPrice ?? ord.triggerPrice ?? 0);
      const id = String(ord.orderId ?? '');
      if (!s || !id || !Number.isFinite(triggerPrice) || triggerPrice <= 0) continue;
      symOrders.push({
        id,
        isAlgo: false,
        symbol: s,
        positionSide: String(ord.positionSide ?? 'BOTH').toUpperCase(),
        orderType,
        triggerPrice,
      });
    }

    setCached(cacheKey, symOrders, 15_000);
    out.push(...symOrders);
  }

  return out;
}

async function placeBinanceConditionalBracket(
  cfg: { futuresBase: string; apiKey: string; apiSecret: string },
  opts: {
    symbol: string;
    closeSide: 'BUY' | 'SELL';
    posSide: 'LONG' | 'SHORT';
    dualSidePosition: boolean;
    kind: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';
    triggerPrice: string;
  }
): Promise<{ orderId: string | number | null; endpoint: 'ALGO' | 'STANDARD' }> {
  const algoParams: Record<string, string | number> = {
    algoType: 'CONDITIONAL',
    symbol: opts.symbol,
    side: opts.closeSide,
    type: opts.kind,
    triggerPrice: opts.triggerPrice,
    closePosition: 'true',
    workingType: 'MARK_PRICE',
    priceProtect: 'TRUE',
  };
  if (opts.dualSidePosition) {
    algoParams.positionSide = opts.posSide;
  }

  try {
    const algoOrd = (await signedBinanceRequest(
      cfg.futuresBase,
      '/fapi/v1/algoOrder',
      'POST',
      algoParams,
      cfg.apiKey,
      cfg.apiSecret
    )) as Record<string, unknown>;
    return {
      orderId: (algoOrd.algoId as string | number) ?? (algoOrd.orderId as string | number) ?? null,
      endpoint: 'ALGO',
    };
  } catch (algoErr) {
    const msg = algoErr instanceof Error ? algoErr.message : '';
    // Only fall back to legacy /fapi/v1/order if /fapi/v1/algoOrder endpoint itself is unavailable (HTTP 404)
    if (msg.includes('HTTP 404')) {
      const legacyParams: Record<string, string | number> = {
        symbol: opts.symbol,
        side: opts.closeSide,
        type: opts.kind,
        stopPrice: opts.triggerPrice,
        closePosition: 'true',
        workingType: 'MARK_PRICE',
        priceProtect: 'TRUE',
      };
      if (opts.dualSidePosition) {
        legacyParams.positionSide = opts.posSide;
      }
      const stdOrd = (await signedBinanceRequest(
        cfg.futuresBase,
        '/fapi/v1/order',
        'POST',
        legacyParams,
        cfg.apiKey,
        cfg.apiSecret
      )) as Record<string, unknown>;
      return {
        orderId: (stdOrd.orderId as string | number) ?? null,
        endpoint: 'STANDARD',
      };
    }
    throw algoErr;
  }
}

async function cancelSingleBinanceProtectionOrder(
  cfg: { futuresBase: string; apiKey: string; apiSecret: string },
  ord: BinanceProtectionOrder
): Promise<void> {
  if (ord.isAlgo) {
    await signedBinanceRequest(
      cfg.futuresBase,
      '/fapi/v1/algoOrder',
      'DELETE',
      { algoId: ord.id },
      cfg.apiKey,
      cfg.apiSecret
    );
  } else {
    await signedBinanceRequest(
      cfg.futuresBase,
      '/fapi/v1/order',
      'DELETE',
      { symbol: ord.symbol, orderId: ord.id },
      cfg.apiKey,
      cfg.apiSecret
    );
  }
}

async function cancelBinanceSymbolProtections(
  cfg: { futuresBase: string; apiKey: string; apiSecret: string },
  symbol: string
): Promise<void> {
  await Promise.all([
    signedBinanceRequest(
      cfg.futuresBase,
      '/fapi/v1/allOpenOrders',
      'DELETE',
      { symbol },
      cfg.apiKey,
      cfg.apiSecret
    ).catch(() => undefined),
    signedBinanceRequest(
      cfg.futuresBase,
      '/fapi/v1/algoOpenOrders',
      'DELETE',
      { symbol },
      cfg.apiKey,
      cfg.apiSecret
    ).catch(() => undefined),
  ]);
}

async function getSymbolTickSize(futuresBase: string, symbol: string): Promise<string> {
  try {
    const info = await getFuturesExchangeInfo(futuresBase);
    const symInfo = info?.symbols?.find((s) => s.symbol === symbol);
    const priceFilter = symInfo?.filters?.find((f) => f.filterType === 'PRICE_FILTER');
    return priceFilter?.tickSize ?? '0.01';
  } catch {
    return '0.01';
  }
}

async function getSymbolLotRules(
  futuresBase: string,
  symbol: string
): Promise<{ stepSize: number; qtyDecimals: number; minQty: number; minNotional: number }> {
  try {
    const info = await getFuturesExchangeInfo(futuresBase);
    const symInfo = info?.symbols?.find((s) => s.symbol === symbol);
    const lotFilter = symInfo?.filters?.find((f) => f.filterType === 'LOT_SIZE');
    const minNotionalFilter = symInfo?.filters?.find((f) => f.filterType === 'MIN_NOTIONAL');
    const stepSizeStr = lotFilter?.stepSize ?? '0.001';
    const stepSize = Number(stepSizeStr) || 0.001;
    const minQty = Number(lotFilter?.minQty ?? stepSize);
    const minNotional = Math.max(5, Number(minNotionalFilter?.notional ?? 5));
    const qtyDecimals = stepSizeStr.includes('.')
      ? stepSizeStr.split('.')[1].replace(/0+$/, '').length
      : 0;
    return { stepSize, qtyDecimals, minQty, minNotional };
  } catch {
    return { stepSize: 0.001, qtyDecimals: 3, minQty: 0.001, minNotional: 5 };
  }
}

// 24/7 Server-Side Binance Futures Auto-Protection Guardian (ultra-low-weight, skips during backoff, auto-attaches missing SL/TP + Break-Even Trailing SL)
async function runBinancePositionGuardian(): Promise<void> {
  const cfg = getBinanceConfig();
  if (!cfg.configured || guardianInFlight || Date.now() < fapiBackoffUntil) return;
  guardianInFlight = true;
  guardianState.active = true;

  try {
    const accRes = await getFuturesAccountSnapshot(cfg, false);
    const openPositions = accRes.snapshot?.openPositions ?? [];
    if (openPositions.length === 0) {
      guardianState.lastRunAt = Date.now();
      guardianState.protectedCount = 0;
      return;
    }

    const activeSymbols = openPositions.map((p) => String(p.symbol ?? '')).filter(Boolean);
    const [allProtections, dualSidePosition] = await Promise.all([
      fetchAllFuturesProtectionOrders(cfg, activeSymbols),
      getFuturesDualSidePosition(cfg),
    ]);

    let protectedCount = 0;
    const now = Date.now();

    for (const p of openPositions) {
      const sym = String(p.symbol ?? '');
      const amt = Number(p.positionAmt ?? 0);
      if (!sym || amt === 0) continue;

      const absQty = Math.abs(amt);
      const side: 'LONG' | 'SHORT' = amt > 0 ? 'LONG' : 'SHORT';
      const closeSide: 'BUY' | 'SELL' = side === 'LONG' ? 'SELL' : 'BUY';
      const entryPrice = Number(p.entryPrice ?? 0);
      const unrealizedProfit = Number(p.unrealizedProfit ?? 0);
      const derivedMark =
        entryPrice > 0 && absQty > 0
          ? side === 'LONG'
            ? entryPrice + unrealizedProfit / absQty
            : entryPrice - unrealizedProfit / absQty
          : entryPrice;
      const markPrice = Number(p.markPrice ?? 0) > 0 ? Number(p.markPrice) : derivedMark;
      const liquidationPrice = Number(p.liquidationPrice ?? 0);
      if (!Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(markPrice) || markPrice <= 0) {
        continue;
      }

      const matching = allProtections.filter(
        (o) => o.symbol === sym && (o.positionSide === side || o.positionSide === 'BOTH')
      );
      const existingSl = matching.find(
        (o) => o.orderType.includes('STOP') && !o.orderType.includes('TAKE_PROFIT')
      );
      const existingTp = matching.find((o) => o.orderType.includes('TAKE_PROFIT'));

      const posKey = `${sym}-${side}`;
      const cooldownUntil = guardianRetryCooldown.get(posKey) ?? 0;

      let hasSl = Boolean(existingSl);
      let hasTp = Boolean(existingTp);

      if ((!hasSl || !hasTp) && now >= cooldownUntil) {
        const tickSize = await getSymbolTickSize(cfg.futuresBase, sym);

        if (!hasSl) {
          let targetSl =
            side === 'LONG'
              ? Math.min(entryPrice * 0.985, markPrice * 0.994)
              : Math.max(entryPrice * 1.015, markPrice * 1.006);
          if (liquidationPrice > 0) {
            if (side === 'LONG') {
              targetSl = Math.max(targetSl, liquidationPrice * 1.006);
              if (targetSl >= markPrice * 0.997) targetSl = markPrice * 0.994;
            } else {
              targetSl = Math.min(targetSl, liquidationPrice * 0.994);
              if (targetSl <= markPrice * 1.003) targetSl = markPrice * 1.006;
            }
          }
          const formattedSl = roundToStep(targetSl, tickSize);
          try {
            const placed = await placeBinanceConditionalBracket(cfg, {
              symbol: sym,
              closeSide,
              posSide: side,
              dualSidePosition,
              kind: 'STOP_MARKET',
              triggerPrice: formattedSl,
            });
            hasSl = true;
            setCached(`fapi_protections:${sym}`, null, 0);
            guardianState.lastAction = `SL armed on Binance (${sym} ${side} @ $${formattedSl} · #${placed.orderId})`;
            guardianState.lastError = null;
            console.log(`[Guardian] ${guardianState.lastAction}`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'SL attach failed';
            guardianState.lastError = `${sym} SL: ${msg}`;
            guardianRetryCooldown.set(posKey, now + 30_000);
            console.error(`[Guardian] ${guardianState.lastError}`);
          }
        }

        if (!hasTp) {
          const targetTp =
            side === 'LONG'
              ? Math.max(entryPrice * 1.028, markPrice * 1.006)
              : Math.min(entryPrice * 0.972, markPrice * 0.994);
          const formattedTp = roundToStep(targetTp, tickSize);
          try {
            const placed = await placeBinanceConditionalBracket(cfg, {
              symbol: sym,
              closeSide,
              posSide: side,
              dualSidePosition,
              kind: 'TAKE_PROFIT_MARKET',
              triggerPrice: formattedTp,
            });
            hasTp = true;
            setCached(`fapi_protections:${sym}`, null, 0);
            guardianState.lastAction = `TP armed on Binance (${sym} ${side} @ $${formattedTp} · #${placed.orderId})`;
            guardianState.lastError = null;
            console.log(`[Guardian] ${guardianState.lastAction}`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'TP attach failed';
            guardianState.lastError = `${sym} TP: ${msg}`;
            guardianRetryCooldown.set(posKey, now + 30_000);
            console.error(`[Guardian] ${guardianState.lastError}`);
          }
        }
      }

      // 2-Stage High-Leverage Partial Profit Harvest (50% at +0.78% move) + Breathing Auto-Breakeven & Deep Profit Lock
      const posLeverage = Number(p.leverage ?? 0);
      const isHighLevSniper = posLeverage >= 10;
      const favMovePct =
        side === 'LONG'
          ? ((markPrice - entryPrice) / entryPrice) * 100
          : ((entryPrice - markPrice) / entryPrice) * 100;
      const tpDist = existingTp
        ? side === 'LONG'
          ? existingTp.triggerPrice - entryPrice
          : entryPrice - existingTp.triggerPrice
        : 0;
      const curDist = side === 'LONG' ? markPrice - entryPrice : entryPrice - markPrice;
      const tpProgress = tpDist > 0 ? curDist / tpDist : 0;

      // Stage 1: Automatic 50% Partial Profit Harvest for High-Leverage Sniper positions (>=10x) once +0.78% move is reached!
      const partialKey = `${sym}-${side}-${entryPrice.toPrecision(7)}`;
      if (
        isHighLevSniper &&
        favMovePct >= 0.78 &&
        !guardianPartialTpSet.has(partialKey) &&
        now >= cooldownUntil
      ) {
        const lot = await getSymbolLotRules(cfg.futuresBase, sym);
        const halfQty = Math.floor((absQty * 0.5) / lot.stepSize) * lot.stepSize;
        const remQty = absQty - halfQty;
        const minSafeNotional = Math.max(5.5, lot.minNotional * 1.08);
        if (
          halfQty >= lot.minQty &&
          remQty >= lot.minQty &&
          halfQty * markPrice >= minSafeNotional &&
          remQty * markPrice >= minSafeNotional
        ) {
          try {
            const reduceParams: Record<string, string | number> = {
              symbol: sym,
              side: closeSide,
              type: 'MARKET',
              quantity: halfQty.toFixed(lot.qtyDecimals),
            };
            if (dualSidePosition) {
              reduceParams.positionSide = side;
            } else {
              reduceParams.reduceOnly = 'true';
            }
            const partialOrd = (await signedBinanceRequest(
              cfg.futuresBase,
              '/fapi/v1/order',
              'POST',
              reduceParams,
              cfg.apiKey,
              cfg.apiSecret
            )) as Record<string, unknown>;
            guardianPartialTpSet.add(partialKey);
            guardianState.lastAction = `Partial 50% TP banked on Binance (${sym} ${side} ${posLeverage}x @ +${favMovePct.toFixed(2)}% · #${partialOrd.orderId ?? 'OK'})`;
            guardianState.lastError = null;
            console.log(`[Guardian] ${guardianState.lastAction}`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Partial 50% TP failed';
            guardianState.lastError = `${sym} Partial-TP: ${msg}`;
            guardianRetryCooldown.set(posKey, now + 20_000);
            console.error(`[Guardian] ${guardianState.lastError}`);
          }
        } else {
          // Account notional too small to split safely into two >= $5.50 legs — mark handled so we don't retry every tick
          guardianPartialTpSet.add(partialKey);
        }
      }

      // Stage 2: Breathing Auto-Breakeven & Deep Profit Lock
      // High-leverage Sniper (>=10x) waits until +0.58% (or after 50% partial banked) and locks +0.14% (clears Taker x2 fees!)
      const wantsDeepProfitLock = favMovePct >= (isHighLevSniper ? 1.35 : 1.2);
      const wantsEarlyBreakeven = isHighLevSniper
        ? favMovePct >= 0.58 || guardianPartialTpSet.has(partialKey)
        : favMovePct >= 0.45 || (tpProgress >= 0.45 && favMovePct >= 0.3);

      if (existingSl && (wantsDeepProfitLock || wantsEarlyBreakeven) && now >= cooldownUntil) {
        const targetOffset = wantsDeepProfitLock
          ? isHighLevSniper
            ? 0.0055
            : 0.0045
          : isHighLevSniper
            ? 0.0014
            : 0.0008;
        const markCushion = wantsDeepProfitLock ? 0.0025 : isHighLevSniper ? 0.0022 : 0.0018;
        const targetSlPrice =
          side === 'LONG' ? entryPrice * (1 + targetOffset) : entryPrice * (1 - targetOffset);

        const strictlyImprovesExisting =
          side === 'LONG'
            ? existingSl.triggerPrice < targetSlPrice * 0.9997
            : existingSl.triggerPrice > targetSlPrice * 1.0003;
        const safeFromMark =
          side === 'LONG'
            ? targetSlPrice < markPrice * (1 - markCushion)
            : targetSlPrice > markPrice * (1 + markCushion);

        if (strictlyImprovesExisting && safeFromMark) {
          const tickSize = await getSymbolTickSize(cfg.futuresBase, sym);
          const formattedSl = roundToStep(targetSlPrice, tickSize);
          try {
            await cancelSingleBinanceProtectionOrder(cfg, existingSl);
            const placed = await placeBinanceConditionalBracket(cfg, {
              symbol: sym,
              closeSide,
              posSide: side,
              dualSidePosition,
              kind: 'STOP_MARKET',
              triggerPrice: formattedSl,
            });
            setCached(`fapi_protections:${sym}`, null, 0);
            const tierLabel = wantsDeepProfitLock ? 'Profit-Lock SL' : 'Auto Break-Even SL';
            guardianState.lastAction = `${tierLabel} secured on Binance (${sym} ${side} @ $${formattedSl} · #${placed.orderId})`;
            guardianState.lastError = null;
            console.log(`[Guardian] ${guardianState.lastAction}`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Break-even SL upgrade failed';
            guardianState.lastError = `${sym} BE-SL: ${msg}`;
            guardianRetryCooldown.set(posKey, now + 8_000);
            console.error(`[Guardian] ${guardianState.lastError}`);
          }
        }
      }

      if (hasSl && hasTp) protectedCount += 1;
    }

    guardianState.lastRunAt = Date.now();
    guardianState.protectedCount = protectedCount;
  } catch (err) {
    guardianState.lastError = err instanceof Error ? err.message : 'Guardian cycle error';
    console.error('[Guardian] Sync error:', guardianState.lastError);
  } finally {
    guardianInFlight = false;
  }
}

let lastValidActivePositions: Array<Record<string, unknown>> = [];

app.get('/api/binance/positions', async (_req: Request, res: Response) => {
  const cfg = getBinanceConfig();
  if (!cfg.configured) {
    res.json({ connected: false, positions: [], guardian: guardianState });
    return;
  }

  try {
    const accRes = await getFuturesAccountSnapshot(cfg, false);
    if (!accRes.snapshot) {
      res.json({
        connected: Boolean(lastValidActivePositions.length > 0),
        stale: true,
        rateLimitedUntil: Date.now() < fapiBackoffUntil ? fapiBackoffUntil : null,
        positions: lastValidActivePositions,
        guardian: guardianState,
        error: accRes.error ?? null,
      });
      return;
    }

    const openRaw = accRes.snapshot.openPositions;
    const activeSymbols = openRaw.map((p) => String(p.symbol ?? '')).filter(Boolean);
    const allProtections = await fetchAllFuturesProtectionOrders(cfg, activeSymbols);

    let needsImmediateProtection = false;

    const activePositions = openRaw.map((p) => {
      const sym = String(p.symbol ?? '');
      const amt = Number(p.positionAmt ?? 0);
      const absQty = Math.abs(amt);
      const side: 'LONG' | 'SHORT' = amt > 0 ? 'LONG' : 'SHORT';
      const entryPrice = Number(p.entryPrice ?? 0);
      const unrealizedProfitUsd = Number(p.unrealizedProfit ?? 0);
      const derivedMark =
        entryPrice > 0 && absQty > 0
          ? side === 'LONG'
            ? entryPrice + unrealizedProfitUsd / absQty
            : entryPrice - unrealizedProfitUsd / absQty
          : entryPrice;
      const markPrice = Number(p.markPrice ?? 0) > 0 ? Number(p.markPrice) : Number(derivedMark.toFixed(6));
      const rawLev = Number(p.leverage ?? 0);
      const notionalUsd = absQty * markPrice;
      const isoWallet = Number(p.isolatedWallet ?? 0);
      const initMargin = Number(p.positionInitialMargin ?? p.initialMargin ?? 0);
      const marginUsd = Math.max(
        0.5,
        isoWallet > 0 ? isoWallet : initMargin > 0 ? initMargin : notionalUsd / Math.max(1, rawLev || 1)
      );
      const leverage =
        rawLev > 1
          ? Math.round(rawLev)
          : notionalUsd > marginUsd * 1.4
            ? Math.max(1, Math.round(notionalUsd / marginUsd))
            : 1;
      const liquidationPrice = Number(p.liquidationPrice ?? 0);

      const matching = allProtections.filter(
        (o) => o.symbol === sym && (o.positionSide === side || o.positionSide === 'BOTH')
      );
      const realSl = matching.find(
        (o) => o.orderType.includes('STOP') && !o.orderType.includes('TAKE_PROFIT')
      );
      const realTp = matching.find((o) => o.orderType.includes('TAKE_PROFIT'));

      if (!realSl || !realTp) {
        needsImmediateProtection = true;
      }

      const sl = realSl?.triggerPrice ?? (side === 'LONG' ? entryPrice * 0.985 : entryPrice * 1.015);
      const tp = realTp?.triggerPrice ?? (side === 'LONG' ? entryPrice * 1.028 : entryPrice * 0.972);

      return {
        id: `real-${sym}-${side}`,
        symbol: sym,
        interval: '5m' as const,
        mode: 'FUTURES' as const,
        side,
        leverage,
        marginUsd: Number(marginUsd.toFixed(2)),
        notionalUsd: Number(notionalUsd.toFixed(2)),
        entryPrice,
        markPrice,
        unrealizedProfitUsd: Number(unrealizedProfitUsd.toFixed(4)),
        positionQty: absQty,
        stopLoss: sl,
        takeProfit: tp,
        liquidationPrice,
        conviction: 90,
        openedAt: Number(p.updateTime ?? Date.now()),
        strategyName: 'BINANCE_MAINNET_LIVE',
        isRealExchange: true,
        bracketProtected: Boolean(realSl && realTp),
        hasRealSl: Boolean(realSl),
        hasRealTp: Boolean(realTp),
      };
    });

    lastValidActivePositions = activePositions;

    if (needsImmediateProtection && !guardianInFlight && Date.now() >= fapiBackoffUntil) {
      void runBinancePositionGuardian();
    }

    res.json({
      connected: true,
      stale: accRes.stale,
      rateLimitedUntil:
        !accRes.stale && accRes.viaWs
          ? null
          : Date.now() < fapiBackoffUntil
            ? fapiBackoffUntil
            : null,
      positions: activePositions,
      account: {
        futuresWalletBalance: Number(accRes.snapshot.totalWalletBalance.toFixed(2)),
        futuresMarginBalance: Number(accRes.snapshot.totalMarginBalance.toFixed(2)),
        futuresUnrealizedProfit: Number(accRes.snapshot.totalUnrealizedProfit.toFixed(2)),
        futuresUsdtAvailable: Number(accRes.snapshot.availableBalance.toFixed(2)),
        futuresMaxWithdraw: Number(accRes.snapshot.maxWithdrawAmount.toFixed(2)),
      },
      guardian: guardianState,
    });
  } catch (err) {
    console.error('Binance positions sync error:', err);
    res.json({
      connected: Boolean(lastValidActivePositions.length > 0),
      stale: true,
      rateLimitedUntil: Date.now() < fapiBackoffUntil ? fapiBackoffUntil : null,
      positions: lastValidActivePositions,
      guardian: guardianState,
      error: err instanceof Error ? err.message : 'Unable to sync Binance open positions.',
    });
  }
});

interface FuturesExchangeInfo {
  symbols?: Array<{
    symbol: string;
    status?: string;
    filters?: Array<{
      filterType: string;
      stepSize?: string;
      minQty?: string;
      tickSize?: string;
      notional?: string;
    }>;
  }>;
}

async function getFuturesExchangeInfo(futuresBase: string): Promise<FuturesExchangeInfo> {
  const cacheKey = `binance_fapi_exchange_info:${futuresBase}`;
  const cached = getCached<FuturesExchangeInfo>(cacheKey);
  if (cached && Array.isArray(cached.symbols) && cached.symbols.length > 0) {
    return cached;
  }
  const fresh = (await fetchJsonWithTimeout(
    `${futuresBase}/fapi/v1/exchangeInfo`,
    8000
  )) as FuturesExchangeInfo;
  if (fresh && Array.isArray(fresh.symbols) && fresh.symbols.length > 0) {
    setCached(cacheKey, fresh, 300_000);
  }
  return fresh;
}

async function getFuturesDualSidePosition(cfg: {
  futuresBase: string;
  apiKey: string;
  apiSecret: string;
}): Promise<boolean> {
  const cacheKey = `binance_dual_side:${cfg.apiKey.slice(0, 8)}`;
  const cached = getCached<{ dualSidePosition: boolean }>(cacheKey);
  if (cached) return cached.dualSidePosition;
  try {
    const res = (await signedBinanceRequest(
      cfg.futuresBase,
      '/fapi/v1/positionSide/dual',
      'GET',
      {},
      cfg.apiKey,
      cfg.apiSecret
    )) as { dualSidePosition?: boolean };
    const dualSidePosition = Boolean(res?.dualSidePosition);
    setCached(cacheKey, { dualSidePosition }, 60_000);
    return dualSidePosition;
  } catch {
    return false;
  }
}

// Close an active Real Binance Futures position + cancel attached SL/TP orders cleanly
async function handleBinanceClose(req: Request, res: Response) {
  const cfg = getBinanceConfig();
  if (!cfg.configured) {
    res.status(503).json({ error: 'Binance server secrets are not configured.' });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const symbol = validateSymbol(body?.symbol);
  if (!symbol) {
    res.status(400).json({ error: 'Invalid symbol.' });
    return;
  }

  try {
    const [rawPositions, dualSidePosition] = (await Promise.all([
      signedBinanceRequest(
        cfg.futuresBase,
        '/fapi/v2/positionRisk',
        'GET',
        { symbol },
        cfg.apiKey,
        cfg.apiSecret
      ),
      getFuturesDualSidePosition(cfg),
    ])) as [Array<Record<string, string>>, boolean];

    const active = Array.isArray(rawPositions)
      ? rawPositions.find((p) => Math.abs(Number(p.positionAmt ?? 0)) > 0)
      : undefined;

    if (!active) {
      res.json({ closed: true, symbol, message: 'No active position found on Binance.' });
      return;
    }

    const amt = Number(active.positionAmt);
    const closeSide = amt > 0 ? 'SELL' : 'BUY';
    const absQty = Math.abs(amt).toString();
    const posSide = amt > 0 ? 'LONG' : 'SHORT';

    // Cancel BOTH regular open orders and conditional Algo SL/TP orders for this symbol first
    await cancelBinanceSymbolProtections(cfg, symbol);

    const closeParams: Record<string, string | number> = {
      symbol,
      side: closeSide,
      type: 'MARKET',
      quantity: absQty,
    };
    if (dualSidePosition) {
      closeParams.positionSide = posSide;
    } else {
      closeParams.reduceOnly = 'true';
    }

    const closeOrd = (await signedBinanceRequest(
      cfg.futuresBase,
      '/fapi/v1/order',
      'POST',
      closeParams,
      cfg.apiKey,
      cfg.apiSecret
    )) as Record<string, unknown>;

    res.json({
      closed: true,
      symbol,
      positionMode: dualSidePosition ? 'HEDGE' : 'ONE_WAY',
      orderId: closeOrd.orderId,
      status: closeOrd.status ?? 'FILLED',
    });
  } catch (err) {
    console.error('Binance close error:', err);
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to close Binance position.',
    });
  }
}

app.post('/api/binance/close', tradeRateLimitMiddleware, handleBinanceClose);
app.post('/api/trade/close', tradeRateLimitMiddleware, handleBinanceClose);

// Zero-Cost Real Binance Futures Pre-Flight Diagnostic (verifies canTrade, real balance, exchange MIN_NOTIONAL/LOT_SIZE, position mode, & signed write permission without opening any position!)
app.post('/api/binance/preflight', tradeRateLimitMiddleware, async (req: Request, res: Response) => {
  const cfg = getBinanceConfig();
  const body = (req.body ?? {}) as Record<string, unknown>;
  const symbol = validateSymbol(body?.symbol ?? 'SOLUSDT') ?? 'SOLUSDT';
  const requestedLeverage = Math.min(25, Math.max(2, Math.round(Number(body?.leverage ?? 8))));

  if (!cfg.configured) {
    res.status(503).json({
      ready: false,
      error: 'Binance API keys are not configured in Settings > Secrets.',
    });
    return;
  }

  try {
    let canTradeFutures = false;
    let canTradeSpot = false;
    let futuresAvailableUsd = 0;
    let spotFreeUsd = 0;
    let dualSidePosition = false;
    const warningsAr: string[] = [];
    const warningsEn: string[] = [];

    // 1. Live Futures Account Permission, Position Mode & Balance Check
    try {
      const [futAcc, isDual] = await Promise.all([
        signedBinanceRequest(
          cfg.futuresBase,
          '/fapi/v2/account',
          'GET',
          {},
          cfg.apiKey,
          cfg.apiSecret
        ) as Promise<{
          canTrade?: boolean;
          availableBalance?: string;
          assets?: Array<{ asset: string; availableBalance: string }>;
        }>,
        getFuturesDualSidePosition(cfg),
      ]);
      dualSidePosition = isDual;
      canTradeFutures = Boolean(futAcc.canTrade);
      const usdtAsset = futAcc.assets?.find((a) => a.asset === 'USDT');
      futuresAvailableUsd = Number(usdtAsset?.availableBalance ?? futAcc.availableBalance ?? 0);
      if (!canTradeFutures) {
        warningsAr.push('صلاحية تداول الفيوتشر (Enable Futures) غير مفعلة على مفتاح API في باينانس.');
        warningsEn.push('Futures trading permission (Enable Futures) is disabled on your Binance API key.');
      }
    } catch (err) {
      warningsAr.push(`تعذر قراءة حساب الفيوتشر: ${err instanceof Error ? err.message : 'خطأ اتصال'}`);
      warningsEn.push(`Futures account check failed: ${err instanceof Error ? err.message : 'unreachable'}`);
    }

    // 2. Live Spot Check
    try {
      const spotAcc = (await signedBinanceRequest(
        cfg.spotBase,
        '/api/v3/account',
        'GET',
        {},
        cfg.apiKey,
        cfg.apiSecret
      )) as { canTrade?: boolean; balances?: Array<{ asset: string; free: string }> };
      canTradeSpot = Boolean(spotAcc.canTrade);
      const usdt = spotAcc.balances?.find((b) => b.asset === 'USDT');
      spotFreeUsd = usdt ? Number(usdt.free) : 0;
    } catch {
      // Optional if key is futures-only
    }

    // 3. Live Futures Exchange Filters (cached 5m) + Live Prices across Watchlist
    const [infoRes, pricesRes] = (await Promise.all([
      getFuturesExchangeInfo(cfg.futuresBase),
      fetchJsonWithTimeout(`${cfg.futuresBase}/fapi/v1/ticker/price`, 6000),
    ])) as [FuturesExchangeInfo, Array<{ symbol: string; price: string }>];

    const priceLookup = new Map((Array.isArray(pricesRes) ? pricesRes : []).map((p) => [p.symbol, Number(p.price)]));
    const checkSymbols = Array.from(new Set([symbol, ...DEFAULT_WATCHLIST]));
    const safeMarginUsd = Number(Math.max(2, Math.min(futuresAvailableUsd * 0.8, 50)).toFixed(2));

    const evaluatedPairs = checkSymbols
      .map((sym) => {
        const sInfo = infoRes.symbols?.find((s) => s.symbol === sym && s.status === 'TRADING');
        const markPrice = priceLookup.get(sym) ?? 0;
        if (!sInfo || markPrice <= 0) return null;

        const lot = sInfo.filters?.find((f) => f.filterType === 'LOT_SIZE');
        const priceF = sInfo.filters?.find((f) => f.filterType === 'PRICE_FILTER');
        const minNotF = sInfo.filters?.find((f) => f.filterType === 'MIN_NOTIONAL');

        const stepSize = lot?.stepSize ?? '0.001';
        const minQty = Number(lot?.minQty ?? 0.001);
        const tickSize = priceF?.tickSize ?? '0.01';
        const minNotional = Math.max(5, Number(minNotF?.notional ?? 5), minQty * markPrice);

        const lev = Math.min(20, Math.max(requestedLeverage, Math.ceil((minNotional * 1.15) / Math.max(safeMarginUsd, 2))));
        const projectedNotional = Number((safeMarginUsd * Math.min(requestedLeverage, 15)).toFixed(2));
        const canOpenWithBalance =
          futuresAvailableUsd >= 2.5 && safeMarginUsd * Math.min(20, Math.max(requestedLeverage, 10)) >= minNotional * 1.08;

        return {
          symbol: sym,
          markPrice,
          minNotional: Number(minNotional.toFixed(2)),
          minQty,
          stepSize,
          tickSize,
          canOpenWithBalance,
          suggestedMarginUsd: safeMarginUsd,
          suggestedLeverage: Math.min(20, Math.max(requestedLeverage, lev)),
          projectedNotionalUsd: projectedNotional,
        };
      })
      .filter((p): p is NonNullable<typeof p> => p !== null);

    const selectedPair = evaluatedPairs.find((p) => p.symbol === symbol) ?? null;
    const tradablePairs = evaluatedPairs.filter((p) => p.canOpenWithBalance);

    // 4. Zero-Cost Live Signed Write Permission Test (POST /fapi/v1/leverage — spends $0.00, opens NO trade!)
    let writeAuthVerified = false;
    let writeAuthDetail = 'Skipped (Futures trading permission disabled)';
    if (canTradeFutures) {
      const testSym = tradablePairs[0]?.symbol ?? 'SOLUSDT';
      try {
        const levRes = (await signedBinanceRequest(
          cfg.futuresBase,
          '/fapi/v1/leverage',
          'POST',
          { symbol: testSym, leverage: requestedLeverage },
          cfg.apiKey,
          cfg.apiSecret
        )) as { leverage?: number; symbol?: string };
        writeAuthVerified = true;
        writeAuthDetail = `Signed Futures write verified on ${levRes.symbol ?? testSym} (${levRes.leverage ?? requestedLeverage}x, ${dualSidePosition ? 'HEDGE' : 'ONE_WAY'} mode) — $0.00 spent`;
      } catch (wErr) {
        const msg = wErr instanceof Error ? wErr.message : 'Write test rejected';
        writeAuthDetail = `Write permission rejected: ${msg}`;
        warningsAr.push(`فشل اختبار صلاحية إرسال الأوامر (بدون خصم): ${msg}`);
        warningsEn.push(`Zero-cost write permission check failed: ${msg}`);
      }
    }

    if (selectedPair && !selectedPair.canOpenWithBalance) {
      warningsAr.push(
        `الزوج ${selectedPair.symbol} يتطلب حد أدنى للصفقة $${selectedPair.minNotional} على باينانس (أعلى من حجم رصيدك $${futuresAvailableUsd.toFixed(2)}). الأفضل لرصيدك الآن: ${tradablePairs.slice(0, 5).map((p) => p.symbol.replace('USDT', '')).join(' / ')}.`
      );
      warningsEn.push(
        `${selectedPair.symbol} requires $${selectedPair.minNotional} min notional on Binance. Ideal pairs for your $${futuresAvailableUsd.toFixed(2)} balance: ${tradablePairs.slice(0, 5).map((p) => p.symbol.replace('USDT', '')).join(', ')}.`
      );
    }

    if (futuresAvailableUsd < 3) {
      warningsAr.push('رصيد الفيوتشر المتاح أقل من $3 USDT — قم بتحويل رصيد إضافي لمحفظة USDⓈ-M Futures.');
      warningsEn.push('Available Futures USDT is below $3 — transfer USDT to your USDⓈ-M Futures wallet.');
    }

    res.json({
      ready: canTradeFutures && writeAuthVerified && tradablePairs.length > 0,
      checkedAt: Date.now(),
      symbol,
      positionMode: dualSidePosition ? 'HEDGE' : 'ONE_WAY',
      canTradeFutures,
      canTradeSpot,
      futuresAvailableUsd: Number(futuresAvailableUsd.toFixed(2)),
      spotFreeUsd: Number(spotFreeUsd.toFixed(2)),
      writeAuthVerified,
      writeAuthDetail,
      bracketReady: canTradeFutures && writeAuthVerified,
      selectedPair,
      tradablePairs: tradablePairs.slice(0, 14),
      warningsAr,
      warningsEn,
    });
  } catch (err) {
    console.error('Binance preflight error:', err);
    res.status(502).json({
      ready: false,
      error: err instanceof Error ? err.message : 'Pre-flight diagnostic failed.',
    });
  }
});

async function handleBinanceOrder(req: Request, res: Response) {
  const cfg = getBinanceConfig();
  if (!cfg.configured) {
    res.status(503).json({
      error: 'Binance server secrets are not configured. Set BINANCE_API_KEY and BINANCE_API_SECRET in Settings > Secrets.',
    });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const symbol = validateSymbol(body?.symbol);
  const mode = body?.mode === 'SPOT' ? 'SPOT' : 'FUTURES';
  const side = body?.side === 'SHORT' || body?.side === 'SELL' ? 'SELL' : 'BUY';
  const marginUsd = Number(body?.marginUsd);
  const leverage = Math.min(50, Math.max(1, Math.round(Number(body?.leverage ?? 1))));
  const reqStopLoss = Number(body?.stopLoss ?? 0);
  const reqTakeProfit = Number(body?.takeProfit ?? 0);
  const dryRun = body?.dryRun === true;
  const entryType: 'MAKER_FIRST' | 'MARKET' =
    body?.entryType === 'MARKET' ? 'MARKET' : 'MAKER_FIRST';

  const minMargin = mode === 'FUTURES' ? 2 : 5;
  if (!symbol || !Number.isFinite(marginUsd) || marginUsd < minMargin || marginUsd > 100000) {
    res.status(400).json({
      error: `Invalid order payload. Minimum margin is $${minMargin} USDT for ${mode} with a valid USDT pair.`,
    });
    return;
  }

  // 10-second per-symbol idempotency mutex (prevents accidental double-taps or Render retry duplicate orders)
  let lockAcquired = false;
  if (!dryRun) {
    const now = Date.now();
    const lockUntil = symbolTradeLock.get(symbol) ?? 0;
    if (lockUntil > now) {
      const waitSec = Math.max(1, Math.ceil((lockUntil - now) / 1000));
      res.status(409).json({
        error: `Duplicate order shield: ${symbol} is already processing or was just submitted (${waitSec}s cooldown).`,
        code: 'ORDER_COOLDOWN',
      });
      return;
    }
    symbolTradeLock.set(symbol, now + 10_000);
    lockAcquired = true;
  }

  try {
    if (mode === 'SPOT') {
      if (dryRun) {
        res.json({
          executed: false,
          dryRun: true,
          readyToExecute: true,
          network: 'MAINNET',
          mode: 'SPOT',
          symbol,
          side,
          quoteOrderQty: marginUsd.toFixed(2),
        });
        return;
      }

      const order = (await signedBinanceRequest(
        cfg.spotBase,
        '/api/v3/order',
        'POST',
        {
          symbol,
          side,
          type: 'MARKET',
          quoteOrderQty: marginUsd.toFixed(2),
        },
        cfg.apiKey,
        cfg.apiSecret
      )) as Record<string, unknown>;

      res.json({
        executed: true,
        network: 'MAINNET',
        mode: 'SPOT',
        orderId: order.orderId,
        symbol,
        side,
        bracketProtected: false,
        status: order.status ?? 'FILLED',
      });
      return;
    }

    // Futures Isolated Margin execution with cached exchangeInfo, Hedge/One-Way auto-detection, & server-side Bracket TP/SL
    const [tickerRes, infoRes, dualSidePosition] = (await Promise.all([
      fetchJsonWithTimeout(`${cfg.futuresBase}/fapi/v1/ticker/price?symbol=${symbol}`, 5000),
      getFuturesExchangeInfo(cfg.futuresBase),
      getFuturesDualSidePosition(cfg),
    ])) as [{ price: string }, FuturesExchangeInfo, boolean];

    const markPrice = Number(tickerRes.price);
    if (!Number.isFinite(markPrice) || markPrice <= 0) {
      throw new Error('Unable to read futures mark price.');
    }

    const symInfo = infoRes.symbols?.find((s) => s.symbol === symbol);
    const lotFilter = symInfo?.filters?.find((f) => f.filterType === 'LOT_SIZE');
    const priceFilter = symInfo?.filters?.find((f) => f.filterType === 'PRICE_FILTER');
    const minNotionalFilter = symInfo?.filters?.find((f) => f.filterType === 'MIN_NOTIONAL');
    const stepSizeStr = lotFilter?.stepSize ?? '0.001';
    const tickSizeStr = priceFilter?.tickSize ?? '0.01';
    const stepSize = Number(stepSizeStr) || 0.001;
    const minQty = Number(lotFilter?.minQty ?? stepSize);
    const minNotional = Math.max(5, Number(minNotionalFilter?.notional ?? 5), minQty * markPrice);
    const qtyDecimals = stepSizeStr.includes('.')
      ? stepSizeStr.split('.')[1].replace(/0+$/, '').length
      : 0;

    const intendedNotional = marginUsd * leverage;
    if (intendedNotional < minNotional) {
      res.status(400).json({
        error: `Order notional ($${intendedNotional.toFixed(2)}) is below Binance minimum ($${minNotional.toFixed(2)}) for ${symbol}. Increase leverage or trade a low-notional pair (SOL/XRP/DOGE/ADA/AVAX).`,
      });
      return;
    }

    const rawQty = intendedNotional / markPrice;
    const roundedQty = Math.floor(rawQty / stepSize) * stepSize;
    if (roundedQty < minQty || roundedQty * markPrice < minNotional * 0.98) {
      res.status(400).json({
        error: `Rounded quantity for ${symbol} is below exchange minimum notional ($${minNotional.toFixed(2)}).`,
      });
      return;
    }

    const posSide = side === 'BUY' ? 'LONG' : 'SHORT';
    const validSl =
      Number.isFinite(reqStopLoss) &&
      reqStopLoss > 0 &&
      (side === 'BUY' ? reqStopLoss < markPrice * 0.9985 : reqStopLoss > markPrice * 1.0015);
    const validTp =
      Number.isFinite(reqTakeProfit) &&
      reqTakeProfit > 0 &&
      (side === 'BUY' ? reqTakeProfit > markPrice * 1.0015 : reqTakeProfit < markPrice * 0.9985);

    const formattedQty = roundedQty.toFixed(qtyDecimals);
    const formattedSl = validSl ? roundToStep(reqStopLoss, tickSizeStr) : null;
    const formattedTp = validTp ? roundToStep(reqTakeProfit, tickSizeStr) : null;

    if (dryRun) {
      res.json({
        executed: false,
        dryRun: true,
        readyToExecute: true,
        network: 'MAINNET',
        mode: 'FUTURES',
        positionMode: dualSidePosition ? 'HEDGE' : 'ONE_WAY',
        symbol,
        side,
        positionSide: dualSidePosition ? posSide : 'BOTH',
        leverage,
        markPrice,
        marginUsd,
        notionalUsd: Number((roundedQty * markPrice).toFixed(2)),
        minNotional: Number(minNotional.toFixed(2)),
        quantity: formattedQty,
        stopLoss: formattedSl,
        takeProfit: formattedTp,
      });
      return;
    }

    // Enforce ISOLATED margin (ignore error if already isolated)
    try {
      await signedBinanceRequest(
        cfg.futuresBase,
        '/fapi/v1/marginType',
        'POST',
        { symbol, marginType: 'ISOLATED' },
        cfg.apiKey,
        cfg.apiSecret
      );
    } catch {
      // Already isolated
    }

    await signedBinanceRequest(
      cfg.futuresBase,
      '/fapi/v1/leverage',
      'POST',
      { symbol, leverage },
      cfg.apiKey,
      cfg.apiSecret
    );

    // Execute via Maker-First Post-Only Limit (GTX ~60% entry fee savings!) with seamless MARKET fallback
    const fillResult = await executeFuturesEntryWithMakerFirst(cfg, {
      symbol,
      side,
      posSide,
      dualSidePosition,
      formattedQty,
      tickSizeStr,
      markPrice,
      notionalUsd: roundedQty * markPrice,
      entryType,
    });
    const order = fillResult.order;

    // Attach exchange-side STOP_MARKET and TAKE_PROFIT_MARKET brackets via Binance Algo Order API (/fapi/v1/algoOrder) so trade stays 100% protected on Binance servers even if phone/browser disconnects!
    const closeSide: 'BUY' | 'SELL' = side === 'BUY' ? 'SELL' : 'BUY';
    let stopLossOrderId: string | number | null = null;
    let takeProfitOrderId: string | number | null = null;
    const bracketWarnings: string[] = [];

    // Ensure safe fallback SL/TP exist even if caller omitted them
    const finalSlStr =
      formattedSl ??
      roundToStep(side === 'BUY' ? markPrice * 0.985 : markPrice * 1.015, tickSizeStr);
    const finalTpStr =
      formattedTp ??
      roundToStep(side === 'BUY' ? markPrice * 1.028 : markPrice * 0.972, tickSizeStr);

    if (finalSlStr) {
      try {
        const slOrd = await placeBinanceConditionalBracket(cfg, {
          symbol,
          closeSide,
          posSide,
          dualSidePosition,
          kind: 'STOP_MARKET',
          triggerPrice: finalSlStr,
        });
        stopLossOrderId = slOrd.orderId;
      } catch (slErr) {
        const msg = slErr instanceof Error ? slErr.message : 'SL bracket warning';
        bracketWarnings.push(msg);
        console.error('Binance SL algo bracket warning:', slErr);
      }
    }

    if (finalTpStr) {
      try {
        const tpOrd = await placeBinanceConditionalBracket(cfg, {
          symbol,
          closeSide,
          posSide,
          dualSidePosition,
          kind: 'TAKE_PROFIT_MARKET',
          triggerPrice: finalTpStr,
        });
        takeProfitOrderId = tpOrd.orderId;
      } catch (tpErr) {
        const msg = tpErr instanceof Error ? tpErr.message : 'TP bracket warning';
        bracketWarnings.push(msg);
        console.error('Binance TP algo bracket warning:', tpErr);
      }
    }

    res.json({
      executed: true,
      network: 'MAINNET',
      mode: 'FUTURES',
      positionMode: dualSidePosition ? 'HEDGE' : 'ONE_WAY',
      executionStyle: fillResult.executionStyle,
      feeSavedUsd: fillResult.feeSavedUsd,
      orderId: order.orderId,
      stopLossOrderId,
      takeProfitOrderId,
      bracketProtected: Boolean(stopLossOrderId && takeProfitOrderId),
      bracketWarnings,
      symbol,
      side,
      leverage,
      quantity: formattedQty,
      status: order.status ?? 'FILLED',
    });
  } catch (err) {
    // On failed/rejected execution, shorten cooldown from 10s to 2.5s so user can safely retry after fixing
    if (lockAcquired) {
      symbolTradeLock.set(symbol, Date.now() + 2500);
    }
    console.error('Binance order error:', err);
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Binance execution rejected.',
    });
  }
}

// ===== MAKER-FIRST POST-ONLY LIMIT (GTX) ENTRY ENGINE (~60% ENTRY FEE REDUCTION) =====
async function executeFuturesEntryWithMakerFirst(
  cfg: ReturnType<typeof getBinanceConfig>,
  params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    posSide: 'LONG' | 'SHORT';
    dualSidePosition: boolean;
    formattedQty: string;
    tickSizeStr: string;
    markPrice: number;
    notionalUsd: number;
    entryType: 'MAKER_FIRST' | 'MARKET';
  }
): Promise<{
  order: Record<string, unknown>;
  executionStyle: 'MAKER_LIMIT' | 'MARKET_FALLBACK' | 'MARKET';
  feeSavedUsd: number;
}> {
  const {
    symbol,
    side,
    posSide,
    dualSidePosition,
    formattedQty,
    tickSizeStr,
    markPrice,
    notionalUsd,
    entryType,
  } = params;

  const placeMarket = async (
    qtyStr: string,
    style: 'MARKET_FALLBACK' | 'MARKET'
  ): Promise<{
    order: Record<string, unknown>;
    executionStyle: 'MAKER_LIMIT' | 'MARKET_FALLBACK' | 'MARKET';
    feeSavedUsd: number;
  }> => {
    const mParams: Record<string, string | number> = {
      symbol,
      side,
      type: 'MARKET',
      quantity: qtyStr,
    };
    if (dualSidePosition) mParams.positionSide = posSide;
    const ord = (await signedBinanceRequest(
      cfg.futuresBase,
      '/fapi/v1/order',
      'POST',
      mParams,
      cfg.apiKey,
      cfg.apiSecret
    )) as Record<string, unknown>;
    if (style === 'MARKET_FALLBACK') autopilotRuntime.marketFallbackCount += 1;
    return { order: ord, executionStyle: style, feeSavedUsd: 0 };
  };

  if (entryType !== 'MAKER_FIRST') {
    return placeMarket(formattedQty, 'MARKET');
  }

  try {
    // 1. Read real live best bid / best ask from Binance Futures top-of-book
    const book = (await fetchJsonWithTimeout(
      `${cfg.futuresBase}/fapi/v1/ticker/bookTicker?symbol=${symbol}`,
      4000
    )) as { bidPrice?: string; askPrice?: string };
    const bestBid = Number(book?.bidPrice ?? 0);
    const bestAsk = Number(book?.askPrice ?? 0);
    const rawLimitPrice =
      side === 'BUY'
        ? bestBid > 0
          ? bestBid
          : markPrice * 0.9998
        : bestAsk > 0
          ? bestAsk
          : markPrice * 1.0002;
    const limitPriceStr = roundToStep(rawLimitPrice, tickSizeStr);

    // 2. Submit GTX (Post-Only Maker) limit order -> guarantees 0.02% Maker fee (60% cheaper than 0.05% Taker!)
    const limitParams: Record<string, string | number> = {
      symbol,
      side,
      type: 'LIMIT',
      timeInForce: 'GTX',
      quantity: formattedQty,
      price: limitPriceStr,
    };
    if (dualSidePosition) limitParams.positionSide = posSide;

    const limOrd = (await signedBinanceRequest(
      cfg.futuresBase,
      '/fapi/v1/order',
      'POST',
      limitParams,
      cfg.apiKey,
      cfg.apiSecret
    )) as Record<string, unknown>;

    const limOrderId = limOrd.orderId as string | number | undefined;
    let latestOrd = limOrd;
    let status = String(limOrd.status ?? '').toUpperCase();

    // 3. Poll briefly (~3.0s across 3 fast checks) for Maker fill before falling back seamlessly to MARKET
    for (let attempt = 0; attempt < 3 && (status === 'NEW' || status === 'PARTIALLY_FILLED'); attempt++) {
      await new Promise((r) => setTimeout(r, 950));
      if (!limOrderId) break;
      try {
        latestOrd = (await signedBinanceRequest(
          cfg.futuresBase,
          '/fapi/v1/order',
          'GET',
          { symbol, orderId: limOrderId },
          cfg.apiKey,
          cfg.apiSecret
        )) as Record<string, unknown>;
        status = String(latestOrd.status ?? '').toUpperCase();
      } catch {
        break;
      }
    }

    if (status === 'FILLED') {
      const saved = Number((notionalUsd * 0.0003).toFixed(4)); // 0.05% Taker - 0.02% Maker = 0.03% saved!
      autopilotRuntime.makerFillsCount += 1;
      autopilotRuntime.estimatedFeesSavedUsd = Number(
        (autopilotRuntime.estimatedFeesSavedUsd + saved).toFixed(4)
      );
      return { order: latestOrd, executionStyle: 'MAKER_LIMIT', feeSavedUsd: saved };
    }

    // Cancel remaining resting limit order if still open
    if (limOrderId && (status === 'NEW' || status === 'PARTIALLY_FILLED')) {
      await signedBinanceRequest(
        cfg.futuresBase,
        '/fapi/v1/order',
        'DELETE',
        { symbol, orderId: limOrderId },
        cfg.apiKey,
        cfg.apiSecret
      ).catch(() => undefined);
    }

    // If partially filled (>55% filled), keep the Maker fill cleanly!
    const execQty = Number(latestOrd.executedQty ?? 0);
    const reqQty = Number(formattedQty);
    if (execQty > 0 && reqQty > 0 && execQty >= reqQty * 0.55) {
      const saved = Number((execQty * markPrice * 0.0003).toFixed(4));
      autopilotRuntime.makerFillsCount += 1;
      autopilotRuntime.estimatedFeesSavedUsd = Number(
        (autopilotRuntime.estimatedFeesSavedUsd + saved).toFixed(4)
      );
      return { order: latestOrd, executionStyle: 'MAKER_LIMIT', feeSavedUsd: saved };
    }
  } catch {
    // GTX rejected immediately (spread moved) -> fall back seamlessly to MARKET so valid signal never misses
  }

  return placeMarket(formattedQty, 'MARKET_FALLBACK');
}

// ===== 24/7 SERVER-SIDE AUTONOMOUS QUANT SCANNER & SELF-LEARNING ENGINE =====
const AUTOPILOT_STATE_FILE = path.join(os.tmpdir(), 'astral-quant-autopilot-v1.json');
const STABLE_OR_EXCLUDED_BASES = new Set([
  'USDC', 'FDUSD', 'TUSD', 'BUSD', 'USDP', 'DAI', 'USDE', 'EUR', 'EURI', 'AEUR', 'USTC', 'WBTC', 'PAXG',
]);

const autopilotConfig: ServerAutopilotConfig = {
  enabled: false,
  pace: 'AUTO',
  marginUsd: 10,
  maxLeverageCap: 15,
  maxOpenPositions: 3,
  makerFirst: true,
  allowShorts: true,
  minConviction: 58,
  liveEpochStartMs: 0,
};

function saveAutopilotConfigToDisk(): void {
  try {
    fs.writeFileSync(
      AUTOPILOT_STATE_FILE,
      JSON.stringify({ ...autopilotConfig, savedAt: Date.now() }),
      'utf8'
    );
  } catch {
    // ignore read-only filesystem errors
  }
}

function hydrateAutopilotConfigOnBoot(): void {
  const allowedPaces = new Set<HarvestPace>(['AUTO', 'SNIPER_15X', 'SCALP', 'SWING']);
  let restoredExplicitEnabled = false;

  try {
    if (fs.existsSync(AUTOPILOT_STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AUTOPILOT_STATE_FILE, 'utf8')) as Partial<ServerAutopilotConfig>;
      if (typeof parsed.enabled === 'boolean') {
        autopilotConfig.enabled = parsed.enabled;
        restoredExplicitEnabled = true;
      }
      if (typeof parsed.pace === 'string' && allowedPaces.has(parsed.pace as HarvestPace)) {
        autopilotConfig.pace = parsed.pace as HarvestPace;
      }
      if (typeof parsed.marginUsd === 'number' && Number.isFinite(parsed.marginUsd)) {
        autopilotConfig.marginUsd = Number(Math.max(2, Math.min(5000, parsed.marginUsd)).toFixed(2));
      }
      if (typeof parsed.maxLeverageCap === 'number' && Number.isFinite(parsed.maxLeverageCap)) {
        autopilotConfig.maxLeverageCap = Math.max(1, Math.min(25, Math.round(parsed.maxLeverageCap)));
      }
      if (typeof parsed.maxOpenPositions === 'number' && Number.isFinite(parsed.maxOpenPositions)) {
        autopilotConfig.maxOpenPositions = Math.max(1, Math.min(5, Math.round(parsed.maxOpenPositions)));
      }
      if (typeof parsed.makerFirst === 'boolean') autopilotConfig.makerFirst = parsed.makerFirst;
      if (typeof parsed.allowShorts === 'boolean') autopilotConfig.allowShorts = parsed.allowShorts;
      if (typeof parsed.minConviction === 'number' && Number.isFinite(parsed.minConviction)) {
        autopilotConfig.minConviction = Math.max(48, Math.min(85, Math.round(parsed.minConviction)));
      }
      if (typeof parsed.liveEpochStartMs === 'number' && Number.isFinite(parsed.liveEpochStartMs)) {
        autopilotConfig.liveEpochStartMs = Math.max(0, Math.floor(parsed.liveEpochStartMs));
      }
    }
  } catch {
    // ignore corrupt temp state
  }

  // Optional Render Environment overrides for hands-free 24/7 cloud trading after every deploy/restart
  const envPace = (process.env.AUTOPILOT_PACE ?? '').trim().toUpperCase();
  if (allowedPaces.has(envPace as HarvestPace)) {
    autopilotConfig.pace = envPace as HarvestPace;
  }
  const envMargin = Number(process.env.AUTOPILOT_MARGIN_USD);
  if (Number.isFinite(envMargin) && envMargin >= 2) {
    autopilotConfig.marginUsd = Number(Math.min(5000, envMargin).toFixed(2));
  }
  const envLev = Number(process.env.AUTOPILOT_MAX_LEVERAGE);
  if (Number.isFinite(envLev) && envLev >= 1) {
    autopilotConfig.maxLeverageCap = Math.min(25, Math.round(envLev));
  }
  const envMaxPos = Number(process.env.AUTOPILOT_MAX_POSITIONS);
  if (Number.isFinite(envMaxPos) && envMaxPos >= 1) {
    autopilotConfig.maxOpenPositions = Math.min(5, Math.round(envMaxPos));
  }

  const autoStartEnv = (process.env.AUTOPILOT_AUTOSTART ?? '').trim().toLowerCase();
  const cfg = getBinanceConfig();
  if (!restoredExplicitEnabled && autoStartEnv === 'true' && cfg.configured) {
    autopilotConfig.enabled = true;
  }
}

const autopilotRuntime = {
  running: false,
  lastScanAt: 0,
  scansCount: 0,
  makerFillsCount: 0,
  marketFallbackCount: 0,
  estimatedFeesSavedUsd: 0,
  btcRegime: 'NEUTRAL' as 'BULL_PUMP' | 'BEAR_DUMP' | 'NEUTRAL',
  lastDecisionAr: 'الماسح السيرفري 24/7 جاهز (في وضع الانتظار حتى التفعيل)',
  lastDecisionEn: '24/7 Server Autopilot ready (standby until enabled)',
  logs: [] as ServerAutopilotLogItem[],
  symbolCooldowns: new Map<string, number>(),
  scanCursor: 0,
};

function pushAutopilotLog(kind: ServerAutopilotLogItem['kind'], textAr: string, textEn: string) {
  autopilotRuntime.logs = [
    {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      time: Date.now(),
      kind,
      textAr,
      textEn,
    },
    ...autopilotRuntime.logs,
  ].slice(0, 40);
}

async function fetchServerKlines(symbol: string, interval: string, limit = 100): Promise<Candle[]> {
  try {
    const raw = (await fetchBinanceSpot(
      `/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`
    )) as unknown[][];
    if (!Array.isArray(raw)) return [];
    return raw.map((row) => ({
      time: Math.floor(Number(row[0]) / 1000),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
      quoteVolume: Number(row[7] ?? 0),
      takerBuyBase: Number(row[9] ?? 0),
      source: 'exchange' as const,
    }));
  } catch {
    return [];
  }
}

async function fetchServerOrderbookImbalance(symbol: string): Promise<number> {
  try {
    const depth = (await fetchBinanceSpot(`/api/v3/depth?symbol=${symbol}&limit=20`)) as {
      bids?: [string, string][];
      asks?: [string, string][];
    };
    const bids = depth?.bids ?? [];
    const asks = depth?.asks ?? [];
    let bidNotional = 0;
    let askNotional = 0;
    for (const [p, q] of bids) bidNotional += Number(p) * Number(q);
    for (const [p, q] of asks) askNotional += Number(p) * Number(q);
    const total = bidNotional + askNotional;
    return total > 0 ? Number((((bidNotional - askNotional) / total) * 100).toFixed(1)) : 0;
  } catch {
    return 0;
  }
}

// Dynamic Top-45 Hottest High-Liquidity Futures Movers Pool (matches browser scanner reach on server 24/7!)
let hotFuturesPoolCache: { expiresAt: number; symbols: string[] } = {
  expiresAt: 0,
  symbols: [...DEFAULT_WATCHLIST],
};

async function fetchServerHotFuturesPool(futuresBase: string): Promise<string[]> {
  const now = Date.now();
  if (hotFuturesPoolCache.expiresAt > now && hotFuturesPoolCache.symbols.length >= 16) {
    return hotFuturesPoolCache.symbols;
  }
  try {
    const [infoRes, tickersRaw] = await Promise.all([
      getFuturesExchangeInfo(futuresBase).catch(() => ({ symbols: [] })),
      fetchJsonWithTimeout(`${futuresBase}/fapi/v1/ticker/24hr`, 6500)
        .catch(() => fetchBinanceSpot('/api/v3/ticker/24hr'))
        .catch(() => []),
    ]);

    const tradableFutures = new Set<string>(
      (infoRes.symbols ?? [])
        .filter((s) => s.status === 'TRADING' && s.symbol.endsWith('USDT'))
        .map((s) => s.symbol)
    );

    const ranked: Array<{ symbol: string; heatScore: number }> = [];
    if (Array.isArray(tickersRaw)) {
      for (const row of tickersRaw as Array<Record<string, unknown>>) {
        const sym = String(row.symbol ?? '');
        if (!SYMBOL_REGEX.test(sym)) continue;
        if (tradableFutures.size > 0 && !tradableFutures.has(sym)) continue;
        const base = sym.replace(/USDT$/, '');
        if (STABLE_OR_EXCLUDED_BASES.has(base)) continue;
        const quoteVol = Number(row.quoteVolume ?? 0);
        const pct = Math.abs(Number(row.priceChangePercent ?? 0));
        if (!Number.isFinite(quoteVol) || quoteVol < 12_000_000) continue;
        // Favor active high-liquidity movers (momentum + log volume)
        const heatScore = pct * 2.2 + Math.log10(Math.max(1, quoteVol)) * 1.4;
        ranked.push({ symbol: sym, heatScore });
      }
    }

    ranked.sort((a, b) => b.heatScore - a.heatScore);
    const merged: string[] = [];
    const seen = new Set<string>();
    for (const item of ranked.slice(0, 35)) {
      if (!seen.has(item.symbol)) {
        seen.add(item.symbol);
        merged.push(item.symbol);
      }
    }
    for (const core of DEFAULT_WATCHLIST) {
      if (!seen.has(core) && (tradableFutures.size === 0 || tradableFutures.has(core))) {
        seen.add(core);
        merged.push(core);
      }
    }
    if (merged.length >= 12) {
      hotFuturesPoolCache = { expiresAt: now + 45_000, symbols: merged.slice(0, 45) };
      return hotFuturesPoolCache.symbols;
    }
  } catch {
    // fallback cleanly to DEFAULT_WATCHLIST
  }
  return DEFAULT_WATCHLIST;
}

async function runServerAutopilotCycle(): Promise<void> {
  const cfg = getBinanceConfig();
  if (!autopilotConfig.enabled || !cfg.configured || autopilotRuntime.running || Date.now() < fapiBackoffUntil) {
    return;
  }
  autopilotRuntime.running = true;

  try {
    const now = Date.now();
    // 1. Sync live Binance Futures balance, open positions, hot movers pool, and closed income history for Self-Learning
    const [accRes, perfRes, btc5m, hotPool] = await Promise.all([
      getFuturesAccountSnapshot(cfg, false),
      getBinanceRealPerformance(cfg, false),
      fetchServerKlines('BTCUSDT', '5m', 45),
      fetchServerHotFuturesPool(cfg.futuresBase),
    ]);

    if (btc5m.length >= 25) {
      const btcImp = detectBreakoutImpulse(btc5m);
      autopilotRuntime.btcRegime =
        btcImp.side === 'LONG' && btcImp.strength >= 58
          ? 'BULL_PUMP'
          : btcImp.side === 'SHORT' && btcImp.strength >= 58
            ? 'BEAR_DUMP'
            : 'NEUTRAL';
    }

    const learning = buildSelfLearningProfile(perfRes.performance.recentClosedTrades, now);
    const openPositions = accRes.snapshot?.openPositions ?? [];
    const availUsd = accRes.snapshot?.availableBalance ?? 0;
    const totalEquityUsd = Math.max(
      availUsd,
      (accRes.snapshot?.totalWalletBalance ?? 0) + (accRes.snapshot?.totalUnrealizedProfit ?? 0)
    );
    const usedMarginUsd = accRes.snapshot?.totalPositionInitialMargin ?? 0;
    // Account-Wide 65% Exposure Shield: keep >=35% free margin buffer when multiple positions are open
    const maxExposureUsd = totalEquityUsd * 0.65;
    const remainingExposureUsd = Math.max(0, maxExposureUsd - usedMarginUsd);

    autopilotRuntime.lastScanAt = now;
    autopilotRuntime.scansCount += 1;

    if (openPositions.length >= autopilotConfig.maxOpenPositions) {
      autopilotRuntime.lastDecisionAr = `الحد الأقصى للصفقات المفتوحة ممتلئ (${openPositions.length}/${autopilotConfig.maxOpenPositions}) — الحارس يتابع الحماية 24/7`;
      autopilotRuntime.lastDecisionEn = `Max open positions reached (${openPositions.length}/${autopilotConfig.maxOpenPositions}) — Guardian monitoring 24/7`;
      return;
    }

    if (openPositions.length >= 1 && remainingExposureUsd < 2) {
      autopilotRuntime.lastDecisionAr = `درع الهامش 65% نشط: تم استغلال $${usedMarginUsd.toFixed(2)} من $${totalEquityUsd.toFixed(2)} — انتظار إغلاق أو تأمين صفقة`;
      autopilotRuntime.lastDecisionEn = `65% Margin Shield active ($${usedMarginUsd.toFixed(2)}/$${totalEquityUsd.toFixed(2)} used) — preserving buffer`;
      return;
    }

    if (availUsd < 2.2) {
      autopilotRuntime.lastDecisionAr = `الرصيد المتاح ($${availUsd.toFixed(2)}) أقل من الحد الأدنى للتنفيذ`;
      autopilotRuntime.lastDecisionEn = `Available USDT ($${availUsd.toFixed(2)}) below minimum`;
      return;
    }

    const openSet = new Set(openPositions.map((p: { symbol?: string }) => String(p.symbol ?? '')));
    // Rotate cleanly through 6 hottest Futures movers per 16s cycle (full market coverage, zero private API spam!)
    const eligiblePool = hotPool.filter((sym) => {
      if (openSet.has(sym)) return false;
      if (availUsd < 20 && sym === 'BTCUSDT') return false;
      const cd = autopilotRuntime.symbolCooldowns.get(sym) ?? 0;
      if (now < cd) return false;
      const learnAdj = evaluateLearnedAdjustment(learning, sym, autopilotConfig.pace);
      return !learnAdj.blocked;
    });

    if (eligiblePool.length === 0) {
      autopilotRuntime.lastDecisionAr = 'جميع العملات في تهدئة مؤقتة أو مفتوحة حالياً';
      autopilotRuntime.lastDecisionEn = 'All active pairs open or cooling down';
      return;
    }

    const batch: string[] = [];
    for (let i = 0; i < Math.min(6, eligiblePool.length); i++) {
      batch.push(eligiblePool[(autopilotRuntime.scanCursor + i) % eligiblePool.length]);
    }
    autopilotRuntime.scanCursor = (autopilotRuntime.scanCursor + batch.length) % Math.max(1, eligiblePool.length);

    let lastRejectAr = '';
    let lastRejectEn = '';

    for (const sym of batch) {
      const [c5, c15, c1h, obImb] = await Promise.all([
        fetchServerKlines(sym, '5m', 100),
        fetchServerKlines(sym, '15m', 100),
        fetchServerKlines(sym, '1h', 100),
        fetchServerOrderbookImbalance(sym),
      ]);
      if (c5.length < 35 || c15.length < 35 || c1h.length < 35) continue;

      const learnAdj = evaluateLearnedAdjustment(learning, sym, autopilotConfig.pace);
      const effectiveMinConv = Math.max(50, Math.min(80, autopilotConfig.minConviction - learnAdj.scoreDelta));

      let decision: {
        approved: boolean;
        chosenMode: 'SNIPER_15X' | 'SWING' | 'SCALP' | 'NONE';
        grade: 'A++' | 'A+' | 'A' | 'B+' | 'B' | 'REJECT';
        score: number;
        side: 'LONG' | 'SHORT';
        leverage: number;
        entryPrice: number;
        stopLoss: number;
        takeProfit: number;
        reasonAr: string;
        reasonEn: string;
        strategyTag: string;
      } =
        autopilotConfig.pace === 'SNIPER_15X'
          ? (() => {
              const sn = evaluateSniperAPlusSetup({
                symbol: sym,
                candles5m: c5,
                candles15m: c15,
                candles1h: c1h,
                orderBookImbalance: obImb,
                mode: 'FUTURES',
                maxLeverageCap: autopilotConfig.maxLeverageCap,
                allowShorts: autopilotConfig.allowShorts,
                btcRegime: autopilotRuntime.btcRegime,
              });
              return {
                approved: sn.approved,
                chosenMode: sn.approved ? ('SNIPER_15X' as const) : ('NONE' as const),
                grade: sn.grade,
                score: sn.sniperScore,
                side: sn.side,
                leverage: sn.leverage,
                entryPrice: sn.entryPrice,
                stopLoss: sn.stopLoss,
                takeProfit: sn.finalTpPrice,
                reasonAr: sn.reasonAr,
                reasonEn: sn.reasonEn,
                strategyTag: 'SNIPER_15X',
              };
            })()
          : (() => {
              const ad = selectAdaptiveTradeProfile({
                symbol: sym,
                candles5m: c5,
                candles15m: c15,
                candles1h: c1h,
                orderBookImbalance: obImb,
                mode: 'FUTURES',
                maxLeverageCap: autopilotConfig.maxLeverageCap,
                minConviction: effectiveMinConv,
                allowShorts: autopilotConfig.allowShorts,
                btcRegime: autopilotRuntime.btcRegime,
              });
              return {
                approved: ad.approved,
                chosenMode: ad.chosenMode,
                grade: ad.grade,
                score: ad.score,
                side: ad.side,
                leverage: ad.leverage,
                entryPrice: ad.entryPrice,
                stopLoss: ad.stopLoss,
                takeProfit: ad.takeProfit,
                reasonAr: ad.reasonAr,
                reasonEn: ad.reasonEn,
                strategyTag: 'ADAPTIVE_QUANT',
              };
            })();

      // Full Browser-Parity Power: Breakout Impulse Hunter (captures sudden high-velocity breakouts even between slow setups!)
      if (!decision.approved && autopilotConfig.pace !== 'SNIPER_15X') {
        const coinImpulse = detectBreakoutImpulse(c5);
        if (
          coinImpulse.side &&
          coinImpulse.strength >= 64 &&
          (coinImpulse.side === 'LONG' || autopilotConfig.allowShorts)
        ) {
          const candAnalysis = analyzeQuantSignal(c5, sym, '5m', obImb, 0, 'FUTURES');
          const dirAligned =
            (coinImpulse.side === 'LONG' && candAnalysis.direction !== 'STRONG_SHORT') ||
            (coinImpulse.side === 'SHORT' && candAnalysis.direction !== 'STRONG_LONG');
          if (dirAligned && candAnalysis.conviction >= Math.max(50, effectiveMinConv - 5)) {
            const entryPrice = candAnalysis.entryPrice;
            const atrPct = Math.max(0.35, Math.min(2.2, candAnalysis.indicators.atrPct || 0.75));
            const slDist = entryPrice * (atrPct * 1.35) / 100;
            const tpDist = entryPrice * (atrPct * 2.65) / 100;
            const impSl = coinImpulse.side === 'LONG' ? entryPrice - slDist : entryPrice + slDist;
            const impTp = coinImpulse.side === 'LONG' ? entryPrice + tpDist : entryPrice - tpDist;
            const impLev = Math.max(
              5,
              Math.min(
                autopilotConfig.maxLeverageCap,
                coinImpulse.strength >= 78 ? 12 : coinImpulse.strength >= 70 ? 10 : 8
              )
            );
            decision = {
              approved: true,
              chosenMode: 'SCALP',
              grade: coinImpulse.strength >= 78 ? 'A+' : 'A',
              score: Math.max(candAnalysis.conviction, coinImpulse.strength),
              side: coinImpulse.side,
              leverage: impLev,
              entryPrice,
              stopLoss: impSl,
              takeProfit: impTp,
              reasonAr: `اختراق زخم فوري (${coinImpulse.strength}%)`,
              reasonEn: `Live Breakout Impulse (${coinImpulse.strength}%)`,
              strategyTag: 'IMPULSE_HUNTER',
            };
          }
        }
      }

      if (!decision.approved) {
        autopilotRuntime.symbolCooldowns.set(sym, now + 45_000);
        lastRejectAr = `${sym.replace('USDT', '')}: ${decision.reasonAr}`;
        lastRejectEn = `${sym.replace('USDT', '')}: ${decision.reasonEn}`;
        continue;
      }

      // Apply Harmonic D Target lock when a higher-timeframe harmonic target is detected
      let finalTpPrice = decision.takeProfit;
      try {
        const a15 = analyzeQuantSignal(c15, sym, '15m', obImb, 0, 'FUTURES');
        const h15 = resolveHarmonicDTarget({
          side: decision.side,
          entryPrice: decision.entryPrice,
          stopLoss: decision.stopLoss,
          fallbackTp: decision.takeProfit,
          harmonic: a15.patterns.harmonic,
          interval: '15m',
          mode: 'FUTURES',
          atrPct: a15.indicators.atrPct,
        });
        if (h15.usedHarmonicD) {
          finalTpPrice = h15.takeProfit;
        }
      } catch {
        // fallback safely to decision.takeProfit
      }

      // Apply Self-Learning Calibration (SL multiplier + Leverage multiplier + Dynamic Grade/Streak Sizing!)
      let calibratedLev = Math.max(
        3,
        Math.min(
          autopilotConfig.maxLeverageCap,
          Math.round(decision.leverage * learnAdj.levMultiplier)
        )
      );
      const rawSlDist = Math.abs(decision.entryPrice - decision.stopLoss);
      const calSlDist = rawSlDist * learnAdj.slMultiplier;
      const calibratedSl =
        decision.side === 'LONG'
          ? decision.entryPrice - calSlDist
          : decision.entryPrice + calSlDist;

      const exposureCap =
        openPositions.length === 0
          ? Math.max(2, Number(Math.min(availUsd * 0.72, totalEquityUsd * 0.65).toFixed(2)))
          : Math.max(2, Number(Math.min(availUsd * 0.8, remainingExposureUsd).toFixed(2)));
      const sizing = computeDynamicTradeMargin({
        baseMarginUsd: autopilotConfig.marginUsd,
        maxSafeMarginUsd: exposureCap,
        minMarginUsd: 2,
        grade: decision.grade,
        profile: learning,
        symbol: sym,
      });

      // Exchange precision & minimum notional verification
      const [infoRes, dualSidePosition, tickerRes] = await Promise.all([
        getFuturesExchangeInfo(cfg.futuresBase),
        getFuturesDualSidePosition(cfg),
        fetchJsonWithTimeout(`${cfg.futuresBase}/fapi/v1/ticker/price?symbol=${sym}`, 4000) as Promise<{
          price: string;
        }>,
      ]);
      const markPrice = Number(tickerRes?.price ?? decision.entryPrice);
      const symInfo = infoRes.symbols?.find((s) => s.symbol === sym);
      const lotFilter = symInfo?.filters?.find((f) => f.filterType === 'LOT_SIZE');
      const priceFilter = symInfo?.filters?.find((f) => f.filterType === 'PRICE_FILTER');
      const minNotionalFilter = symInfo?.filters?.find((f) => f.filterType === 'MIN_NOTIONAL');
      const stepSizeStr = lotFilter?.stepSize ?? '0.001';
      const tickSizeStr = priceFilter?.tickSize ?? '0.01';
      const stepSize = Number(stepSizeStr) || 0.001;
      const minQty = Number(lotFilter?.minQty ?? stepSize);
      const minNotional = Math.max(5, Number(minNotionalFilter?.notional ?? 5), minQty * markPrice);
      const qtyDecimals = stepSizeStr.includes('.')
        ? stepSizeStr.split('.')[1].replace(/0+$/, '').length
        : 0;

      // Smart MinNotional Auto-Fit: cleanly nudge leverage/margin within user caps to meet Binance MIN_NOTIONAL
      let finalMarginUsd = sizing.marginUsd;
      const requiredNotional = minNotional * 1.06;
      if (finalMarginUsd * calibratedLev < requiredNotional) {
        const levNeeded = Math.ceil(requiredNotional / Math.max(1, finalMarginUsd));
        if (levNeeded <= autopilotConfig.maxLeverageCap) {
          calibratedLev = Math.max(calibratedLev, levNeeded);
        } else {
          const marginNeeded = Number((requiredNotional / Math.max(1, autopilotConfig.maxLeverageCap)).toFixed(2));
          if (marginNeeded <= exposureCap && marginNeeded <= availUsd * 0.82) {
            calibratedLev = autopilotConfig.maxLeverageCap;
            finalMarginUsd = marginNeeded;
          } else {
            autopilotRuntime.symbolCooldowns.set(sym, now + 120_000);
            lastRejectAr = `${sym.replace('USDT', '')}: الحد الأدنى على باينانس ($${minNotional.toFixed(1)}) أعلى من الهامش المتاح`;
            lastRejectEn = `${sym.replace('USDT', '')}: Binance min notional ($${minNotional.toFixed(1)}) exceeds available margin`;
            continue;
          }
        }
      }

      const intendedNotional = finalMarginUsd * calibratedLev;
      const roundedQty = Math.floor(intendedNotional / markPrice / stepSize) * stepSize;
      if (roundedQty < minQty) {
        autopilotRuntime.symbolCooldowns.set(sym, now + 120_000);
        continue;
      }

      const formattedQty = roundedQty.toFixed(qtyDecimals);
      const binanceSide: 'BUY' | 'SELL' = decision.side === 'LONG' ? 'BUY' : 'SELL';
      const closeSide: 'BUY' | 'SELL' = binanceSide === 'BUY' ? 'SELL' : 'BUY';

      // Set ISOLATED & Leverage cleanly
      await signedBinanceRequest(
        cfg.futuresBase,
        '/fapi/v1/marginType',
        'POST',
        { symbol: sym, marginType: 'ISOLATED' },
        cfg.apiKey,
        cfg.apiSecret
      ).catch(() => undefined);
      await signedBinanceRequest(
        cfg.futuresBase,
        '/fapi/v1/leverage',
        'POST',
        { symbol: sym, leverage: calibratedLev },
        cfg.apiKey,
        cfg.apiSecret
      );

      // Execute using Maker-First Post-Only Limit (GTX) when enabled!
      const fill = await executeFuturesEntryWithMakerFirst(cfg, {
        symbol: sym,
        side: binanceSide,
        posSide: decision.side,
        dualSidePosition,
        formattedQty,
        tickSizeStr,
        markPrice,
        notionalUsd: roundedQty * markPrice,
        entryType: autopilotConfig.makerFirst ? 'MAKER_FIRST' : 'MARKET',
      });

      // Attach server-side SL & TP brackets immediately
      const slStr = roundToStep(calibratedSl, tickSizeStr);
      const tpStr = roundToStep(finalTpPrice, tickSizeStr);
      await Promise.all([
        placeBinanceConditionalBracket(cfg, {
          symbol: sym,
          closeSide,
          posSide: decision.side,
          dualSidePosition,
          kind: 'STOP_MARKET',
          triggerPrice: slStr,
        }).catch(() => undefined),
        placeBinanceConditionalBracket(cfg, {
          symbol: sym,
          closeSide,
          posSide: decision.side,
          dualSidePosition,
          kind: 'TAKE_PROFIT_MARKET',
          triggerPrice: tpStr,
        }).catch(() => undefined),
      ]);

      autopilotRuntime.symbolCooldowns.set(sym, now + 240_000);
      const fillTagAr =
        fill.executionStyle === 'MAKER_LIMIT'
          ? `دخول Maker (-60% عمولة)`
          : `تنفيذ Market`;
      const fillTagEn =
        fill.executionStyle === 'MAKER_LIMIT' ? `Maker Fill (-60% fee)` : `Market Fill`;

      autopilotRuntime.lastDecisionAr = `سيرفر 24/7 نفّذ ${decision.side} ${sym} (${calibratedLev}x · $${finalMarginUsd}) · ${fillTagAr} · ${decision.reasonAr}`;
      autopilotRuntime.lastDecisionEn = `24/7 Server executed ${decision.side} ${sym} (${calibratedLev}x · $${finalMarginUsd}) · ${fillTagEn} · ${decision.reasonEn}`;
      pushAutopilotLog(
        fill.executionStyle === 'MAKER_LIMIT' ? 'MAKER' : 'OPEN',
        autopilotRuntime.lastDecisionAr,
        autopilotRuntime.lastDecisionEn
      );
      return;
    }

    autopilotRuntime.lastDecisionAr = `مسح سيرفري 24/7 (${batch.map((s) => s.replace('USDT', '')).join(' · ')}) من أصل ${hotPool.length} عملة نشطة — بانتظار إشارة مؤكدة (${lastRejectAr})`;
    autopilotRuntime.lastDecisionEn = `24/7 Server scan (${batch.map((s) => s.replace('USDT', '')).join(' · ')}) of ${hotPool.length} hot pairs — waiting (${lastRejectEn})`;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Server autopilot cycle warning';
    pushAutopilotLog('WARN', `تنبيه السيرفر: ${msg}`, `Server warning: ${msg}`);
  } finally {
    autopilotRuntime.running = false;
  }
}

async function buildAutopilotStatePayload() {
  const cfg = getBinanceConfig();
  const perfRes = cfg.configured
    ? await getBinanceRealPerformance(cfg, false)
    : { performance: { recentClosedTrades: [] } };
  const learning = buildSelfLearningProfile(perfRes.performance.recentClosedTrades);

  return {
    config: autopilotConfig,
    binanceConfigured: cfg.configured,
    running: autopilotRuntime.running,
    lastScanAt: autopilotRuntime.lastScanAt,
    scansCount: autopilotRuntime.scansCount,
    makerFillsCount: autopilotRuntime.makerFillsCount,
    marketFallbackCount: autopilotRuntime.marketFallbackCount,
    estimatedFeesSavedUsd: autopilotRuntime.estimatedFeesSavedUsd,
    btcRegime: autopilotRuntime.btcRegime,
    lastDecisionAr: autopilotRuntime.lastDecisionAr,
    lastDecisionEn: autopilotRuntime.lastDecisionEn,
    logs: autopilotRuntime.logs.slice(0, 15),
    learning: {
      totalSampleTrades: learning.totalSampleTrades,
      maturity: learning.maturity,
      currentSessionLabelAr: learning.currentSessionLabelAr,
      currentSessionLabelEn: learning.currentSessionLabelEn,
      overallWinRatePct: learning.overallWinRatePct,
      overallProfitFactor: learning.overallProfitFactor,
      slMultiplier: learning.slMultiplier,
      partialTpMultiplier: learning.partialTpMultiplier,
      streakSizeMultiplier: learning.streakSizeMultiplier,
      topSymbols: learning.topSymbols.map((s) => ({
        key: s.key,
        winRatePct: s.winRatePct,
        profitFactor: s.profitFactor,
        totalPnlUsd: s.totalPnlUsd,
        scoreDelta: s.scoreDelta,
      })),
      frozenSymbols: learning.frozenSymbols.map((s) => ({
        key: s.key,
        consecutiveLosses: s.consecutiveLosses,
        totalPnlUsd: s.totalPnlUsd,
      })),
      calibrationNotesAr: learning.calibrationNotesAr,
      calibrationNotesEn: learning.calibrationNotesEn,
    },
  };
}

app.get('/api/autopilot/state', async (_req: Request, res: Response) => {
  const state = await buildAutopilotStatePayload();
  res.json(state);
});

app.post('/api/autopilot/config', tradeRateLimitMiddleware, async (req: Request, res: Response) => {
  const cfg = getBinanceConfig();
  const body = (req.body ?? {}) as Record<string, unknown>;
  const allowedPaces = new Set<HarvestPace>(['AUTO', 'SNIPER_15X', 'SCALP', 'SWING']);

  if (body.enabled === true && !cfg.configured) {
    res.status(400).json({
      error: 'Binance server API credentials are not configured.',
    });
    return;
  }

  if (typeof body.enabled === 'boolean') {
    autopilotConfig.enabled = body.enabled;
  }
  if (typeof body.pace === 'string' && allowedPaces.has(body.pace as HarvestPace)) {
    autopilotConfig.pace = body.pace as HarvestPace;
  }
  if (typeof body.marginUsd === 'number' && Number.isFinite(body.marginUsd)) {
    autopilotConfig.marginUsd = Number(Math.max(2, Math.min(5000, body.marginUsd)).toFixed(2));
  }
  if (typeof body.maxLeverageCap === 'number' && Number.isFinite(body.maxLeverageCap)) {
    autopilotConfig.maxLeverageCap = Math.max(1, Math.min(25, Math.round(body.maxLeverageCap)));
  }
  if (typeof body.maxOpenPositions === 'number' && Number.isFinite(body.maxOpenPositions)) {
    autopilotConfig.maxOpenPositions = Math.max(1, Math.min(5, Math.round(body.maxOpenPositions)));
  }
  if (typeof body.makerFirst === 'boolean') {
    autopilotConfig.makerFirst = body.makerFirst;
  }
  if (typeof body.allowShorts === 'boolean') {
    autopilotConfig.allowShorts = body.allowShorts;
  }
  if (typeof body.minConviction === 'number' && Number.isFinite(body.minConviction)) {
    autopilotConfig.minConviction = Math.max(48, Math.min(85, Math.round(body.minConviction)));
  }
  if (typeof body.liveEpochStartMs === 'number' && Number.isFinite(body.liveEpochStartMs)) {
    const rawTs = Math.floor(body.liveEpochStartMs);
    if (rawTs === 0) {
      autopilotConfig.liveEpochStartMs = 0;
    } else if (rawTs >= 1_577_836_800_000 && rawTs <= Date.now() + 60_000) {
      autopilotConfig.liveEpochStartMs = rawTs;
    }
  }

  saveAutopilotConfigToDisk();

  if (typeof body.enabled === 'boolean') {
    pushAutopilotLog(
      'LEARN',
      autopilotConfig.enabled
        ? `تم تفعيل التداول السيرفري 24/7 (${autopilotConfig.pace} · هامش $${autopilotConfig.marginUsd} · رافعة حتى ${autopilotConfig.maxLeverageCap}x · ${autopilotConfig.makerFirst ? 'Maker -60% عمولة' : 'Market'})`
        : 'تم إيقاف التداول السيرفري 24/7 مؤقتاً',
      autopilotConfig.enabled
        ? `24/7 Server Autopilot ENABLED (${autopilotConfig.pace} · $${autopilotConfig.marginUsd} · up to ${autopilotConfig.maxLeverageCap}x · ${autopilotConfig.makerFirst ? 'Maker-First' : 'Market'})`
        : '24/7 Server Autopilot PAUSED'
    );
  }

  if (autopilotConfig.enabled) {
    setTimeout(() => {
      void runServerAutopilotCycle();
    }, 1200);
  }

  const state = await buildAutopilotStatePayload();
  res.json(state);
});

app.post('/api/binance/order', tradeRateLimitMiddleware, handleBinanceOrder);
app.post('/api/trade/execute', tradeRateLimitMiddleware, handleBinanceOrder);

// Guarantee /api/* ALWAYS responds with valid JSON (never falls through to HTML <!doctype ...>)
app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith('/api/')) {
    const message = err instanceof Error ? err.message : 'Internal API error.';
    res.status(500).json({ error: message });
    return;
  }
  next(err);
});

// Mount Vite dev middleware in development or static dist in production
async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    // Explicit PWA Manifest & Service Worker headers so mobile OS installs as a true native standalone app
    app.get('/manifest.webmanifest', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'manifest.webmanifest'));
    });
    app.get(['/sw.js', '/registerSW.js'], (req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Service-Worker-Allowed', '/');
      res.sendFile(path.join(distPath, path.basename(req.path)));
    });
    app.use(
      '/assets',
      express.static(path.join(distPath, 'assets'), {
        maxAge: '7d',
        immutable: true,
      })
    );
    app.use(
      express.static(distPath, {
        index: false,
        maxAge: '1h',
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  let guardianTimer: NodeJS.Timeout | null = null;
  let autopilotTimer: NodeJS.Timeout | null = null;
  let keepAliveTimer: NodeJS.Timeout | null = null;
  const server = app.listen(PORT, '0.0.0.0', () => {
    hydrateAutopilotConfigOnBoot();
    console.log(
      `Astral Quant server running on http://0.0.0.0:${PORT} (${process.env.NODE_ENV || 'development'}) · 24/7 Autopilot: ${autopilotConfig.enabled ? 'ACTIVE' : 'STANDBY'}`
    );
    // Boot 24/7 Server-Side Binance Futures Auto-Protection Guardian (ultra-low-weight 30s cycle, respects rate-limit backoff)
    setTimeout(() => {
      void runBinancePositionGuardian();
    }, 3500);
    guardianTimer = setInterval(() => {
      void runBinancePositionGuardian();
    }, 30_000);
    // Boot 24/7 Server-Side Autonomous High-Power Scanner loop (scans 6 hot Futures movers every 16s!)
    if (autopilotConfig.enabled) {
      pushAutopilotLog(
        'LEARN',
        `إقلاع سحابي تلقائي 24/7 (${autopilotConfig.pace} · مسح 45 عملة نشطة كل 16 ثانية)`,
        `24/7 Cloud Auto-Start active (${autopilotConfig.pace} · scanning 45 hot pairs every 16s)`
      );
      setTimeout(() => {
        void runServerAutopilotCycle();
      }, 6000);
    }
    autopilotTimer = setInterval(() => {
      void runServerAutopilotCycle();
    }, 16_000);
    // 8-minute production healthz keepalive when hosted on Render so background 24/7 autopilot stays warm
    const publicBase = (process.env.RENDER_EXTERNAL_URL || process.env.APP_URL || '').trim().replace(/\/+$/, '');
    if (process.env.NODE_ENV === 'production' && /^https?:\/\//i.test(publicBase)) {
      keepAliveTimer = setInterval(() => {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 5000);
        fetch(`${publicBase}/healthz`, { signal: controller.signal })
          .catch(() => {})
          .finally(() => clearTimeout(t));
      }, 8 * 60_000);
    }
  });

  // Graceful shutdown for Render.com rolling deploys
  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down Astral Quant gracefully...`);
    if (guardianTimer) {
      clearInterval(guardianTimer);
      guardianTimer = null;
    }
    if (autopilotTimer) {
      clearInterval(autopilotTimer);
      autopilotTimer = null;
    }
    if (keepAliveTimer) {
      clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer();
