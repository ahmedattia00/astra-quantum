import type {
  BacktestResult,
  BacktestTrade,
  Candle,
  DynamicChartPatterns,
  GhostCandle,
  HarmonicXABCD,
  MarketMode,
  MTFTimeframeBias,
  PatternTrendline,
  PreTradeGateReport,
  ProjectionPoint,
  QuantAnalysis,
  QuantFactorScore,
  SignalDirection,
  SmartMoneyZone,
  SwingPivot,
  Timeframe,
} from '../types/market';

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

// Higher-Timeframe (1h / 4h) Trend & Structure Bias Analyzer
export function computeHigherTimeframeBias(
  candles: Candle[],
  interval: '1h' | '4h'
): MTFTimeframeBias | null {
  if (candles.length < 30) return null;
  const n = candles.length;
  const last = candles[n - 1];
  const ema9 = computeEMASeries(candles, 9);
  const ema21 = computeEMASeries(candles, 21);
  const ema55 = computeEMASeries(candles, 55);
  const rsiArr = computeRSISeries(candles, 14);

  const f = ema9[n - 1] ?? last.close;
  const m = ema21[n - 1] ?? last.close;
  const s = ema55[n - 1] ?? last.close;
  const rsi14 = rsiArr[n - 1] ?? 50;

  let score = 0;
  score += last.close > f ? 24 : -24;
  score += f > m ? 32 : -32;
  score += m > s ? 26 : -26;
  score += clamp((rsi14 - 50) * 0.9, -18, 18);

  const trend: MTFTimeframeBias['trend'] =
    score >= 18 ? 'BULLISH' : score <= -18 ? 'BEARISH' : 'NEUTRAL';

  return {
    interval,
    trend,
    emaFast: f,
    emaSlow: m,
    rsi14: Number(rsi14.toFixed(1)),
    score: Math.round(clamp(score, -100, 100)),
  };
}

// Time-Normalized Volume Ratio: compares last 2 completed bars + elapsed-adjusted current bar against 20-bar average
export function computeTimeAdjustedVolumeRatio(candles: Candle[]): number {
  if (candles.length < 6) return 1;
  const volLookback = candles.slice(-22, -2);
  const avgVol20 =
    volLookback.length > 0
      ? volLookback.reduce((sum, c) => sum + c.volume, 0) / volLookback.length
      : 1;
  if (avgVol20 <= 0) return 1;

  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const prev2 = candles[candles.length - 3];

  const barSec = Math.max(60, last.time - prev.time);
  const nowSec = Math.floor(Date.now() / 1000);
  const elapsedSec = Math.max(15, nowSec - last.time);
  const elapsedFrac = clamp(elapsedSec / barSec, 0.25, 1);
  // Project current live candle volume proportionally (capped at 2.4x raw volume to prevent early-bar noise spikes)
  const projectedCurrentVol = Math.min(last.volume / elapsedFrac, last.volume * 2.4);

  const peakVol = Math.max(
    prev.volume,
    prev2 ? prev2.volume * 0.92 : 0,
    projectedCurrentVol
  );
  return Number((peakVol / avgVol20).toFixed(2));
}

export interface BreakoutImpulseSignal {
  side: 'LONG' | 'SHORT' | null;
  strength: number; // 0..100
  movePct3Bars: number;
  volRatio: number;
  reasonAr: string;
  reasonEn: string;
}

// Detects genuine high-volume breakout impulses (e.g. BTC sudden pump/dump) so the engine reacts immediately instead of lagging behind 1h EMA
export function detectBreakoutImpulse(candles: Candle[]): BreakoutImpulseSignal {
  if (candles.length < 22) {
    return { side: null, strength: 0, movePct3Bars: 0, volRatio: 1, reasonAr: '', reasonEn: '' };
  }
  const n = candles.length;
  const last = candles[n - 1];
  const prev = candles[n - 2];
  const base3 = candles[Math.max(0, n - 4)];
  const atrSeries = computeATRSeries(candles, 14);
  const atr = atrSeries[Math.max(0, n - 3)] || atrSeries[n - 1] || last.close * 0.002;
  const volRatio = computeTimeAdjustedVolumeRatio(candles);

  // Recent 16-bar structural ceiling/floor excluding the last 2 breakout bars
  const lookback = candles.slice(Math.max(0, n - 18), n - 2);
  const recentHigh = lookback.reduce((m, c) => Math.max(m, c.high), 0);
  const recentLow = lookback.reduce((m, c) => Math.min(m, c.low), Infinity);

  const move3 = base3.close > 0 ? ((last.close - base3.close) / base3.close) * 100 : 0;
  const barRange = Math.max(last.high - last.low, prev.high - prev.low);
  const netBody = Math.max(Math.abs(last.close - last.open), Math.abs(prev.close - prev.open));
  const expansionAtr = Math.max(barRange, netBody * 1.15) / (atr || 1);

  const brokeHigh = last.close > recentHigh || prev.close > recentHigh;
  const brokeLow = last.close < recentLow || prev.close < recentLow;

  if ((brokeHigh || move3 >= 0.48) && move3 >= 0.28 && expansionAtr >= 1.45 && volRatio >= 1.15) {
    const strength = Math.round(clamp(55 + expansionAtr * 12 + volRatio * 10 + move3 * 18, 55, 98));
    return {
      side: 'LONG',
      strength,
      movePct3Bars: Number(move3.toFixed(2)),
      volRatio,
      reasonAr: `اندفاع اختراقي صعودي (+${move3.toFixed(2)}% · حجم ${volRatio.toFixed(2)}x)`,
      reasonEn: `Bullish breakout impulse (+${move3.toFixed(2)}% · vol ${volRatio.toFixed(2)}x)`,
    };
  }

  if ((brokeLow || move3 <= -0.48) && move3 <= -0.28 && expansionAtr >= 1.45 && volRatio >= 1.15) {
    const strength = Math.round(clamp(55 + expansionAtr * 12 + volRatio * 10 + Math.abs(move3) * 18, 55, 98));
    return {
      side: 'SHORT',
      strength,
      movePct3Bars: Number(move3.toFixed(2)),
      volRatio,
      reasonAr: `اندفاع كسري هبوطي (${move3.toFixed(2)}% · حجم ${volRatio.toFixed(2)}x)`,
      reasonEn: `Bearish breakdown impulse (${move3.toFixed(2)}% · vol ${volRatio.toFixed(2)}x)`,
    };
  }

  return {
    side: null,
    strength: 0,
    movePct3Bars: Number(move3.toFixed(2)),
    volRatio,
    reasonAr: '',
    reasonEn: '',
  };
}

export interface HarmonicDTargetResolution {
  takeProfit: number;
  usedHarmonicD: boolean;
  harmonicName: string | null;
  rawDPrice: number | null;
  targetPct: number;
}

/**
 * Safely aligns Take-Profit to the Harmonic XABCD Point-D leg completion target
 * (especially effective on 1m & 5m timeframes), with strict direction, fee-viability,
 * risk-reward, and max-distance guardrails so it falls back cleanly without breaking anything.
 */
export function resolveHarmonicDTarget(params: {
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  stopLoss: number;
  fallbackTp: number;
  harmonic?: HarmonicXABCD | null;
  interval: Timeframe;
  mode: MarketMode;
  atrPct?: number;
}): HarmonicDTargetResolution {
  const { side, entryPrice, stopLoss, fallbackTp, harmonic, interval, mode, atrPct = 0.6 } = params;
  const fallbackPct =
    entryPrice > 0 ? Math.abs((fallbackTp - entryPrice) / entryPrice) * 100 : 0;

  if (!harmonic || !Number.isFinite(entryPrice) || entryPrice <= 0) {
    return {
      takeProfit: fallbackTp,
      usedHarmonicD: false,
      harmonicName: null,
      rawDPrice: null,
      targetPct: Number(fallbackPct.toFixed(2)),
    };
  }

  const rawD = harmonic.points.D.price;
  if (!Number.isFinite(rawD) || rawD <= 0) {
    return {
      takeProfit: fallbackTp,
      usedHarmonicD: false,
      harmonicName: null,
      rawDPrice: null,
      targetPct: Number(fallbackPct.toFixed(2)),
    };
  }

  const wantLong = side === 'LONG';
  const dirAligned = wantLong ? rawD > entryPrice : rawD < entryPrice;
  if (!dirAligned) {
    return {
      takeProfit: fallbackTp,
      usedHarmonicD: false,
      harmonicName: null,
      rawDPrice: rawD,
      targetPct: Number(fallbackPct.toFixed(2)),
    };
  }

  // Front-run the exact D reversal tip by 4% of remaining C->D travel so exchange TP fills cleanly inside PRZ
  const snappedD = entryPrice + (rawD - entryPrice) * 0.96;
  const distPct = Math.abs(snappedD - entryPrice) / entryPrice;

  // Guard 1: Clear minimum fee-viable profit edge (~3x round-trip exchange fee)
  const minTpPct = mode === 'FUTURES' ? 0.0036 : 0.0065;
  // Guard 2: Realistic timeframe ceiling so huge X-A legs never set unreachable targets
  const maxTpPct =
    interval === '1m'
      ? Math.max(0.015, (atrPct / 100) * 4.8)
      : interval === '5m'
        ? Math.max(0.025, (atrPct / 100) * 5.2)
        : Math.max(0.04, (atrPct / 100) * 5.5);

  // Guard 3: Minimum Risk-Reward discipline against stopLoss
  const slDist = Math.abs(entryPrice - stopLoss);
  const dDist = Math.abs(snappedD - entryPrice);
  const minRr = interval === '1m' || interval === '5m' ? 0.8 : 0.95;
  const rrOk = slDist <= 0 || dDist >= slDist * minRr;

  if (distPct >= minTpPct && distPct <= maxTpPct && rrOk) {
    return {
      takeProfit: Number(snappedD.toPrecision(8)),
      usedHarmonicD: true,
      harmonicName: harmonic.name,
      rawDPrice: rawD,
      targetPct: Number((distPct * 100).toFixed(2)),
    };
  }

  return {
    takeProfit: fallbackTp,
    usedHarmonicD: false,
    harmonicName: null,
    rawDPrice: rawD,
    targetPct: Number(fallbackPct.toFixed(2)),
  };
}

export interface SniperAPlusReport {
  approved: boolean;
  grade: 'A++' | 'A+' | 'A' | 'REJECT';
  sniperScore: number; // 0-100
  side: 'LONG' | 'SHORT';
  leverage: number; // 10x, 12x, or 15x (capped by maxLeverageCap)
  entryPrice: number;
  stopLoss: number;
  slPct: number;
  partialTpPrice: number;
  partialTpPct: number;
  finalTpPrice: number;
  finalTpPct: number;
  usedHarmonicD: boolean;
  harmonicName: string | null;
  orderBookImbalance: number;
  reasonAr: string;
  reasonEn: string;
}

/**
 * Institutional A+ High-Conviction Sniper Evaluator (10x–15x Leverage):
 * Requires strict 5m + 15m + 1h triple alignment, real Orderbook liquidity support,
 * anti-chase pullback discipline, volume confirmation, controlled 0.45%–0.75% structural SL,
 * and 2-stage profit harvest (50% Partial TP + Harmonic D / Structural Runner TP).
 */
export function evaluateSniperAPlusSetup(params: {
  symbol: string;
  candles5m: Candle[];
  candles15m: Candle[];
  candles1h: Candle[];
  orderBookImbalance: number; // -100 to +100 from live orderbook depth
  fundingRate?: number;
  mode: MarketMode;
  maxLeverageCap: number;
  allowShorts: boolean;
  btcRegime?: 'BULL_PUMP' | 'BEAR_DUMP' | 'NEUTRAL';
}): SniperAPlusReport {
  const {
    symbol,
    candles5m,
    candles15m,
    candles1h,
    orderBookImbalance,
    fundingRate = 0,
    mode,
    maxLeverageCap,
    allowShorts,
    btcRegime = 'NEUTRAL',
  } = params;

  const reject = (
    side: 'LONG' | 'SHORT',
    score: number,
    reasonAr: string,
    reasonEn: string,
    entryPrice = 0
  ): SniperAPlusReport => ({
    approved: false,
    grade: 'REJECT',
    sniperScore: Math.round(clamp(score, 0, 100)),
    side,
    leverage: 10,
    entryPrice,
    stopLoss: entryPrice,
    slPct: 0.6,
    partialTpPrice: entryPrice,
    partialTpPct: 0.8,
    finalTpPrice: entryPrice,
    finalTpPct: 1.6,
    usedHarmonicD: false,
    harmonicName: null,
    orderBookImbalance,
    reasonAr,
    reasonEn,
  });

  if (candles5m.length < 35 || candles15m.length < 35 || candles1h.length < 35) {
    return reject('LONG', 0, 'بيانات الشموع غير مكتملة (5m/15m/1h)', 'Incomplete 5m/15m/1h candles');
  }

  const a5 = analyzeQuantSignal(candles5m, symbol, '5m', orderBookImbalance, fundingRate, mode);
  const a15 = analyzeQuantSignal(candles15m, symbol, '15m', orderBookImbalance, fundingRate, mode);
  const h1 = computeHigherTimeframeBias(candles1h, '1h');
  const imp5 = detectBreakoutImpulse(candles5m);
  const imp15 = detectBreakoutImpulse(candles15m);
  const entryPrice = a5.entryPrice;

  // 0. Slow-Mover / Fee-Drag Volatility Filter (avoid sluggish coins where spread + fees eat tight moves!)
  if (a5.indicators.atrPct < 0.18 && a15.indicators.atrPct < 0.30) {
    return reject(
      a5.netBias >= 0 ? 'LONG' : 'SHORT',
      30,
      `تذبذب منخفض جداً (${a15.indicators.atrPct.toFixed(2)}%) — العمولة تأكل الربح`,
      `Low volatility (${a15.indicators.atrPct.toFixed(2)}% ATR) — fee drag too high`,
      entryPrice
    );
  }

  // 1. Determine candidate direction from 5m + 15m agreement
  const bullAgree = a5.netBias >= 6 && a15.netBias >= 4;
  const bearAgree = a5.netBias <= -6 && a15.netBias <= -4;
  const strongImpLong = imp5.side === 'LONG' && imp5.strength >= 65 && a15.netBias >= -2;
  const strongImpShort = imp5.side === 'SHORT' && imp5.strength >= 65 && a15.netBias <= 2;

  let side: 'LONG' | 'SHORT' | null = null;
  if (bullAgree || strongImpLong) side = 'LONG';
  else if ((bearAgree || strongImpShort) && mode === 'FUTURES' && allowShorts) side = 'SHORT';

  if (!side) {
    const guessSide: 'LONG' | 'SHORT' = a5.netBias >= 0 ? 'LONG' : 'SHORT';
    return reject(
      guessSide,
      38,
      'لا يوجد توافق ثلاثي حاسم بين 5m و 15m',
      'No decisive 5m + 15m directional alignment',
      entryPrice
    );
  }

  const wantLong = side === 'LONG';

  // 2. BTC Leader Compass Protection (never fire 15x against a BTC dump/pump!)
  if ((btcRegime === 'BULL_PUMP' && !wantLong) || (btcRegime === 'BEAR_DUMP' && wantLong)) {
    return reject(
      side,
      40,
      'بوصلة البيتكوين الانفجارية معاكسة — ممنوع 15x عكس القائد',
      'Opposes BTC Leader impulse — 15x counter-wave blocked',
      entryPrice
    );
  }

  // 3. 1h Higher Timeframe Alignment (only override if BOTH 5m & 15m confirm explosive breakout)
  const h1Opposes = h1 ? (wantLong ? h1.trend === 'BEARISH' : h1.trend === 'BULLISH') : false;
  const h1Agrees = h1 ? (wantLong ? h1.trend === 'BULLISH' : h1.trend === 'BEARISH') : false;
  const dualBreakout =
    imp5.side === side && imp5.strength >= 72 && imp15.side === side && imp15.strength >= 65;

  if (h1Opposes && !dualBreakout) {
    return reject(
      side,
      45,
      'اتجاه فريم الساعة (1h) معاكس — القناص لا يدخل ضد الاتجاه',
      '1h HTF opposes — A+ Sniper requires trend confluence',
      entryPrice
    );
  }

  // 4. Real Orderbook Liquidity Wall Protection
  if (wantLong && orderBookImbalance < -10) {
    return reject(
      side,
      46,
      `جدار بيع في دفتر الأوامر (${orderBookImbalance.toFixed(0)}%) يمنع انطلاقة سريعة`,
      `Opposing sell wall in orderbook (${orderBookImbalance.toFixed(0)}%) blocks fast pump`,
      entryPrice
    );
  }
  if (!wantLong && orderBookImbalance > 10) {
    return reject(
      side,
      46,
      `جدار شراء في دفتر الأوامر (+${orderBookImbalance.toFixed(0)}%) يمنع هبوطاً سريعاً`,
      `Opposing buy wall in orderbook (+${orderBookImbalance.toFixed(0)}%) blocks fast drop`,
      entryPrice
    );
  }

  // 5. Anti-Chase Pullback / Retest Discipline (never chase an over-extended candle at 15x!)
  const atr5 = Math.max(entryPrice * 0.0012, a5.indicators.atr14);
  const signedDistEma9Atr = wantLong
    ? (entryPrice - a5.indicators.ema9) / atr5
    : (a5.indicators.ema9 - entryPrice) / atr5;

  if (signedDistEma9Atr > 1.55) {
    return reject(
      side,
      50,
      `مطاردة شمعة ممتدة (${signedDistEma9Atr.toFixed(1)}× ATR فوق المتوسط) — انتظر إعادة الاختبار`,
      `Over-extended chase (${signedDistEma9Atr.toFixed(1)}x ATR from EMA9) — wait for pullback`,
      entryPrice
    );
  }
  if ((wantLong && a5.indicators.rsi14 > 75) || (!wantLong && a5.indicators.rsi14 < 25)) {
    return reject(
      side,
      49,
      `تشبع حاد على فريم 5m (RSI ${a5.indicators.rsi14.toFixed(0)}) — خطر ارتداد فوري`,
      `Extreme 5m RSI (${a5.indicators.rsi14.toFixed(0)}) — high pullback risk at 15x`,
      entryPrice
    );
  }

  // 6. Real Volume Participation Check (5m or 15m time-adjusted volume >= 0.90x)
  const vol5 = computeTimeAdjustedVolumeRatio(candles5m);
  const vol15 = computeTimeAdjustedVolumeRatio(candles15m);
  const bestVol = Math.max(vol5, vol15);
  if (bestVol < 0.88) {
    return reject(
      side,
      52,
      `حجم السيولة غير كافٍ لانطلاقة سريعة (${bestVol.toFixed(2)}x < 0.88x)`,
      `Insufficient volume surge (${bestVol.toFixed(2)}x < 0.88x minimum)`,
      entryPrice
    );
  }

  // 7. Compute Institutional A+ Sniper Confluence Score (0-100)
  const baseConviction = a5.conviction * 0.52 + a15.conviction * 0.48;
  const h1Bonus = h1Agrees ? 8 : 2;
  const obAligned = wantLong ? orderBookImbalance : -orderBookImbalance;
  const obBonus = obAligned >= 18 ? 9 : obAligned >= 6 ? 5 : 1;
  const sweetSpotPullback = signedDistEma9Atr >= -0.45 && signedDistEma9Atr <= 0.85;
  const pullbackBonus = sweetSpotPullback ? 7 : 2;
  const volBonus = bestVol >= 1.45 ? 7 : bestVol >= 1.1 ? 4 : 1;
  const btcBonus =
    (btcRegime === 'BULL_PUMP' && wantLong) || (btcRegime === 'BEAR_DUMP' && !wantLong) ? 5 : 0;

  // Check if Harmonic D aligns with direction
  const harmonicDirAligned =
    a5.patterns.harmonic !== null &&
    (wantLong
      ? a5.patterns.harmonic.points.D.price > entryPrice
      : a5.patterns.harmonic.points.D.price < entryPrice);
  const harmonicBonus = harmonicDirAligned ? 4 : 0;

  const sniperScore = Math.round(
    clamp(baseConviction + h1Bonus + obBonus + pullbackBonus + volBonus + btcBonus + harmonicBonus, 0, 99)
  );

  if (sniperScore < 72) {
    return reject(
      side,
      sniperScore,
      `درجة القناص ${sniperScore}/100 أقل من معيار النخبة A (72+)`,
      `Sniper score ${sniperScore}/100 below A-grade threshold (72+)`,
      entryPrice
    );
  }

  // 8. Tight Structural Stop-Loss strictly bounded to [0.45%, 0.75%] for safe 10x–15x risk control
  const recent6 = candles5m.slice(-6);
  const swingLow = Math.min(...recent6.map((c) => c.low));
  const swingHigh = Math.max(...recent6.map((c) => c.high));
  const rawStructSlPct = wantLong
    ? (entryPrice - (swingLow - atr5 * 0.18)) / entryPrice
    : (swingHigh + atr5 * 0.18 - entryPrice) / entryPrice;
  const slPctDec = clamp(
    Number.isFinite(rawStructSlPct) && rawStructSlPct > 0 ? rawStructSlPct : 0.0058,
    0.0045,
    0.0075
  );
  const stopLoss = wantLong ? entryPrice * (1 - slPctDec) : entryPrice * (1 + slPctDec);

  // 9. Dynamic 10x–15x Leverage Scaling by Elite Sniper Grade
  const grade: SniperAPlusReport['grade'] =
    sniperScore >= 89 ? 'A++' : sniperScore >= 81 ? 'A+' : 'A';
  const targetLev = grade === 'A++' ? 15 : grade === 'A+' ? 12 : 10;
  // Also enforce liquidation safety ceiling so SL is always < 55% of liquidation distance
  const liqSafeLev = Math.max(10, Math.min(15, Math.floor(0.45 / slPctDec)));
  const leverage =
    mode === 'SPOT' ? 1 : Math.max(10, Math.min(targetLev, liqSafeLev, Math.max(10, maxLeverageCap)));

  // 10. Two-Stage Profit Targets:
  // Stage 1 (50% Partial Harvest): +0.75% to +0.95% (+9% to +14% ROE quickly!)
  const partialTpDec = clamp(slPctDec * 1.45, 0.0075, 0.0098);
  const partialTpPrice = wantLong
    ? entryPrice * (1 + partialTpDec)
    : Math.max(0.000001, entryPrice * (1 - partialTpDec));

  // Stage 2 (Final Runner Target): Prefer 5m or 15m Harmonic D leg when >= 1.25%, else 2.6x SL structural target
  const fallbackFinalDec = clamp(slPctDec * 2.75, 0.0145, 0.0235);
  const fallbackFinalTp = wantLong
    ? entryPrice * (1 + fallbackFinalDec)
    : Math.max(0.000001, entryPrice * (1 - fallbackFinalDec));

  const h5 = resolveHarmonicDTarget({
    side,
    entryPrice,
    stopLoss,
    fallbackTp: fallbackFinalTp,
    harmonic: a5.patterns.harmonic,
    interval: '5m',
    mode,
    atrPct: a5.indicators.atrPct,
  });
  const h15 =
    !h5.usedHarmonicD
      ? resolveHarmonicDTarget({
          side,
          entryPrice,
          stopLoss,
          fallbackTp: fallbackFinalTp,
          harmonic: a15.patterns.harmonic,
          interval: '15m',
          mode,
          atrPct: a15.indicators.atrPct,
        })
      : h5;

  const chosenHarmonic = h5.usedHarmonicD && h5.targetPct >= 1.2 ? h5 : h15.usedHarmonicD && h15.targetPct >= 1.2 ? h15 : null;
  const finalTpPrice = chosenHarmonic ? chosenHarmonic.takeProfit : fallbackFinalTp;
  const finalTpPct = Number((Math.abs(finalTpPrice - entryPrice) / entryPrice * 100).toFixed(2));

  return {
    approved: true,
    grade,
    sniperScore,
    side,
    leverage,
    entryPrice,
    stopLoss: Number(stopLoss.toPrecision(8)),
    slPct: Number((slPctDec * 100).toFixed(2)),
    partialTpPrice: Number(partialTpPrice.toPrecision(8)),
    partialTpPct: Number((partialTpDec * 100).toFixed(2)),
    finalTpPrice: Number(finalTpPrice.toPrecision(8)),
    finalTpPct,
    usedHarmonicD: Boolean(chosenHarmonic),
    harmonicName: chosenHarmonic?.harmonicName ?? null,
    orderBookImbalance,
    reasonAr: `إشارة قناص ${grade} (${sniperScore}/100) · توافق 5m/15m/1h + سيولة ${orderBookImbalance >= 0 ? '+' : ''}${orderBookImbalance.toFixed(0)}% · رافعة ${leverage}x`,
    reasonEn: `${grade} Sniper (${sniperScore}/100) · 5m/15m/1h + OB ${orderBookImbalance >= 0 ? '+' : ''}${orderBookImbalance.toFixed(0)}% · ${leverage}x`,
  };
}

export interface AdaptiveTradeDecision {
  approved: boolean;
  chosenMode: 'SNIPER_15X' | 'SWING' | 'SCALP' | 'NONE';
  chosenLabelAr: string;
  chosenLabelEn: string;
  grade: 'A++' | 'A+' | 'A' | 'B+' | 'B' | 'REJECT';
  score: number;
  side: 'LONG' | 'SHORT';
  leverage: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  partialTpPrice?: number;
  usedHarmonicD: boolean;
  harmonicName: string | null;
  strategyName: string;
  reasonAr: string;
  reasonEn: string;
}

/**
 * Auto-Adaptive Strategy Router:
 * Automatically evaluates every coin across 5m + 15m + 1h + real Orderbook liquidity + market regime,
 * and dynamically chooses the exact optimal mode:
 *   1. SNIPER_15X (10x–15x) — Elite A/A+/A++ triple confluence + orderbook backing + clean pullback
 *   2. SWING (5x–8x)        — Confirmed 15m+1h directional trend with ATR room & Harmonic D target
 *   3. SCALP (5x–7x)        — Range/squeeze fast momentum setup with quick target & tight protection
 */
export function selectAdaptiveTradeProfile(params: {
  symbol: string;
  candles5m: Candle[];
  candles15m: Candle[];
  candles1h: Candle[];
  orderBookImbalance: number;
  fundingRate?: number;
  mode: MarketMode;
  maxLeverageCap: number;
  minConviction: number;
  allowShorts: boolean;
  btcRegime?: 'BULL_PUMP' | 'BEAR_DUMP' | 'NEUTRAL';
}): AdaptiveTradeDecision {
  const {
    symbol,
    candles5m,
    candles15m,
    candles1h,
    orderBookImbalance,
    fundingRate = 0,
    mode,
    maxLeverageCap,
    minConviction,
    allowShorts,
    btcRegime = 'NEUTRAL',
  } = params;

  const reject = (
    reasonAr: string,
    reasonEn: string,
    score = 0,
    side: 'LONG' | 'SHORT' = 'LONG',
    entryPrice = 0
  ): AdaptiveTradeDecision => ({
    approved: false,
    chosenMode: 'NONE',
    chosenLabelAr: 'انتظار',
    chosenLabelEn: 'Standby',
    grade: 'REJECT',
    score: Math.round(clamp(score, 0, 100)),
    side,
    leverage: 1,
    entryPrice,
    stopLoss: entryPrice,
    takeProfit: entryPrice,
    usedHarmonicD: false,
    harmonicName: null,
    strategyName: 'AUTO_ADAPTIVE_HOLD',
    reasonAr,
    reasonEn,
  });

  if (candles5m.length < 35 || candles15m.length < 35 || candles1h.length < 35) {
    return reject('بيانات الشموع غير مكتملة', 'Incomplete multi-timeframe candles');
  }

  // Tier 1: Check Elite A+ Sniper (10x–15x) first!
  const sniper = evaluateSniperAPlusSetup({
    symbol,
    candles5m,
    candles15m,
    candles1h,
    orderBookImbalance,
    fundingRate,
    mode,
    maxLeverageCap,
    allowShorts,
    btcRegime,
  });

  if (sniper.approved) {
    return {
      approved: true,
      chosenMode: 'SNIPER_15X',
      chosenLabelAr: `قناص ${sniper.grade} (${sniper.leverage}x)`,
      chosenLabelEn: `Sniper ${sniper.grade} (${sniper.leverage}x)`,
      grade: sniper.grade,
      score: sniper.sniperScore,
      side: sniper.side,
      leverage: sniper.leverage,
      entryPrice: sniper.entryPrice,
      stopLoss: sniper.stopLoss,
      takeProfit: sniper.finalTpPrice,
      partialTpPrice: sniper.partialTpPrice,
      usedHarmonicD: sniper.usedHarmonicD,
      harmonicName: sniper.harmonicName,
      strategyName: sniper.usedHarmonicD
        ? `AUTO_SNIPER_${sniper.grade}_HARMONIC_D`
        : `AUTO_SNIPER_${sniper.grade}`,
      reasonAr: `اختيار تلقائي → قناص ${sniper.grade} (${sniper.sniperScore}/100 · رافعة ${sniper.leverage}x · سيولة ${orderBookImbalance >= 0 ? '+' : ''}${orderBookImbalance.toFixed(0)}%)`,
      reasonEn: `Auto-Routed → Sniper ${sniper.grade} (${sniper.sniperScore}/100 · ${sniper.leverage}x · OB ${orderBookImbalance >= 0 ? '+' : ''}${orderBookImbalance.toFixed(0)}%)`,
    };
  }

  // Analyze 5m, 15m, and 1h for Tier 2 (Quant Swing) vs Tier 3 (Fast Scalp)
  const a5 = analyzeQuantSignal(candles5m, symbol, '5m', orderBookImbalance, fundingRate, mode);
  const a15 = analyzeQuantSignal(candles15m, symbol, '15m', orderBookImbalance, fundingRate, mode);
  const h1 = computeHigherTimeframeBias(candles1h, '1h');
  const imp5 = detectBreakoutImpulse(candles5m);
  const imp15 = detectBreakoutImpulse(candles15m);
  const entryPrice = a5.entryPrice;

  // Slow-Mover / Fee-Drag Volatility Filter (skip ultra-flat coins like sluggish TRX on tight intraday moves)
  if (a5.indicators.atrPct < 0.18 && a15.indicators.atrPct < 0.30) {
    return reject(
      `عملة بطيئة التذبذب (${a15.indicators.atrPct.toFixed(2)}% ATR) — الأولوية لعملات أنشط`,
      `Sluggish volatility (${a15.indicators.atrPct.toFixed(2)}% ATR) — skipping fee-drag coin`,
      30,
      a15.netBias >= 0 ? 'LONG' : 'SHORT',
      entryPrice
    );
  }

  // Determine direction from live momentum & BTC leader compass
  let side: 'LONG' | 'SHORT' | null = null;
  if (imp15.side === 'LONG' && imp15.strength >= 60) side = 'LONG';
  else if (imp15.side === 'SHORT' && imp15.strength >= 60 && mode === 'FUTURES' && allowShorts) side = 'SHORT';
  else if (btcRegime === 'BULL_PUMP' && a15.netBias >= 3) side = 'LONG';
  else if (btcRegime === 'BEAR_DUMP' && a15.netBias <= -3 && mode === 'FUTURES' && allowShorts) side = 'SHORT';
  else if (a15.netBias >= 8 && a5.netBias >= 0) side = 'LONG';
  else if (a15.netBias <= -8 && a5.netBias <= 0 && mode === 'FUTURES' && allowShorts) side = 'SHORT';
  else if (imp5.side === 'LONG' && imp5.strength >= 64) side = 'LONG';
  else if (imp5.side === 'SHORT' && imp5.strength >= 64 && mode === 'FUTURES' && allowShorts) side = 'SHORT';

  if (!side) {
    return reject(
      sniper.reasonAr || 'حيادي بدون زخم واضح',
      sniper.reasonEn || 'Neutral momentum',
      Math.max(a5.conviction, a15.conviction),
      a15.netBias >= 0 ? 'LONG' : 'SHORT',
      entryPrice
    );
  }

  const wantLong = side === 'LONG';

  // Never trade against BTC Leader impulse or a heavy opposing orderbook wall
  if ((btcRegime === 'BULL_PUMP' && !wantLong) || (btcRegime === 'BEAR_DUMP' && wantLong)) {
    return reject('معاكس لبوصلة البيتكوين الانفجارية', 'Opposes BTC leader impulse', a15.conviction, side, entryPrice);
  }
  if ((wantLong && orderBookImbalance < -22) || (!wantLong && orderBookImbalance > 22)) {
    return reject(
      `جدار معاكس في دفتر الأوامر (${orderBookImbalance.toFixed(0)}%)`,
      `Opposing orderbook wall (${orderBookImbalance.toFixed(0)}%)`,
      a15.conviction,
      side,
      entryPrice
    );
  }

  const h1Opposes = h1 ? (wantLong ? h1.trend === 'BEARISH' : h1.trend === 'BULLISH') : false;
  const h1Agrees = h1 ? (wantLong ? h1.trend === 'BULLISH' : h1.trend === 'BEARISH') : false;
  const btcSupports =
    (btcRegime === 'BULL_PUMP' && wantLong) || (btcRegime === 'BEAR_DUMP' && !wantLong);
  const hasImpulse =
    (imp15.side === side && imp15.strength >= 62) ||
    (imp5.side === side && imp5.strength >= 65) ||
    (btcSupports && a15.netBias * (wantLong ? 1 : -1) >= 4);

  const vol5 = computeTimeAdjustedVolumeRatio(candles5m);
  const vol15 = computeTimeAdjustedVolumeRatio(candles15m);
  const bestVol = Math.max(vol5, vol15);
  const combinedScore = Math.round(clamp(Math.max(a15.conviction, a5.conviction, imp5.strength, imp15.strength), 0, 96));

  // Tier 2: QUANT SWING (5x–8x) — Confirmed directional trend on 15m + 1h with room to run!
  const swingThreshold = Math.min(minConviction, 60);
  const swingQualifies =
    !h1Opposes &&
    (h1Agrees || a15.regime === 'TRENDING' || hasImpulse) &&
    combinedScore >= swingThreshold &&
    bestVol >= (hasImpulse ? 0.72 : 0.85) &&
    a15.indicators.atrPct >= 0.35;

  if (swingQualifies) {
    const swingLev =
      mode === 'SPOT'
        ? 1
        : Math.min(
            Math.max(5, Math.min(8, Math.max(a15.recommendedLeverage, combinedScore >= 72 ? 8 : 6))),
            maxLeverageCap
          );
    const tpPct = Math.max(0.0155, (a15.indicators.atrPct / 100) * 2.4);
    const slPct = Math.max(0.01, Math.min(0.018, (a15.indicators.atrPct / 100) * 1.4));
    const stopLoss = wantLong ? entryPrice * (1 - slPct) : entryPrice * (1 + slPct);
    const baseTp = wantLong ? entryPrice * (1 + tpPct) : Math.max(0.000001, entryPrice * (1 - tpPct));
    const h15 = resolveHarmonicDTarget({
      side,
      entryPrice,
      stopLoss,
      fallbackTp: baseTp,
      harmonic: a15.patterns.harmonic,
      interval: '15m',
      mode,
      atrPct: a15.indicators.atrPct,
    });

    return {
      approved: true,
      chosenMode: 'SWING',
      chosenLabelAr: `تأرجح كمي (${swingLev}x)`,
      chosenLabelEn: `Quant Swing (${swingLev}x)`,
      grade: 'B+',
      score: combinedScore,
      side,
      leverage: swingLev,
      entryPrice,
      stopLoss: Number(stopLoss.toPrecision(8)),
      takeProfit: Number(h15.takeProfit.toPrecision(8)),
      usedHarmonicD: h15.usedHarmonicD,
      harmonicName: h15.harmonicName,
      strategyName: h15.usedHarmonicD ? 'AUTO_SWING_HARMONIC_D' : 'AUTO_QUANT_SWING',
      reasonAr: `اختيار تلقائي → تأرجح كمي (يقين ${combinedScore}% · توافق 15m/1h · رافعة ${swingLev}x)`,
      reasonEn: `Auto-Routed → Quant Swing (${combinedScore}% conviction · 15m/1h trend · ${swingLev}x)`,
    };
  }

  // Tier 3: QUICK SCALP (5x–7x) — Fast range/squeeze or momentum wave with quick target!
  const scalpQualifies =
    (!h1Opposes || hasImpulse) &&
    combinedScore >= 53 &&
    bestVol >= (hasImpulse ? 0.65 : 0.74);

  if (scalpQualifies) {
    const scalpLev =
      mode === 'SPOT'
        ? 1
        : Math.min(Math.max(5, Math.min(7, combinedScore >= 66 ? 7 : 6)), maxLeverageCap);
    const tpPct = 0.0062;
    const slPct = 0.0038;
    const stopLoss = wantLong ? entryPrice * (1 - slPct) : entryPrice * (1 + slPct);
    const baseTp = wantLong ? entryPrice * (1 + tpPct) : Math.max(0.000001, entryPrice * (1 - tpPct));
    const h5 = resolveHarmonicDTarget({
      side,
      entryPrice,
      stopLoss,
      fallbackTp: baseTp,
      harmonic: a5.patterns.harmonic,
      interval: '5m',
      mode,
      atrPct: a5.indicators.atrPct,
    });

    return {
      approved: true,
      chosenMode: 'SCALP',
      chosenLabelAr: `قنص سريع (${scalpLev}x)`,
      chosenLabelEn: `Quick Scalp (${scalpLev}x)`,
      grade: 'B',
      score: combinedScore,
      side,
      leverage: scalpLev,
      entryPrice,
      stopLoss: Number(stopLoss.toPrecision(8)),
      takeProfit: Number(h5.takeProfit.toPrecision(8)),
      usedHarmonicD: h5.usedHarmonicD,
      harmonicName: h5.harmonicName,
      strategyName: h5.usedHarmonicD ? 'AUTO_SCALP_HARMONIC_D' : 'AUTO_QUICK_SCALP',
      reasonAr: `اختيار تلقائي → قنص سريع (يقين ${combinedScore}% · زخم لحظي · رافعة ${scalpLev}x)`,
      reasonEn: `Auto-Routed → Quick Scalp (${combinedScore}% conviction · fast momentum · ${scalpLev}x)`,
    };
  }

  return reject(
    h1Opposes
      ? 'فريم 1h معاكس بدون اختراق كافٍ'
      : bestVol < 0.74
        ? `حجم السيولة ضعيف (${bestVol.toFixed(2)}x)`
        : `يقين ${combinedScore}% غير كافٍ للدخول`,
    h1Opposes
      ? '1h counter-trend without breakout'
      : bestVol < 0.74
        ? `Low volume (${bestVol.toFixed(2)}x)`
        : `Conviction ${combinedScore}% below threshold`,
    combinedScore,
    side,
    entryPrice
  );
}

// Pre-Trade Institutional Guard: 1h/4h MTF Confluence + Breakout Impulse Override + Volume Surge + Net Profit After Fees
export function evaluatePreTradeGate(params: {
  side: 'LONG' | 'SHORT';
  mode: MarketMode;
  marginUsd: number;
  leverage: number;
  entryPrice: number;
  takeProfit: number;
  candles: Candle[];
  candles1h: Candle[];
  candles4h: Candle[];
}): PreTradeGateReport {
  const { side, mode, marginUsd, leverage, entryPrice, takeProfit, candles, candles1h, candles4h } =
    params;

  // 1. MTF 1h & 4h Confluence Check (with Live Breakout Impulse Override so fresh pumps aren't blocked by lagging HTF!)
  const mtf1h = computeHigherTimeframeBias(candles1h, '1h');
  const mtf4h = computeHigherTimeframeBias(candles4h, '4h');
  const impulse = detectBreakoutImpulse(candles);
  const impulseMatchesSide = impulse.side === side && impulse.strength >= 65;
  const wantBull = side === 'LONG';

  let mtfAligned = true;
  let mtfReasonAr = 'متوافق مع اتجاه الفريمات الأعلى (1h و 4h)';
  let mtfReasonEn = 'Aligned with 1h & 4h HTF structure';

  if (impulseMatchesSide) {
    mtfAligned = true;
    mtfReasonAr = `تجاوز ذكي للزخم: ${impulse.reasonAr}`;
    mtfReasonEn = `Breakout override: ${impulse.reasonEn}`;
  } else if (mtf1h && mtf4h) {
    const h1Opposes = wantBull ? mtf1h.trend === 'BEARISH' : mtf1h.trend === 'BULLISH';
    const h4Opposes = wantBull ? mtf4h.trend === 'BEARISH' : mtf4h.trend === 'BULLISH';
    const h1Agrees = wantBull ? mtf1h.trend === 'BULLISH' : mtf1h.trend === 'BEARISH';
    const h4Agrees = wantBull ? mtf4h.trend === 'BULLISH' : mtf4h.trend === 'BEARISH';

    if (h1Opposes && h4Opposes) {
      mtfAligned = false;
      mtfReasonAr = `تعارض حاد: فريم 1h و 4h ضد اتجاه ${side}`;
      mtfReasonEn = `Counter-trend blocked: 1h & 4h oppose ${side}`;
    } else if (h4Opposes && !h1Agrees) {
      mtfAligned = false;
      mtfReasonAr = `فريم 4h معاكس بدون تأكيد انعكاس على 1h`;
      mtfReasonEn = `4h HTF opposes without 1h reversal confirmation`;
    } else if (h1Agrees && h4Agrees) {
      mtfAligned = true;
      mtfReasonAr = `توافق كامل: 1h و 4h يدعمان ${side}`;
      mtfReasonEn = `Full MTF alignment: 1h & 4h support ${side}`;
    } else {
      mtfAligned = true;
      mtfReasonAr = `توافق جزئي مقبول (1h: ${mtf1h.trend} / 4h: ${mtf4h.trend})`;
      mtfReasonEn = `Partial HTF support (1h: ${mtf1h.trend} / 4h: ${mtf4h.trend})`;
    }
  } else {
    mtfReasonAr = 'جارٍ تحميل بيانات فريم 1h و 4h...';
    mtfReasonEn = 'Syncing 1h & 4h higher timeframes...';
  }

  // 2. Time-Adjusted Breakout Volume & Taker Orderflow Check
  const recentBars = candles.slice(-3);
  const volumeRatio = computeTimeAdjustedVolumeRatio(candles);

  let recentTotalVol = 0;
  let recentTakerBuy = 0;
  for (const c of recentBars) {
    recentTotalVol += c.volume;
    recentTakerBuy += c.takerBuyBase ?? c.volume * (c.close >= c.open ? 0.56 : 0.44);
  }
  const takerBuyPct = recentTotalVol > 0 ? Number(((recentTakerBuy / recentTotalVol) * 100).toFixed(1)) : 50;

  const flowSupportsSide = wantBull ? takerBuyPct >= 46 : takerBuyPct <= 54;
  const volumeConfirmed = volumeRatio >= 0.85 && flowSupportsSide;
  const volumeReasonAr = volumeConfirmed
    ? `حجم متوازن وقوي (${volumeRatio}x المتوسط) وسيولة داعمة (${takerBuyPct}%)`
    : volumeRatio < 0.85
      ? `حجم التداول ضعيف (${volumeRatio}x < 0.85x المطلوب)`
      : `تدفق السيولة الفورية (${takerBuyPct}%) لا يدعم ${side}`;
  const volumeReasonEn = volumeConfirmed
    ? `Volume confirmed (${volumeRatio}x avg · ${takerBuyPct}% taker buy)`
    : volumeRatio < 0.85
      ? `Low volume (${volumeRatio}x < 0.85x minimum)`
      : `Taker orderflow (${takerBuyPct}%) disagrees with ${side}`;

  // 3. Net Fee & Expected Profit Edge Calculator (Round-trip Exchange Fee + Slippage Buffer)
  const effLev = mode === 'SPOT' ? 1 : Math.max(1, leverage);
  const notionalUsd = marginUsd * effLev;
  // Binance standard taker fees + realistic 0.02% slippage cushion:
  // Futures: 0.05% entry + 0.05% exit + 0.02% slip = 0.12% round-trip
  // Spot: 0.10% entry + 0.10% exit + 0.02% slip = 0.22% round-trip
  const roundTripFeeRate = mode === 'FUTURES' ? 0.0012 : 0.0022;
  const roundTripFeeUsd = Number((notionalUsd * roundTripFeeRate).toFixed(3));

  const movePct =
    entryPrice > 0
      ? Math.max(
          0,
          wantBull
            ? (takeProfit - entryPrice) / entryPrice
            : (entryPrice - takeProfit) / entryPrice
        )
      : 0;
  const grossTpProfitUsd = Number((notionalUsd * movePct).toFixed(3));
  const netTpProfitUsd = Number((grossTpProfitUsd - roundTripFeeUsd).toFixed(3));
  const feeSharePct =
    grossTpProfitUsd > 0 ? Number(clamp((roundTripFeeUsd / grossTpProfitUsd) * 100, 0, 100).toFixed(1)) : 100;

  // Require positive net profit AND round-trip fees consuming <= 35% of gross expected TP gain
  const feeViable = netTpProfitUsd > 0.08 && feeSharePct <= 35;
  const feeReasonAr = feeViable
    ? `ربح صافي متوقع +$${netTpProfitUsd.toFixed(2)} بعد خصم عمولة $${roundTripFeeUsd.toFixed(2)} (${feeSharePct}%)`
    : `العمولة ($${roundTripFeeUsd.toFixed(2)}) تستهلك ${feeSharePct}% من الهدف — صافي غير مجدٍ ($${netTpProfitUsd.toFixed(2)})`;
  const feeReasonEn = feeViable
    ? `Net TP +$${netTpProfitUsd.toFixed(2)} after $${roundTripFeeUsd.toFixed(2)} est. fee (${feeSharePct}% drag)`
    : `Fees ($${roundTripFeeUsd.toFixed(2)}) eat ${feeSharePct}% of target — low net edge ($${netTpProfitUsd.toFixed(2)})`;

  return {
    side,
    mtf1h,
    mtf4h,
    mtfAligned,
    mtfReasonAr,
    mtfReasonEn,
    volumeRatio,
    takerBuyPct,
    volumeConfirmed,
    volumeReasonAr,
    volumeReasonEn,
    notionalUsd: Number(notionalUsd.toFixed(2)),
    roundTripFeeUsd,
    grossTpProfitUsd,
    netTpProfitUsd,
    feeSharePct,
    feeViable,
    feeReasonAr,
    feeReasonEn,
    allPassed: mtfAligned && volumeConfirmed && feeViable,
  };
}

export function computeEMASeries(candles: Candle[], period: number): number[] {
  const result: number[] = new Array(candles.length).fill(0);
  if (candles.length === 0) return result;
  const k = 2 / (period + 1);
  let ema = candles[0].close;
  result[0] = ema;
  for (let i = 1; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    result[i] = ema;
  }
  return result;
}

export function computeRSISeries(candles: Candle[], period = 14): number[] {
  const result: number[] = new Array(candles.length).fill(50);
  if (candles.length <= period) return result;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;
  result[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    result[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return result;
}

export function computeATRSeries(candles: Candle[], period = 14): number[] {
  const result: number[] = new Array(candles.length).fill(0);
  if (candles.length < 2) return result;
  const trs: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const pc = candles[i - 1].close;
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  let atr = trs.slice(0, Math.min(period, trs.length)).reduce((a, b) => a + b, 0) / Math.min(period, trs.length);
  for (let i = 0; i < candles.length; i++) {
    if (i < period) {
      result[i] = atr;
    } else {
      atr = (atr * (period - 1) + trs[i]) / period;
      result[i] = atr;
    }
  }
  return result;
}

// Rescaled Range (R/S) Hurst Exponent estimation on log returns
export function computeHurstExponent(closes: number[]): number {
  const n = closes.length;
  if (n < 40) return 0.5;
  const returns: number[] = [];
  for (let i = 1; i < n; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      returns.push(Math.log(closes[i] / closes[i - 1]));
    }
  }
  const lags = [8, 16, 32, 64].filter((lag) => lag <= Math.floor(returns.length / 2));
  if (lags.length < 2) return 0.5;

  const logLags: number[] = [];
  const logRS: number[] = [];

  for (const lag of lags) {
    const chunks = Math.floor(returns.length / lag);
    let rsSum = 0;
    let validChunks = 0;
    for (let c = 0; c < chunks; c++) {
      const slice = returns.slice(c * lag, (c + 1) * lag);
      const mean = slice.reduce((a, b) => a + b, 0) / lag;
      let cum = 0;
      let minCum = 0;
      let maxCum = 0;
      let sqSum = 0;
      for (const r of slice) {
        const d = r - mean;
        cum += d;
        if (cum < minCum) minCum = cum;
        if (cum > maxCum) maxCum = cum;
        sqSum += d * d;
      }
      const std = Math.sqrt(sqSum / lag);
      const range = maxCum - minCum;
      if (std > 1e-10 && range > 0) {
        rsSum += range / std;
        validChunks++;
      }
    }
    if (validChunks > 0) {
      logLags.push(Math.log(lag));
      logRS.push(Math.log(rsSum / validChunks));
    }
  }

  if (logLags.length < 2) return 0.5;
  const mx = logLags.reduce((a, b) => a + b, 0) / logLags.length;
  const my = logRS.reduce((a, b) => a + b, 0) / logRS.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < logLags.length; i++) {
    num += (logLags[i] - mx) * (logRS[i] - my);
    den += (logLags[i] - mx) ** 2;
  }
  if (den === 0) return 0.5;
  return clamp(num / den, 0.15, 0.88);
}

// Discrete Fourier Transform dominant cycle extractor on detrended prices
export function detectDominantCycle(closes: number[]): {
  periodBars: number;
  phaseDeg: number;
  barsToInflection: number;
  cycleBias: number; // -100 to +100
} {
  const windowSize = Math.min(closes.length, 160);
  if (windowSize < 32) {
    return { periodBars: 24, phaseDeg: 90, barsToInflection: 6, cycleBias: 0 };
  }
  const slice = closes.slice(-windowSize);
  // Linear detrend
  const first = slice[0];
  const slope = (slice[windowSize - 1] - first) / (windowSize - 1);
  const detrended = slice.map((v, i) => v - (first + slope * i));

  let bestPeriod = 24;
  let bestPower = -1;
  let bestPhase = 0;

  const minP = 8;
  const maxP = Math.min(64, Math.floor(windowSize / 2));

  for (let p = minP; p <= maxP; p++) {
    let re = 0;
    let im = 0;
    const freq = (2 * Math.PI) / p;
    for (let t = 0; t < windowSize; t++) {
      // Hann window reduces spectral leakage
      const hann = 0.5 * (1 - Math.cos((2 * Math.PI * t) / (windowSize - 1)));
      const x = detrended[t] * hann;
      re += x * Math.cos(freq * t);
      im -= x * Math.sin(freq * t);
    }
    const power = re * re + im * im;
    if (power > bestPower) {
      bestPower = power;
      bestPeriod = p;
      // Phase at the latest bar (t = windowSize - 1)
      const basePhase = Math.atan2(im, re);
      const currentAngle = (freq * (windowSize - 1) + basePhase) % (2 * Math.PI);
      bestPhase = currentAngle < 0 ? currentAngle + 2 * Math.PI : currentAngle;
    }
  }

  const phaseDeg = (bestPhase * 180) / Math.PI;
  // Cosine derivative (-sin) indicates rising vs falling harmonic leg
  const harmonicSlope = -Math.sin(bestPhase);
  const cycleBias = clamp(harmonicSlope * 100, -100, 100);
  // Distance to next trough (180 deg) or peak (360 deg)
  const distToHalf = phaseDeg < 180 ? 180 - phaseDeg : 360 - phaseDeg;
  const barsToInflection = Math.max(1, Math.round((distToHalf / 360) * bestPeriod));

  return {
    periodBars: bestPeriod,
    phaseDeg: Number(phaseDeg.toFixed(1)),
    barsToInflection,
    cycleBias,
  };
}

// Volume Profile Point of Control (VPOC) over recent 120 bars
function computeVPOC(candles: Candle[]): number {
  const slice = candles.slice(-120);
  if (slice.length === 0) return 0;
  let minP = Number.POSITIVE_INFINITY;
  let maxP = 0;
  for (const c of slice) {
    if (c.low < minP) minP = c.low;
    if (c.high > maxP) maxP = c.high;
  }
  const bins = 24;
  const step = (maxP - minP) / bins || 1;
  const hist = new Array(bins).fill(0);
  for (const c of slice) {
    const mid = (c.high + c.low + c.close) / 3;
    const idx = clamp(Math.floor((mid - minP) / step), 0, bins - 1);
    hist[idx] += c.volume;
  }
  let maxVol = -1;
  let bestIdx = 0;
  for (let i = 0; i < bins; i++) {
    if (hist[i] > maxVol) {
      maxVol = hist[i];
      bestIdx = i;
    }
  }
  return minP + (bestIdx + 0.5) * step;
}

export function analyzeQuantSignal(
  candles: Candle[],
  symbol: string,
  interval: Timeframe,
  orderbookImbalance = 0,
  fundingRate = 0,
  preferredMode: MarketMode = 'FUTURES'
): QuantAnalysis {
  const n = candles.length;
  const last = candles[n - 1];
  const lastPrice = last?.close ?? 0;
  const closes = candles.map((c) => c.close);

  const ema9Arr = computeEMASeries(candles, 9);
  const ema21Arr = computeEMASeries(candles, 21);
  const ema55Arr = computeEMASeries(candles, 55);
  const ema200Arr = computeEMASeries(candles, 200);
  const rsiArr = computeRSISeries(candles, 14);
  const atrArr = computeATRSeries(candles, 14);

  const ema12 = computeEMASeries(candles, 12);
  const ema26 = computeEMASeries(candles, 26);
  const macdSeries = ema12.map((v, i) => v - ema26[i]);
  const signalK = 2 / (9 + 1);
  let macdSig = macdSeries[0] ?? 0;
  const macdSigArr: number[] = [];
  for (let i = 0; i < macdSeries.length; i++) {
    macdSig = macdSeries[i] * signalK + macdSig * (1 - signalK);
    macdSigArr.push(macdSig);
  }

  const ema9 = ema9Arr[n - 1] ?? lastPrice;
  const ema21 = ema21Arr[n - 1] ?? lastPrice;
  const ema55 = ema55Arr[n - 1] ?? lastPrice;
  const ema200 = ema200Arr[n - 1] ?? lastPrice;
  const rsi14 = rsiArr[n - 1] ?? 50;
  const atr14 = atrArr[n - 1] ?? lastPrice * 0.015;
  const atrPct = lastPrice > 0 ? (atr14 / lastPrice) * 100 : 1.5;
  const macdLine = macdSeries[n - 1] ?? 0;
  const macdSignal = macdSigArr[n - 1] ?? 0;
  const macdHistogram = macdLine - macdSignal;
  const prevMacdHist = macdSeries[n - 2] !== undefined ? macdSeries[n - 2] - macdSigArr[n - 2] : 0;

  // Bollinger Bands (20, 2)
  const bbWin = closes.slice(-20);
  const bbMiddle = bbWin.reduce((a, b) => a + b, 0) / (bbWin.length || 1);
  const bbVar = bbWin.reduce((acc, v) => acc + (v - bbMiddle) ** 2, 0) / (bbWin.length || 1);
  const bbStd = Math.sqrt(bbVar);
  const bbUpper = bbMiddle + 2 * bbStd;
  const bbLower = bbMiddle - 2 * bbStd;
  const bbWidthPct = bbMiddle > 0 ? ((bbUpper - bbLower) / bbMiddle) * 100 : 4;
  const zScore = bbStd > 0 ? (lastPrice - bbMiddle) / bbStd : 0;

  // Rolling 48-bar VWAP
  const vwapSlice = candles.slice(-48);
  let pvSum = 0;
  let vSum = 0;
  let takerBuySum = 0;
  for (const c of vwapSlice) {
    const tp = (c.high + c.low + c.close) / 3;
    pvSum += tp * c.volume;
    vSum += c.volume;
    takerBuySum += c.takerBuyBase ?? c.volume * (c.close >= c.open ? 0.56 : 0.44);
  }
  const vwap = vSum > 0 ? pvSum / vSum : lastPrice;
  const takerBuyRatioPct = vSum > 0 ? (takerBuySum / vSum) * 100 : 50;
  const vpoc = computeVPOC(candles);

  // Statistical Persistence & Cyclical Harmonics
  const hurst = computeHurstExponent(closes);
  const cycle = detectDominantCycle(closes);

  // Market Structure (BOS / CHoCH via 20-bar & 50-bar pivot breaks)
  const prev20High = Math.max(...candles.slice(-22, -2).map((c) => c.high));
  const prev20Low = Math.min(...candles.slice(-22, -2).map((c) => c.low));
  let structureTag: QuantAnalysis['indicators']['structureTag'] = 'RANGE';
  let structureBias = 0;
  if (lastPrice > prev20High) {
    structureTag = ema21 >= ema55 ? 'BOS_BULL' : 'CHOCH_BULL';
    structureBias = ema21 >= ema55 ? 82 : 68;
  } else if (lastPrice < prev20Low) {
    structureTag = ema21 <= ema55 ? 'BOS_BEAR' : 'CHOCH_BEAR';
    structureBias = ema21 <= ema55 ? -82 : -68;
  } else {
    const posInRange = prev20High > prev20Low ? (lastPrice - prev20Low) / (prev20High - prev20Low) : 0.5;
    structureBias = (posInRange - 0.5) * 90;
  }

  // Factor 1: Trend Ribbon Alignment (-100 to +100)
  let trendBias = 0;
  if (lastPrice > ema9) trendBias += 22; else trendBias -= 22;
  if (ema9 > ema21) trendBias += 26; else trendBias -= 26;
  if (ema21 > ema55) trendBias += 26; else trendBias -= 26;
  if (lastPrice > ema200) trendBias += 26; else trendBias -= 26;

  // Factor 2: Momentum Impulse (-100 to +100)
  const rsiComponent =
    hurst < 0.46
      ? clamp((50 - rsi14) * 2.4, -70, 70) // Mean reversion favors oversold buys
      : clamp((rsi14 - 50) * 2.1, -65, 65); // Trending favors momentum confirmation
  const macdAccel = macdHistogram > prevMacdHist ? 35 : -35;
  const momentumBias = clamp(rsiComponent + macdAccel, -100, 100);

  // Factor 3: Orderflow & Funding Contrarian Edge (-100 to +100)
  const takerBias = clamp((takerBuyRatioPct - 50) * 6, -65, 65);
  const bookBias = clamp(orderbookImbalance * 0.65, -35, 35);
  const fundingContrarian =
    Math.abs(fundingRate) > 0.0004 ? clamp(-fundingRate * 40000, -35, 35) : 0;
  const orderflowBias = clamp(takerBias + bookBias + fundingContrarian, -100, 100);

  // Factor 4: Volatility & VWAP Gravity (-100 to +100)
  const vwapDeltaPct = vwap > 0 ? ((lastPrice - vwap) / vwap) * 100 : 0;
  const volatilityBias =
    bbWidthPct < 3.5
      ? clamp(trendBias * 0.7 + orderflowBias * 0.3, -100, 100) // Squeeze breakout direction
      : clamp(vwapDeltaPct * 18 - zScore * (hurst < 0.48 ? 35 : -15), -100, 100);

  // Factor 5: Dominant Harmonic Cycle (-100 to +100)
  const cycleBias = cycle.cycleBias;

  // Weighted Confluence Synthesis
  const gannLive = computeGannSquareOf9(lastPrice);
  const nearGannSupport =
    gannLive.support > 0 && Math.abs(lastPrice - gannLive.support) <= atr14 * 0.45;
  const nearGannResistance =
    gannLive.resistance > 0 && Math.abs(lastPrice - gannLive.resistance) <= atr14 * 0.45;
  const gannDigitalBias = nearGannSupport
    ? 18
    : nearGannResistance
      ? -18
      : 0;

  const weightedBias = clamp(
    trendBias * 0.25 +
      momentumBias * 0.20 +
      orderflowBias * 0.20 +
      structureBias * 0.16 +
      cycleBias * 0.10 +
      volatilityBias * 0.07 +
      gannDigitalBias * 0.06,
    -100,
    100
  );

  // Factor alignment agreement boosts conviction (orthogonal confirmation)
  const factorBiases = [trendBias, momentumBias, orderflowBias, volatilityBias, cycleBias, structureBias];
  const dominantSign = weightedBias >= 0 ? 1 : -1;
  const alignedCount = factorBiases.filter((b) => b * dominantSign > 12).length;
  const rawStrength = Math.abs(weightedBias);
  const alignmentBonus = (alignedCount / 6) * 24;
  const hurstBoost = hurst > 0.56 ? 6 : hurst < 0.44 ? 4 : 0;
  const gannConfluenceBoost = gannDigitalBias * dominantSign > 0 ? 4 : 0;
  const conviction = Math.round(
    clamp(rawStrength * 0.76 + alignmentBonus + hurstBoost + gannConfluenceBoost, 18, 97)
  );

  let direction: SignalDirection = 'NEUTRAL';
  if (weightedBias >= 42 && conviction >= 74) direction = 'STRONG_LONG';
  else if (weightedBias >= 16 && conviction >= 56) direction = 'LONG';
  else if (weightedBias <= -42 && conviction >= 74) direction = 'STRONG_SHORT';
  else if (weightedBias <= -16 && conviction >= 56) direction = 'SHORT';

  let regime: QuantAnalysis['regime'] = 'TRANSITIONAL';
  if (bbWidthPct < 3.4) regime = 'BREAKOUT_SQUEEZE';
  else if (hurst >= 0.55) regime = 'TRENDING';
  else if (hurst <= 0.45) regime = 'MEAN_REVERTING';

  // Volatility-bounded safe leverage ceiling (prevents liquidation inside normal 2.2x ATR noise)
  const stopDistPct = clamp(atrPct * 1.65, 0.45, 9.5);
  const maxSafeLeverage = Math.max(1, Math.min(50, Math.floor(72 / (stopDistPct * 1.35))));

  // Conviction-gated leverage scaling (only unlocks high leverage at ultra-high multi-factor confluence)
  let rawRecLev = 1;
  if (conviction >= 92) rawRecLev = 35;
  else if (conviction >= 85) rawRecLev = 20;
  else if (conviction >= 78) rawRecLev = 12;
  else if (conviction >= 70) rawRecLev = 7;
  else if (conviction >= 62) rawRecLev = 4;
  else if (conviction >= 56) rawRecLev = 2;
  else rawRecLev = 1;

  const recommendedMode: MarketMode =
    preferredMode === 'SPOT'
      ? 'SPOT'
      : conviction >= 66 || direction === 'SHORT' || direction === 'STRONG_SHORT'
        ? 'FUTURES'
        : 'SPOT';

  const recommendedLeverage =
    recommendedMode === 'SPOT' ? 1 : clamp(Math.min(rawRecLev, maxSafeLeverage), 1, 50);

  // Fractional Kelly Criterion sizing based on calibrated win probability & RR
  const isLong = weightedBias >= 0;
  const stopDistance = lastPrice * (stopDistPct / 100);
  const entryPrice = lastPrice;
  const stopLoss = isLong ? entryPrice - stopDistance : entryPrice + stopDistance;
  const takeProfit1 = isLong ? entryPrice + stopDistance * 1.618 : entryPrice - stopDistance * 1.618;
  const takeProfit2 = isLong ? entryPrice + stopDistance * 2.618 : entryPrice - stopDistance * 2.618;
  const takeProfit3 = isLong ? entryPrice + stopDistance * 3.8 : entryPrice - stopDistance * 3.8;
  const riskRewardRatio = 2.62;

  const estWinProb = clamp(0.46 + (conviction / 100) * 0.24, 0.48, 0.72);
  const fullKelly = estWinProb - (1 - estWinProb) / riskRewardRatio;
  const kellyFractionPct = Number(clamp(fullKelly * 0.35 * 100, 1.5, 18).toFixed(1));

  // Isolated margin liquidation price estimate (maintenance margin ~0.5%)
  const liqMovePct = recommendedLeverage > 1 ? (1 / recommendedLeverage) * 0.92 : 0.99;
  const liquidationPrice =
    recommendedLeverage <= 1
      ? 0
      : isLong
        ? Math.max(0, entryPrice * (1 - liqMovePct))
        : entryPrice * (1 + liqMovePct);

  const factors: QuantFactorScore[] = [
    {
      id: 'trend',
      score: Math.round(clamp(50 + trendBias * 0.5, 5, 98)),
      bias: Math.round(trendBias),
      detailAr: trendBias >= 0 ? 'اصطفاف متوسطات EMA صاعد' : 'ضغط متوسطات EMA هابط',
      detailEn: trendBias >= 0 ? 'EMA ribbon bullish alignment' : 'EMA ribbon bearish pressure',
    },
    {
      id: 'momentum',
      score: Math.round(clamp(50 + momentumBias * 0.5, 5, 98)),
      bias: Math.round(momentumBias),
      detailAr: `مؤشر RSI عند ${rsi14.toFixed(1)} مع ${macdHistogram > prevMacdHist ? 'تسارع إيجابي' : 'تباطؤ زخم'}`,
      detailEn: `RSI at ${rsi14.toFixed(1)} with ${macdHistogram > prevMacdHist ? 'rising MACD impulse' : 'fading MACD slope'}`,
    },
    {
      id: 'orderflow',
      score: Math.round(clamp(50 + orderflowBias * 0.5, 5, 98)),
      bias: Math.round(orderflowBias),
      detailAr: `سيولة الشراء الفوري ${takerBuyRatioPct.toFixed(1)}%`,
      detailEn: `Taker buy flow ${takerBuyRatioPct.toFixed(1)}%`,
    },
    {
      id: 'volatility',
      score: Math.round(clamp(50 + volatilityBias * 0.5, 5, 98)),
      bias: Math.round(volatilityBias),
      detailAr: bbWidthPct < 3.4 ? 'انضغاط بولينجر قبل انفجار سعري' : `تقلب ATR بنسبة ${atrPct.toFixed(2)}%`,
      detailEn: bbWidthPct < 3.4 ? 'Bollinger squeeze breakout setup' : `ATR volatility at ${atrPct.toFixed(2)}%`,
    },
    {
      id: 'cycle',
      score: Math.round(clamp(50 + cycleBias * 0.5, 5, 98)),
      bias: Math.round(cycleBias),
      detailAr: `دورة ${cycle.periodBars} شمعة · انعطاف خلال ${cycle.barsToInflection}`,
      detailEn: `${cycle.periodBars}-bar harmonic · inflection in ${cycle.barsToInflection}`,
    },
    {
      id: 'structure',
      score: Math.round(clamp(50 + structureBias * 0.5, 5, 98)),
      bias: Math.round(structureBias),
      detailAr: structureTag.replace('_', ' '),
      detailEn: structureTag.replace('_', ' '),
    },
  ];

  // 1. Detect Live-Validated Classical Patterns (with Real Invalidation Flip, Orderflow, Harmonic XABCD, Gann Digital & Cycle Timing)
  const stepSec = n >= 2 ? Math.max(60, candles[n - 1].time - candles[n - 2].time) : 3600;
  const patterns = detectDynamicChartPatterns(
    candles,
    atr14,
    weightedBias,
    vpoc,
    stepSec,
    {
      rsi14,
      macdAccel: macdHistogram > prevMacdHist,
      takerBuyRatioPct,
      barsToInflection: cycle.barsToInflection,
      cyclePeriodBars: cycle.periodBars,
    }
  );

  // If classical pattern has confirmed breakout or retest, harmonize TP targets when direction agrees
  const patternDirSign = patterns.patternBias === 'BEARISH' ? -1 : 1;
  const alignedWithPattern =
    (isLong && patternDirSign > 0) || (!isLong && patternDirSign < 0);

  let calibratedTp1 = takeProfit1;
  let calibratedTp2 = takeProfit2;
  let calibratedSl = stopLoss;

  if (alignedWithPattern) {
    const patternDist = Math.abs(patterns.breakoutTargetPrice - entryPrice);
    if (patternDist > atr14 * 0.8 && patternDist < entryPrice * 0.25) {
      // Blend TP2 with the classical measured-move target so chart lines & pattern agree
      calibratedTp2 = patterns.breakoutTargetPrice;
      calibratedTp1 = isLong
        ? entryPrice + patternDist * 0.55
        : entryPrice - patternDist * 0.55;
    }
    const invDist = Math.abs(entryPrice - patterns.invalidationLevel);
    if (invDist > atr14 * 0.6 && invDist < stopDistance * 1.45) {
      calibratedSl = patterns.invalidationLevel;
    }
  }

  // Align TP1 to Harmonic XABCD Point-D leg target whenever direction & risk-reward bounds pass cleanly
  const harmonicTpRes = resolveHarmonicDTarget({
    side: isLong ? 'LONG' : 'SHORT',
    entryPrice,
    stopLoss: calibratedSl,
    fallbackTp: calibratedTp1,
    harmonic: patterns.harmonic,
    interval,
    mode: recommendedMode,
    atrPct,
  });
  if (harmonicTpRes.usedHarmonicD) {
    calibratedTp1 = harmonicTpRes.takeProfit;
    // Keep TP2 cleanly beyond TP1 in the trade direction
    if (isLong && calibratedTp2 <= calibratedTp1 * 1.002) {
      calibratedTp2 = calibratedTp1 + Math.abs(calibratedTp1 - entryPrice) * 0.55;
    } else if (!isLong && calibratedTp2 >= calibratedTp1 * 0.998) {
      calibratedTp2 = Math.max(
        0.000001,
        calibratedTp1 - Math.abs(entryPrice - calibratedTp1) * 0.55
      );
    }
  }

  // Forward 12-bar Harmonic + Pattern-Aligned Trajectory Projection
  const projection: ProjectionPoint[] = [];
  const targetStep = (patterns.breakoutTargetPrice - lastPrice) / 14;
  const harmonicAmp = atr14 * 0.25;
  const baseRad = (cycle.phaseDeg * Math.PI) / 180;
  const freq = (2 * Math.PI) / Math.max(8, cycle.periodBars);

  for (let i = 1; i <= 12; i++) {
    const t = last.time + stepSec * i;
    const harmonicDelta = (Math.cos(baseRad + freq * i) - Math.cos(baseRad)) * harmonicAmp;
    const mid = Math.max(0.000001, lastPrice + targetStep * i + harmonicDelta);
    const spreadBand = atr14 * Math.sqrt(i) * 0.55;
    projection.push({
      time: t,
      mid,
      upper: mid + spreadBand,
      lower: Math.max(0.000001, mid - spreadBand),
    });
  }

  return {
    symbol,
    interval,
    lastPrice,
    direction,
    conviction,
    netBias: Math.round(weightedBias),
    regime,
    recommendedMode,
    recommendedLeverage,
    maxSafeLeverage,
    kellyFractionPct,
    entryPrice,
    stopLoss: calibratedSl,
    takeProfit1: calibratedTp1,
    takeProfit2: calibratedTp2,
    takeProfit3,
    riskRewardRatio,
    liquidationPrice,
    indicators: {
      ema9,
      ema21,
      ema55,
      ema200,
      rsi14,
      macdLine,
      macdSignal,
      macdHistogram,
      atr14,
      atrPct,
      bbUpper,
      bbMiddle,
      bbLower,
      bbWidthPct,
      vwap,
      vpoc,
      hurst: Number(hurst.toFixed(3)),
      zScore: Number(zScore.toFixed(2)),
      takerBuyRatioPct: Number(takerBuyRatioPct.toFixed(1)),
      dominantCycleBars: cycle.periodBars,
      cyclePhaseDeg: cycle.phaseDeg,
      barsToNextInflection: cycle.barsToInflection,
      structureTag,
    },
    factors,
    emaSeries: {
      ema9: candles.map((c, i) => ({ time: c.time, value: ema9Arr[i] })),
      ema21: candles.map((c, i) => ({ time: c.time, value: ema21Arr[i] })),
      ema55: candles.map((c, i) => ({ time: c.time, value: ema55Arr[i] })),
      ema200: candles.map((c, i) => ({ time: c.time, value: ema200Arr[i] })),
    },
    projection,
    patterns,
  };
}

// Deterministic pseudo-random wave jitter in [-1, 1] keyed to closed pattern anchor (prevents mid-candle flicker)
function seededUnit(seed: number, step: number): number {
  const x = Math.sin(seed * 0.00013 + step * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

// Algorithmic Classical Chart Patterns, Harmonic XABCD, SMC FVG/Order Blocks & Target-Locked Ghost Candles
// Scale-invariant Gann Square-of-9 Digital Support / Pivot / Resistance Calculator
// Works accurately from $0.00001 meme coins up to $100,000+ BTC by normalizing into [25, 2500]
export function computeGannSquareOf9(price: number): {
  support: number;
  pivot: number;
  resistance: number;
  stepDeg: number;
} {
  if (!Number.isFinite(price) || price <= 0) {
    return { support: 0, pivot: 0, resistance: 0, stepDeg: 45 };
  }
  let scale = 1;
  let norm = price;
  while (norm < 25) {
    norm *= 10;
    scale *= 10;
  }
  while (norm > 2500) {
    norm /= 10;
    scale /= 10;
  }
  const root = Math.sqrt(norm);
  // Use 45° (0.125 root increment) for crisp intraday digital harmonic levels
  const stepRoot = 0.125;
  const baseStep = Math.round(root / stepRoot) * stepRoot;
  const pivot = (baseStep * baseStep) / scale;
  const supRoot = Math.max(0.5, (baseStep <= root ? baseStep : baseStep - stepRoot) - stepRoot * 0.5);
  const resRoot = (baseStep >= root ? baseStep : baseStep + stepRoot) + stepRoot * 0.5;
  return {
    support: Number(((supRoot * supRoot) / scale).toPrecision(7)),
    pivot: Number(pivot.toPrecision(7)),
    resistance: Number(((resRoot * resRoot) / scale).toPrecision(7)),
    stepDeg: 45,
  };
}

function detectDynamicChartPatterns(
  candles: Candle[],
  atr14: number,
  weightedBias: number,
  vpoc: number,
  stepSec: number,
  context?: {
    rsi14: number;
    macdAccel: boolean;
    takerBuyRatioPct: number;
    barsToInflection?: number;
    cyclePeriodBars?: number;
  }
): DynamicChartPatterns {
  const n = candles.length;
  const last = candles[n - 1];
  // Anchor structural pattern detection to CONFIRMED CLOSED candles (candles[0..n-2]) to prevent mid-bar repaint flicker!
  const closedCount = Math.max(12, n - 1);
  const closed = candles.slice(0, closedCount);
  const lastClosed = closed[closed.length - 1] ?? last;

  const lookback = Math.min(closedCount, 96);
  const startIdx = closedCount - lookback;
  const recent = closed.slice(startIdx);

  // 1. Fractal Swing High & Swing Low Pivot Extraction (radius = 3 on confirmed closed bars)
  const rawPivots: SwingPivot[] = [];
  const radius = 3;
  for (let i = radius; i < recent.length - radius; i++) {
    const cur = recent[i];
    let isHigh = true;
    let isLow = true;
    for (let j = i - radius; j <= i + radius; j++) {
      if (j === i) continue;
      if (recent[j].high >= cur.high) isHigh = false;
      if (recent[j].low <= cur.low) isLow = false;
    }
    if (isHigh) {
      rawPivots.push({ index: startIdx + i, time: cur.time, price: cur.high, type: 'HIGH' });
    } else if (isLow) {
      rawPivots.push({ index: startIdx + i, time: cur.time, price: cur.low, type: 'LOW' });
    }
  }

  // Alternating ZigZag filter so pivots cleanly alternate HIGH / LOW
  const pivots: SwingPivot[] = [];
  for (const p of rawPivots) {
    const prev = pivots[pivots.length - 1];
    if (!prev) {
      pivots.push(p);
    } else if (prev.type === p.type) {
      if ((p.type === 'HIGH' && p.price > prev.price) || (p.type === 'LOW' && p.price < prev.price)) {
        pivots[pivots.length - 1] = p;
      }
    } else {
      pivots.push(p);
    }
  }

  // 2. Fit Upper Resistance & Lower Support Boundary Lines across confirmed swing highs & lows
  const highs = pivots.filter((p) => p.type === 'HIGH').slice(-4);
  const lows = pivots.filter((p) => p.type === 'LOW').slice(-4);

  const fitLine = (pts: SwingPivot[]): { slope: number; intercept: number; startIdx: number } | null => {
    if (pts.length < 2) return null;
    const x0 = pts[0].index;
    const xs = pts.map((p) => p.index - x0);
    const ys = pts.map((p) => p.price);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let num = 0;
    let den = 0;
    for (let i = 0; i < xs.length; i++) {
      num += (xs[i] - mx) * (ys[i] - my);
      den += (xs[i] - mx) ** 2;
    }
    const slope = den > 0 ? num / den : 0;
    const intercept = my - slope * mx;
    return { slope, intercept, startIdx: x0 };
  };

  const upperFit = fitLine(highs);
  const lowerFit = fitLine(lows);

  let upperLine: PatternTrendline | null = null;
  let lowerLine: PatternTrendline | null = null;
  let medianLine: PatternTrendline | null = null;

  let patternNameAr = 'قناة توازن سعرية ديناميكية';
  let patternNameEn = 'Dynamic Equilibrium Channel';
  let patternBias: DynamicChartPatterns['patternBias'] =
    weightedBias >= 0 ? 'BULLISH' : 'BEARISH';

  // Classical Measured-Move Geometry
  let patternHeight = atr14 * 3.2;
  let upperNow = lastClosed.high + atr14 * 0.8;
  let lowerNow = Math.max(0.000001, lastClosed.low - atr14 * 0.8);
  let patternConfidence = 64;

  const projEndTime = last.time + stepSec * 8;
  const projEndIdx = n - 1 + 8;

  if (upperFit && lowerFit) {
    const commonStart = Math.min(upperFit.startIdx, lowerFit.startIdx);
    const startCandle = closed[clamp(commonStart, 0, closed.length - 1)];

    const uStartP = upperFit.intercept + upperFit.slope * (commonStart - upperFit.startIdx);
    const uEndP = upperFit.intercept + upperFit.slope * (projEndIdx - upperFit.startIdx);
    const lStartP = lowerFit.intercept + lowerFit.slope * (commonStart - lowerFit.startIdx);
    const lEndP = lowerFit.intercept + lowerFit.slope * (projEndIdx - lowerFit.startIdx);

    // Current boundary values at the latest closed bar
    const uCur = upperFit.intercept + upperFit.slope * (closedCount - 1 - upperFit.startIdx);
    const lCur = lowerFit.intercept + lowerFit.slope * (closedCount - 1 - lowerFit.startIdx);

    upperNow = Math.max(uCur, lCur);
    lowerNow = Math.min(uCur, lCur);

    // Classical pattern mouth height (measured at widest base of pattern)
    const mouthHeight = Math.abs(uStartP - lStartP);
    const currentWidth = Math.abs(upperNow - lowerNow);
    patternHeight = clamp(Math.max(mouthHeight, currentWidth * 1.15), atr14 * 2.0, atr14 * 8.5);

    upperLine = { startTime: startCandle.time, startPrice: uStartP, endTime: projEndTime, endPrice: uEndP };
    lowerLine = { startTime: startCandle.time, startPrice: lStartP, endTime: projEndTime, endPrice: lEndP };
    medianLine = {
      startTime: startCandle.time,
      startPrice: (uStartP + lStartP) / 2,
      endTime: projEndTime,
      endPrice: (uEndP + lEndP) / 2,
    };

    const normUpper = (upperFit.slope / (atr14 || 1)) * 10;
    const normLower = (lowerFit.slope / (atr14 || 1)) * 10;
    const converging = normUpper < normLower - 0.14;
    const rsiVal = context?.rsi14 ?? 50;
    const macdAccel = context?.macdAccel ?? weightedBias >= 0;
    const buyFlowPct = context?.takerBuyRatioPct ?? 50;

    if (converging && normUpper < -0.22 && normLower < -0.04) {
      // Only label Falling Wedge as Bullish Reversal when selling pressure is actually exhausting (not a heavy breakdown!)
      const sellersExhausting = rsiVal <= 42 || macdAccel || buyFlowPct >= 52 || weightedBias >= 4;
      if (sellersExhausting) {
        patternNameAr = 'وتد هابط انعكاسي (Falling Wedge)';
        patternNameEn = 'Bullish Falling Wedge';
        patternBias = 'BULLISH';
        patternConfidence = 84;
      } else {
        patternNameAr = 'قناة هبوط زخمية (Bearish Momentum Channel)';
        patternNameEn = 'Bearish Momentum Channel';
        patternBias = 'BEARISH';
        patternConfidence = 80;
      }
    } else if (converging && normUpper > 0.04 && normLower > 0.22) {
      // Anti-False-Wedge Protection: do NOT force a healthy uptrend with strong buying flow into a "Bearish Rising Wedge"!
      const buyersExhausting = (rsiVal >= 65 && !macdAccel) || (weightedBias <= -4 && buyFlowPct <= 48);
      if (buyersExhausting) {
        patternNameAr = 'وتد صاعد تحذيري (Rising Wedge)';
        patternNameEn = 'Bearish Rising Wedge';
        patternBias = 'BEARISH';
        patternConfidence = 82;
      } else {
        patternNameAr = 'قناة صعود زخمية (Bullish Momentum Wedge)';
        patternNameEn = 'Bullish Momentum Channel';
        patternBias = 'BULLISH';
        patternConfidence = 81;
      }
    } else if (Math.abs(normUpper) <= 0.24 && normLower > 0.18) {
      patternNameAr = 'مثلث صاعد اختراقي (Ascending Triangle)';
      patternNameEn = 'Ascending Breakout Triangle';
      patternBias = 'BULLISH';
      patternConfidence = 85;
    } else if (normUpper < -0.18 && Math.abs(normLower) <= 0.24) {
      patternNameAr = 'مثلث هابط كسري (Descending Triangle)';
      patternNameEn = 'Descending Triangle';
      patternBias = 'BEARISH';
      patternConfidence = 83;
    } else if (converging) {
      patternNameAr = 'مثلث متماثل انضغاطي (Symmetrical Coil)';
      patternNameEn = 'Symmetrical Compression Triangle';
      const coilMom = lastClosed.close - closed[Math.max(0, closed.length - 12)].close;
      patternBias = coilMom >= 0 ? 'BULLISH' : 'BEARISH';
      patternConfidence = 76;
    } else if (normUpper > 0.15 && normLower > 0.15) {
      patternNameAr = 'قناة صاعدة مؤسسية (Ascending Channel)';
      patternNameEn = 'Institutional Ascending Channel';
      patternBias = 'BULLISH';
      patternConfidence = 78;
    } else if (normUpper < -0.15 && normLower < -0.15) {
      patternNameAr = 'قناة هابطة منظمة (Descending Channel)';
      patternNameEn = 'Structured Descending Channel';
      patternBias = 'BEARISH';
      patternConfidence = 78;
    } else {
      patternNameAr = 'نطاق تجميع/تصريف أفقي (Wyckoff Box)';
      patternNameEn = 'Wyckoff Accumulation / Distribution Box';
      const boxMid = (upperNow + lowerNow) / 2;
      patternBias = lastClosed.close >= boxMid ? 'BULLISH' : 'BEARISH';
      patternConfidence = 72;
    }
  }

  // 3. Harmonic X-A-B-C-D Pattern Construction (Scott Carney Standards + Fibonacci Time Symmetry)
  let harmonic: HarmonicXABCD | null = null;
  if (pivots.length >= 4) {
    const [X, A, B, C] = pivots.slice(-4);
    const alternatingValid =
      X.type !== A.type && A.type !== B.type && B.type !== C.type;
    const xa = Math.abs(A.price - X.price);
    const ab = Math.abs(B.price - A.price);
    const bc = Math.abs(C.price - B.price);

    if (alternatingValid && xa > atr14 * 0.8 && ab > 0) {
      const abRatio = Number((ab / xa).toFixed(2));
      const bcRatio = Number((bc / ab).toFixed(2));
      const isBullishHarmonic = A.price > X.price;

      // Exact Scott Carney XA-D projection ratios:
      // Bat (0.382-0.55 -> 0.886), Gartley (0.55-0.72 -> 0.786),
      // Butterfly (0.72-0.886 -> 1.272), Crab (>0.886 -> 1.618)
      let harmonicTitle: string;
      let dExt: number;
      if (abRatio < 0.55) {
        harmonicTitle = 'Bat 0.886';
        dExt = 0.886;
      } else if (abRatio <= 0.72) {
        harmonicTitle = 'Gartley 0.786';
        dExt = 0.786;
      } else if (abRatio <= 0.886) {
        harmonicTitle = 'Butterfly 1.272';
        dExt = 1.272;
      } else {
        harmonicTitle = 'Crab 1.618';
        dExt = 1.618;
      }

      const rawDPrice = isBullishHarmonic
        ? Math.max(0.000001, A.price - xa * dExt)
        : A.price + xa * dExt;

      // Keep D within a realistic ±14% price envelope of current price so deep Crab extensions never distort autoscale
      const maxSpan = Math.max(atr14 * 8.5, last.close * 0.14);
      const dPrice = clamp(rawDPrice, Math.max(0.000001, last.close - maxSpan), last.close + maxSpan);

      // Fibonacci Time Symmetry for Point D completion window from real A->B & B->C bar spans
      const abBars = Math.max(2, Math.abs(B.index - A.index));
      const bcBars = Math.max(2, Math.abs(C.index - B.index));
      const fibCdBars = clamp(Math.round(Math.max(abBars * 0.786, bcBars * 1.272)), 3, 12);
      const fibDTime = C.time + fibCdBars * stepSec;
      const dTime = Math.max(last.time + stepSec * 2, Math.min(last.time + stepSec * 12, fibDTime));

      // Tight PRZ (Potential Reversal Zone) blending XA projection & BC 1.272 extension
      const bcExtPrice = isBullishHarmonic
        ? Math.max(0.000001, C.price - bc * 1.272)
        : C.price + bc * 1.272;
      const przHalf = clamp(
        Math.min(atr14 * 0.5, Math.abs(dPrice - bcExtPrice) * 0.35 + atr14 * 0.22),
        atr14 * 0.18,
        atr14 * 0.55
      );

      harmonic = {
        name: `${isBullishHarmonic ? 'Bullish' : 'Bearish'} ${harmonicTitle}`,
        bias: isBullishHarmonic ? 'BULLISH' : 'BEARISH',
        points: {
          X: { time: X.time, price: X.price },
          A: { time: A.time, price: A.price },
          B: { time: B.time, price: B.price },
          C: { time: C.time, price: C.price },
          D: { time: dTime, price: dPrice },
        },
        abRatio,
        bcRatio,
        przLow: Math.max(0.000001, dPrice - przHalf),
        przHigh: dPrice + przHalf,
      };
    }
  }

  // 4. Smart Money Concepts: Fair Value Gaps (FVG) & Institutional Order Blocks (OB)
  const smcZones: SmartMoneyZone[] = [];
  const fvgEnd = last.time + stepSec * 10;

  for (let i = Math.max(2, closedCount - 48); i < closedCount - 1; i++) {
    const c0 = closed[i - 2];
    const c1 = closed[i - 1];
    const c2 = closed[i];
    if (c2.low > c0.high && c2.low - c0.high > atr14 * 0.35) {
      const mitigated = closed.slice(i + 1).some((f) => f.low <= c0.high);
      if (!mitigated) {
        smcZones.push({
          kind: 'FVG_BULL',
          startTime: c1.time,
          endTime: fvgEnd,
          top: c2.low,
          bottom: c0.high,
          label: 'Bullish FVG',
        });
      }
    }
    if (c2.high < c0.low && c0.low - c2.high > atr14 * 0.35) {
      const mitigated = closed.slice(i + 1).some((f) => f.high >= c0.low);
      if (!mitigated) {
        smcZones.push({
          kind: 'FVG_BEAR',
          startTime: c1.time,
          endTime: fvgEnd,
          top: c0.low,
          bottom: c2.high,
          label: 'Bearish FVG',
        });
      }
    }
  }

  const latestLow = lows[lows.length - 1];
  if (latestLow) {
    const obCandle = closed[latestLow.index];
    if (obCandle) {
      smcZones.push({
        kind: 'OB_DEMAND',
        startTime: obCandle.time,
        endTime: fvgEnd,
        top: Math.max(obCandle.open, obCandle.close),
        bottom: obCandle.low,
        label: 'Demand OB',
      });
    }
  }
  const latestHigh = highs[highs.length - 1];
  if (latestHigh) {
    const obCandle = closed[latestHigh.index];
    if (obCandle) {
      smcZones.push({
        kind: 'OB_SUPPLY',
        startTime: obCandle.time,
        endTime: fvgEnd,
        top: obCandle.high,
        bottom: Math.min(obCandle.open, obCandle.close),
        label: 'Supply OB',
      });
    }
  }

  const trimmedZones = smcZones.slice(-5);

  // 5. Real-Time Pattern Invalidation Flip + Breakout State + True Classical Measured-Move Target
  const impulse = detectBreakoutImpulse(candles);
  let patternInvalidatedFlip = false;

  // CRITICAL: If price ALREADY smashed past the invalidation boundary (e.g. BTC exploding ABOVE a Rising Wedge ceiling!),
  // immediately invalidate the failed counter-trend pattern and flip into a Breakout Continuation forecast!
  if (
    patternBias === 'BEARISH' &&
    (last.close > upperNow + atr14 * 0.25 ||
      lastClosed.close > upperNow + atr14 * 0.2 ||
      (impulse.side === 'LONG' && last.close > upperNow))
  ) {
    patternBias = 'BULLISH';
    patternInvalidatedFlip = true;
    patternNameAr = 'اختراق صعودي انفجاري (إبطال الهبوط)';
    patternNameEn = 'Upside Breakout (Bearish Invalidated)';
    patternConfidence = Math.max(patternConfidence, 86);
  } else if (
    patternBias === 'BULLISH' &&
    (last.close < lowerNow - atr14 * 0.25 ||
      lastClosed.close < lowerNow - atr14 * 0.2 ||
      (impulse.side === 'SHORT' && last.close < lowerNow))
  ) {
    patternBias = 'BEARISH';
    patternInvalidatedFlip = true;
    patternNameAr = 'كسر هبوطي عنيف (إبطال الصعود)';
    patternNameEn = 'Downside Breakdown (Bullish Invalidated)';
    patternConfidence = Math.max(patternConfidence, 86);
  }

  const isBullPattern = patternBias !== 'BEARISH';
  const breakoutLevel = isBullPattern ? upperNow : lowerNow;
  const invalidationLevel = patternInvalidatedFlip
    ? isBullPattern
      ? Math.max(0.000001, upperNow - atr14 * 0.65)
      : lowerNow + atr14 * 0.65
    : isBullPattern
      ? Math.max(0.000001, lowerNow - atr14 * 0.4)
      : upperNow + atr14 * 0.4;

  // Detect live breakout / retest confirmation state against the classical boundary
  let patternState: DynamicChartPatterns['patternState'] = patternInvalidatedFlip
    ? 'BREAKOUT_CONFIRMED'
    : 'FORMING';
  if (!patternInvalidatedFlip) {
    if (isBullPattern) {
      if (lastClosed.close > upperNow + atr14 * 0.25) {
        patternState = last.low <= upperNow + atr14 * 0.35 ? 'RETESTING' : 'BREAKOUT_CONFIRMED';
      } else if (last.close > upperNow) {
        patternState = 'BREAKOUT_CONFIRMED';
      }
    } else {
      if (lastClosed.close < lowerNow - atr14 * 0.25) {
        patternState = last.high >= lowerNow - atr14 * 0.35 ? 'RETESTING' : 'BREAKOUT_CONFIRMED';
      } else if (last.close < lowerNow) {
        patternState = 'BREAKOUT_CONFIRMED';
      }
    }
  }

  // Classical Measured Move Projection (0.85x mouth height, or expanded 1.0x when fresh breakout impulse fires!)
  const measuredBase = isBullPattern
    ? Math.max(breakoutLevel, last.close)
    : Math.min(breakoutLevel, last.close);
  const heightMult = patternInvalidatedFlip || impulse.side === (isBullPattern ? 'LONG' : 'SHORT') ? 0.95 : 0.85;
  let breakoutTargetPrice = isBullPattern
    ? measuredBase + patternHeight * heightMult
    : Math.max(0.000001, measuredBase - patternHeight * heightMult);

  // Subtle liquidity-magnet snap if VPOC sits in the target direction within +-22% of target
  if (vpoc > 0) {
    const vpocInDir = isBullPattern ? vpoc > last.close : vpoc < last.close;
    const distRatio = Math.abs(vpoc - breakoutTargetPrice) / (patternHeight || 1);
    if (vpocInDir && distRatio <= 0.22) {
      breakoutTargetPrice = breakoutTargetPrice * 0.72 + vpoc * 0.28;
    }
  }

  // Guarantee meaningful minimum target distance in the exact classical pattern direction
  const minProjection = atr14 * 2.1;
  if (isBullPattern && breakoutTargetPrice < last.close + minProjection) {
    breakoutTargetPrice = last.close + minProjection;
  } else if (!isBullPattern && breakoutTargetPrice > last.close - minProjection) {
    breakoutTargetPrice = Math.max(0.000001, last.close - minProjection);
  }

  const measuredMovePct =
    last.close > 0 ? Number((((breakoutTargetPrice - last.close) / last.close) * 100).toFixed(2)) : 0;

  // Check alignment between Classical Pattern and 6-Factor Quantitative Confluence
  const quantAligned =
    (isBullPattern && weightedBias >= 6) || (!isBullPattern && weightedBias <= -6);
  if (patternState !== 'FORMING') {
    patternConfidence = Math.min(96, patternConfidence + 7);
  }
  if (quantAligned) {
    patternConfidence = Math.min(97, patternConfidence + 5);
  }

  // 6. Synthesize 14 REGIME-DRIVEN Dynamic Ghost Candlesticks (Distinct Real Market Trajectory per Regime!)
  const ghostCandles: GhostCandle[] = [];
  const startPrice = last.close;
  const totalMove = breakoutTargetPrice - startPrice;
  const anchorSeed = lastClosed.time;

  const hasAlignedImpulse =
    patternInvalidatedFlip ||
    (impulse.side === (isBullPattern ? 'LONG' : 'SHORT') && impulse.strength >= 60);
  const isWyckoffBox = patternNameEn.includes('Wyckoff') || patternNameEn.includes('Equilibrium');

  let progressWaypoints: number[];
  let waveLabels: Record<number, string>;

  if (hasAlignedImpulse) {
    // Regime A: IMPULSE BREAKOUT — Fast momentum continuation -> tight high-level flag pause -> 2nd leg expansion!
    progressWaypoints = [
      0.16, 0.34, 0.48, 0.56, // Fast continuation thrust
      0.52, 0.47, 0.51, 0.54, // Tight mid-air bull/bear flag consolidation
      0.66, 0.78, 0.88, 0.85, 0.94, 1.0, // Second expansion leg to target
    ];
    waveLabels = {
      3: 'Momentum Thrust',
      6: 'Tight Flag',
      10: 'Leg-2 Surge',
      13: 'Breakout Target',
    };
  } else if (patternState === 'RETESTING' || patternState === 'BREAKOUT_CONFIRMED') {
    // Regime B: RETEST & LAUNCH — Brief dip back toward breakout trendline then clean directional launch
    progressWaypoints = [
      -0.06, -0.1, -0.04, 0.08, // Clean retest & rejection off breakout level
      0.24, 0.42, 0.54, 0.49, // Launch wave + brief pause
      0.64, 0.76, 0.86, 0.82, 0.93, 1.0,
    ];
    waveLabels = {
      2: 'Breakout Retest',
      6: 'Trend Launch',
      13: 'Classical Target',
    };
  } else if (isWyckoffBox) {
    // Regime C: RANGE ROTATION — Two-step liquidity sweep and measured channel climb
    progressWaypoints = [
      -0.08, -0.12, 0.05, 0.22, // Initial liquidity sweep before rotation
      0.36, 0.44, 0.34, 0.48,
      0.62, 0.74, 0.7, 0.84, 0.93, 1.0,
    ];
    waveLabels = {
      1: 'Liquidity Sweep',
      5: 'Range Mid',
      13: 'Range Target',
    };
  } else {
    // Regime D: COIL BREAKOUT — Compression coil inside structure -> breakout -> trendline retest -> target
    const rawBreakFrac =
      Math.abs(totalMove) > 1e-9 ? (breakoutLevel - startPrice) / totalMove : 0.25;
    const retestFrac = clamp(Math.max(0.22, rawBreakFrac), 0.18, 0.4);
    const w1PeakFrac = clamp(retestFrac + 0.24, 0.42, 0.6);
    progressWaypoints = [
      0.06, -0.04, 0.14, w1PeakFrac * 0.72,
      w1PeakFrac, // Breakout pop
      w1PeakFrac - (w1PeakFrac - retestFrac) * 0.55,
      retestFrac, // Trendline retest
      retestFrac + (1 - retestFrac) * 0.28,
      retestFrac + (1 - retestFrac) * 0.54,
      retestFrac + (1 - retestFrac) * 0.76,
      retestFrac + (1 - retestFrac) * 0.72,
      retestFrac + (1 - retestFrac) * 0.86,
      retestFrac + (1 - retestFrac) * 0.95,
      1.0,
    ];
    waveLabels = {
      4: 'W1 Break',
      6: 'W2 Retest',
      9: 'W3 Expand',
      13: 'Classical Target',
    };
  }

  let runningClose = startPrice;
  for (let i = 0; i < progressWaypoints.length; i++) {
    const t = last.time + stepSec * (i + 1);
    const open = runningClose;
    const isKeyWaypoint = Boolean(waveLabels[i]);
    const microNoise = isKeyWaypoint ? 0 : seededUnit(anchorSeed, i) * 0.022;
    const targetClose = Math.max(
      0.000001,
      startPrice + totalMove * clamp(progressWaypoints[i] + microNoise, -0.16, 1.03)
    );
    const close = i === progressWaypoints.length - 1 ? breakoutTargetPrice : targetClose;

    const bodySize = Math.abs(close - open);
    const wickBase = Math.max(atr14 * 0.15, bodySize * 0.24);
    const wickUp = wickBase * (0.65 + Math.abs(seededUnit(anchorSeed + 7, i)) * 0.7);
    const wickDown = wickBase * (0.65 + Math.abs(seededUnit(anchorSeed + 19, i)) * 0.7);

    const high = Math.max(open, close) + wickUp;
    const low = Math.max(0.000001, Math.min(open, close) - wickDown);

    ghostCandles.push({
      time: t,
      open,
      high,
      low,
      close,
      waveLabel: waveLabels[i],
    });
    runningClose = close;
  }

  const gann = computeGannSquareOf9(last.close);
  const barsToTurn = clamp(context?.barsToInflection ?? 6, 2, 12);
  const cyclePeriodBars = context?.cyclePeriodBars ?? 24;
  const nextCycleTurnTime = last.time + stepSec * barsToTurn;

  return {
    patternNameAr,
    patternNameEn,
    patternBias,
    patternState,
    breakoutLevel,
    breakoutTargetPrice,
    invalidationLevel,
    measuredMovePct,
    quantAligned,
    patternConfidence,
    upperLine,
    lowerLine,
    medianLine,
    pivots: pivots.slice(-10),
    harmonic,
    smcZones: trimmedZones,
    ghostCandles,
    digitalLevels: {
      gannSupport: gann.support,
      gannResistance: gann.resistance,
      gannPivot: gann.pivot,
      gannStepDeg: gann.stepDeg,
      harmonicCompletionTime: harmonic ? harmonic.points.D.time : null,
      nextCycleTurnTime,
      barsToTurn,
      cyclePeriodBars,
    },
  };
}

// True Walk-Forward Quantitative Backtester on real historical klines
export function runHistoricalBacktest(
  candles: Candle[],
  options: {
    initialCapital: number;
    mode: MarketMode;
    maxLeverageCap: number;
    minConviction: number;
    allowShorts: boolean;
  }
): BacktestResult {
  const { initialCapital, mode, maxLeverageCap, minConviction, allowShorts } = options;
  if (candles.length < 65) {
    return {
      initialCapital,
      finalEquity: initialCapital,
      totalReturnPct: 0,
      buyHoldReturnPct: 0,
      alphaPct: 0,
      maxDrawdownPct: 0,
      winRatePct: 0,
      profitFactor: 0,
      sharpeRatio: 0,
      totalTrades: 0,
      liquidations: 0,
      avgLeverage: 1,
      equityCurve: [],
      trades: [],
    };
  }

  const ema9 = computeEMASeries(candles, 9);
  const ema21 = computeEMASeries(candles, 21);
  const ema55 = computeEMASeries(candles, 55);
  const rsi = computeRSISeries(candles, 14);
  const atr = computeATRSeries(candles, 14);

  const feeRate = mode === 'FUTURES' ? 0.0004 : 0.001;
  let equity = initialCapital;
  let peakEquity = initialCapital;
  let maxDrawdownPct = 0;
  let liquidations = 0;
  const startPrice = candles[55].close;

  const equityCurve: Array<{ time: number; equity: number; benchmark: number }> = [];
  const trades: BacktestTrade[] = [];
  const barReturns: number[] = [];

  interface OpenPos {
    side: 'LONG' | 'SHORT';
    entryPrice: number;
    entryTime: number;
    margin: number;
    leverage: number;
    stopLoss: number;
    takeProfit: number;
    liqPrice: number;
    conviction: number;
  }

  let openPos: OpenPos | null = null;
  let prevEquity = equity;

  for (let i = 55; i < candles.length; i++) {
    const c = candles[i];
    const atrVal = atr[i] || c.close * 0.02;

    // 1. Check exits on active position
    if (openPos) {
      let exitPrice: number | null = null;
      let exitReason: BacktestTrade['exitReason'] | null = null;

      if (openPos.side === 'LONG') {
        if (openPos.leverage > 1 && c.low <= openPos.liqPrice) {
          exitPrice = openPos.liqPrice;
          exitReason = 'LIQUIDATION';
        } else if (c.low <= openPos.stopLoss) {
          exitPrice = openPos.stopLoss;
          exitReason = 'SL';
        } else if (c.high >= openPos.takeProfit) {
          exitPrice = openPos.takeProfit;
          exitReason = 'TP';
        }
      } else {
        if (openPos.leverage > 1 && c.high >= openPos.liqPrice) {
          exitPrice = openPos.liqPrice;
          exitReason = 'LIQUIDATION';
        } else if (c.high >= openPos.stopLoss) {
          exitPrice = openPos.stopLoss;
          exitReason = 'SL';
        } else if (c.low <= openPos.takeProfit) {
          exitPrice = openPos.takeProfit;
          exitReason = 'TP';
        }
      }

      // Dynamic trend flip exit
      if (!exitReason) {
        if (openPos.side === 'LONG' && ema9[i] < ema21[i] && rsi[i] < 45) {
          exitPrice = c.close;
          exitReason = 'SIGNAL_FLIP';
        } else if (openPos.side === 'SHORT' && ema9[i] > ema21[i] && rsi[i] > 55) {
          exitPrice = c.close;
          exitReason = 'SIGNAL_FLIP';
        }
      }

      if (exitReason && exitPrice !== null) {
        const rawPct =
          openPos.side === 'LONG'
            ? (exitPrice - openPos.entryPrice) / openPos.entryPrice
            : (openPos.entryPrice - exitPrice) / openPos.entryPrice;
        const notional = openPos.margin * openPos.leverage;
        const fees = notional * feeRate * 2;
        const pnlUsd =
          exitReason === 'LIQUIDATION'
            ? -openPos.margin
            : Math.max(-openPos.margin, rawPct * notional - fees);

        if (exitReason === 'LIQUIDATION') liquidations++;
        equity = Math.max(0, equity + pnlUsd);

        trades.push({
          id: trades.length + 1,
          entryTime: openPos.entryTime,
          exitTime: c.time,
          side: openPos.side,
          mode,
          leverage: openPos.leverage,
          conviction: openPos.conviction,
          entryPrice: openPos.entryPrice,
          exitPrice,
          pnlUsd,
          returnPct: (pnlUsd / openPos.margin) * 100,
          exitReason,
        });
        openPos = null;
      }
    }

    // 2. Evaluate new quantitative entry if flat and equity > 10
    if (!openPos && equity > 10 && i < candles.length - 1) {
      const bullScore =
        (c.close > ema9[i] ? 22 : -18) +
        (ema9[i] > ema21[i] ? 26 : -22) +
        (ema21[i] > ema55[i] ? 22 : -18) +
        (rsi[i] > 52 && rsi[i] < 74 ? 18 : rsi[i] < 48 && rsi[i] > 26 ? -18 : 0) +
        (c.close > candles[i - 3].close ? 12 : -12);

      const absScore = Math.min(96, Math.round(Math.abs(bullScore) * 0.92 + 12));

      if (absScore >= minConviction) {
        const wantLong = bullScore > 0;
        if (wantLong || (mode === 'FUTURES' && allowShorts)) {
          const side: 'LONG' | 'SHORT' = wantLong ? 'LONG' : 'SHORT';
          const stopDist = Math.max(atrVal * 1.75, c.close * 0.008);
          const stopDistPct = (stopDist / c.close) * 100;
          const safeLev = Math.max(1, Math.floor(65 / (stopDistPct * 1.35)));
          const convictionLev = absScore >= 88 ? maxLeverageCap : absScore >= 78 ? Math.ceil(maxLeverageCap * 0.6) : Math.ceil(maxLeverageCap * 0.35);
          const leverage = mode === 'SPOT' ? 1 : clamp(Math.min(convictionLev, safeLev, maxLeverageCap), 1, 50);

          const margin = equity * (mode === 'SPOT' ? 0.65 : 0.22);
          const liqMove = leverage > 1 ? (1 / leverage) * 0.92 : 0.99;

          openPos = {
            side,
            entryPrice: c.close,
            entryTime: c.time,
            margin,
            leverage,
            stopLoss: side === 'LONG' ? c.close - stopDist : c.close + stopDist,
            takeProfit: side === 'LONG' ? c.close + stopDist * 2.8 : c.close - stopDist * 2.8,
            liqPrice: side === 'LONG' ? c.close * (1 - liqMove) : c.close * (1 + liqMove),
            conviction: absScore,
          };
        }
      }
    }

    // Track mark-to-market equity
    let mtmEquity = equity;
    if (openPos) {
      const unrealizedPct =
        openPos.side === 'LONG'
          ? (c.close - openPos.entryPrice) / openPos.entryPrice
          : (openPos.entryPrice - c.close) / openPos.entryPrice;
      const unrealized = Math.max(-openPos.margin, unrealizedPct * openPos.margin * openPos.leverage);
      mtmEquity = Math.max(0, equity + unrealized);
    }

    if (mtmEquity > peakEquity) peakEquity = mtmEquity;
    const dd = peakEquity > 0 ? ((peakEquity - mtmEquity) / peakEquity) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    if (prevEquity > 0) {
      barReturns.push((mtmEquity - prevEquity) / prevEquity);
    }
    prevEquity = mtmEquity;

    const benchmark = initialCapital * (c.close / startPrice);
    equityCurve.push({
      time: c.time,
      equity: Number(mtmEquity.toFixed(2)),
      benchmark: Number(benchmark.toFixed(2)),
    });
  }

  const finalEquity = equityCurve[equityCurve.length - 1]?.equity ?? equity;
  const totalReturnPct = ((finalEquity - initialCapital) / initialCapital) * 100;
  const buyHoldReturnPct = ((candles[candles.length - 1].close - startPrice) / startPrice) * 100;

  const wins = trades.filter((t) => t.pnlUsd > 0);
  const losses = trades.filter((t) => t.pnlUsd <= 0);
  const grossWin = wins.reduce((s, t) => s + t.pnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 9.99 : 0;
  const winRatePct = trades.length > 0 ? (wins.length / trades.length) * 100 : 0;

  const avgRet = barReturns.length > 0 ? barReturns.reduce((a, b) => a + b, 0) / barReturns.length : 0;
  const stdRet =
    barReturns.length > 1
      ? Math.sqrt(barReturns.reduce((s, r) => s + (r - avgRet) ** 2, 0) / (barReturns.length - 1))
      : 0;
  const sharpeRatio = stdRet > 1e-8 ? (avgRet / stdRet) * Math.sqrt(252) : 0;
  const avgLeverage =
    trades.length > 0 ? trades.reduce((s, t) => s + t.leverage, 0) / trades.length : 1;

  return {
    initialCapital,
    finalEquity: Number(finalEquity.toFixed(2)),
    totalReturnPct: Number(totalReturnPct.toFixed(2)),
    buyHoldReturnPct: Number(buyHoldReturnPct.toFixed(2)),
    alphaPct: Number((totalReturnPct - buyHoldReturnPct).toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    winRatePct: Number(winRatePct.toFixed(1)),
    profitFactor: Number(profitFactor.toFixed(2)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
    totalTrades: trades.length,
    liquidations,
    avgLeverage: Number(avgLeverage.toFixed(1)),
    equityCurve,
    trades: trades.reverse(),
  };
}
