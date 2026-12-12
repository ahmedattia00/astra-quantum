import type { HarvestPace, VaultClosedTrade } from '../types/market';

export type TradingSessionId = 'ASIA' | 'LONDON' | 'NEW_YORK' | 'LATE';

export interface BucketEdgeStats {
  key: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  totalPnlUsd: number;
  consecutiveLosses: number;
  scoreDelta: number; // -14 to +10 Bayesian-smoothed modifier
  levMultiplier: number; // 0.70 to 1.15
  frozen: boolean;
  frozenReasonAr?: string;
  frozenReasonEn?: string;
}

export interface SelfLearningProfile {
  totalSampleTrades: number;
  maturity: 'COLD_START' | 'LEARNING' | 'CALIBRATED';
  currentSession: TradingSessionId;
  currentSessionLabelAr: string;
  currentSessionLabelEn: string;
  overallWinRatePct: number;
  overallProfitFactor: number;
  recentConsecutiveLosses: number;
  recentConsecutiveWins: number;
  slMultiplier: number; // 0.92 to 1.18 (auto-widens if getting wicked out too often)
  partialTpMultiplier: number; // 0.90 to 1.08
  streakSizeMultiplier: number; // 0.45 to 1.15
  symbolStats: Record<string, BucketEdgeStats>;
  strategyStats: Record<string, BucketEdgeStats>;
  sessionStats: Record<TradingSessionId, BucketEdgeStats>;
  topSymbols: BucketEdgeStats[];
  frozenSymbols: BucketEdgeStats[];
  calibrationNotesAr: string[];
  calibrationNotesEn: string[];
}

export interface DynamicSizingResult {
  marginUsd: number;
  multiplier: number;
  gradeMultiplier: number;
  streakMultiplier: number;
  symbolMultiplier: number;
  reasonAr: string;
  reasonEn: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function getTradingSession(timestampMs = Date.now()): {
  id: TradingSessionId;
  labelAr: string;
  labelEn: string;
} {
  const hourUtc = new Date(timestampMs).getUTCHours();
  if (hourUtc >= 0 && hourUtc < 8) {
    return { id: 'ASIA', labelAr: 'جلسة آسيا', labelEn: 'Asia Session' };
  }
  if (hourUtc >= 8 && hourUtc < 14) {
    return { id: 'LONDON', labelAr: 'جلسة لندن', labelEn: 'London Session' };
  }
  if (hourUtc >= 14 && hourUtc < 22) {
    return { id: 'NEW_YORK', labelAr: 'جلسة نيويورك', labelEn: 'New York Session' };
  }
  return { id: 'LATE', labelAr: 'الجلسة المتأخرة', labelEn: 'Late Session' };
}

export function normalizeStrategyFamily(reasonOrStrategy: string): string {
  const u = (reasonOrStrategy || '').toUpperCase();
  if (u.includes('SNIPER') || u.includes('PARTIAL_TP')) return 'SNIPER_15X';
  if (u.includes('HARMONIC')) return 'HARMONIC_D';
  if (u.includes('SCALP')) return 'SCALP';
  if (u.includes('SWING')) return 'SWING';
  if (u.includes('IMPULSE') || u.includes('BREAKOUT')) return 'IMPULSE';
  return 'CORE_QUANT';
}

function summarizeBucket(key: string, trades: VaultClosedTrade[], allowFreeze: boolean): BucketEdgeStats {
  const count = trades.length;
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let totalPnl = 0;

  // Sort newest first to inspect recent losing streak cleanly
  const sorted = [...trades].sort((a, b) => b.closedAt - a.closedAt);

  for (const t of sorted) {
    totalPnl += t.pnlUsd;
    if (t.pnlUsd > 0) {
      wins += 1;
      grossWin += t.pnlUsd;
    } else if (t.pnlUsd < 0) {
      losses += 1;
      grossLoss += Math.abs(t.pnlUsd);
    }
  }

  let consecutiveLosses = 0;
  for (const t of sorted) {
    if (t.pnlUsd < 0) consecutiveLosses += 1;
    else break;
  }

  const rawWinRate = count > 0 ? wins / count : 0.5;
  const pf = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3.0 : count > 0 ? 0.5 : 1.0;

  // Bayesian Shrinkage toward neutral 50% win-rate (prior weight = 4 trades)
  // Prevents overfitting on 1–2 noisy trades!
  const priorWeight = 4;
  const shrunkWinRate = (wins + priorWeight * 0.5) / (count + priorWeight);
  const confidenceWeight = Math.min(1, count / 6);

  // Score delta (-14 to +10) derived from shrunk win-rate + profit factor
  const wrDelta = (shrunkWinRate - 0.5) * 34;
  const pfDelta = count >= 2 ? clamp((pf - 1.05) * 5.5, -7, 7) * confidenceWeight : 0;
  const scoreDelta = Math.round(clamp(wrDelta + pfDelta, -14, 10));

  // Leverage multiplier (0.70x to 1.15x)
  const levMultiplier = Number(
    clamp(1 + (shrunkWinRate - 0.5) * 0.55 + (pf >= 1.5 && count >= 3 ? 0.08 : 0), 0.7, 1.15).toFixed(2)
  );

  // Smart Freeze Rule: only freeze if the last >= 2 trades on this symbol lost within the last 6 hours AND net PnL is negative
  const lastClosedAt = sorted[0]?.closedAt ?? 0;
  const recentLossWindow = Date.now() - lastClosedAt < 6 * 3600_000;
  const frozen =
    allowFreeze &&
    recentLossWindow &&
    ((consecutiveLosses >= 2 && totalPnl < 0) || (count >= 4 && rawWinRate <= 0.25 && totalPnl < 0));

  return {
    key,
    trades: count,
    wins,
    losses,
    winRatePct: Number((rawWinRate * 100).toFixed(1)),
    profitFactor: Number(Math.min(9.99, pf).toFixed(2)),
    totalPnlUsd: Number(totalPnl.toFixed(2)),
    consecutiveLosses,
    scoreDelta,
    levMultiplier,
    frozen,
    frozenReasonAr: frozen
      ? `${key}: تجميد ذكي مؤقت بعد ${consecutiveLosses} خسائر متتالية ($${totalPnl.toFixed(2)})`
      : undefined,
    frozenReasonEn: frozen
      ? `${key}: auto-frozen after ${consecutiveLosses} consecutive losses ($${totalPnl.toFixed(2)})`
      : undefined,
  };
}

/**
 * Builds an anti-overfitting Bayesian Self-Learning Profile from closed trades.
 * Safely handles cold start (0–3 trades) without making erratic changes,
 * and progressively calibrates symbol priority, frozen coins, session edge,
 * SL/TP multipliers, and dynamic risk sizing as real trade history grows.
 */
export function buildSelfLearningProfile(
  closedTrades: VaultClosedTrade[],
  nowMs = Date.now()
): SelfLearningProfile {
  const sessionInfo = getTradingSession(nowMs);
  const validTrades = [...closedTrades]
    .filter((t) => Number.isFinite(t.pnlUsd) && t.closedAt > 0)
    .sort((a, b) => b.closedAt - a.closedAt)
    .slice(0, 120);

  const total = validTrades.length;
  const maturity: SelfLearningProfile['maturity'] =
    total < 4 ? 'COLD_START' : total < 12 ? 'LEARNING' : 'CALIBRATED';

  let wins = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let slExits = 0;
  let tpExits = 0;
  let trailingExits = 0;

  const bySymbol = new Map<string, VaultClosedTrade[]>();
  const byStrategy = new Map<string, VaultClosedTrade[]>();
  const bySession = new Map<TradingSessionId, VaultClosedTrade[]>([
    ['ASIA', []],
    ['LONDON', []],
    ['NEW_YORK', []],
    ['LATE', []],
  ]);

  for (const t of validTrades) {
    if (t.pnlUsd > 0) {
      wins += 1;
      grossWin += t.pnlUsd;
    } else if (t.pnlUsd < 0) {
      grossLoss += Math.abs(t.pnlUsd);
    }

    const rUpper = (t.reason || '').toUpperCase();
    if (rUpper.includes('SL') || rUpper.includes('LIQ')) slExits += 1;
    else if (rUpper.includes('TRAILING') || rUpper.includes('PARTIAL')) trailingExits += 1;
    else if (rUpper.includes('TP')) tpExits += 1;

    const symList = bySymbol.get(t.symbol) ?? [];
    symList.push(t);
    bySymbol.set(t.symbol, symList);

    const fam = normalizeStrategyFamily(t.reason);
    const stratList = byStrategy.get(fam) ?? [];
    stratList.push(t);
    byStrategy.set(fam, stratList);

    const sess = getTradingSession(t.openedAt || t.closedAt).id;
    bySession.get(sess)?.push(t);
  }

  let recentConsecutiveLosses = 0;
  for (const t of validTrades) {
    if (t.pnlUsd < 0) recentConsecutiveLosses += 1;
    else break;
  }

  let recentConsecutiveWins = 0;
  for (const t of validTrades) {
    if (t.pnlUsd > 0) recentConsecutiveWins += 1;
    else break;
  }

  const overallWinRatePct = total > 0 ? Number(((wins / total) * 100).toFixed(1)) : 0;
  const overallProfitFactor = Number(
    Math.min(9.99, grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3.0 : 1.0).toFixed(2)
  );

  // Adaptive SL & Partial TP Calibration (only activates once sample >= 4 to prevent noise)
  let slMultiplier = 1.0;
  let partialTpMultiplier = 1.0;
  const calibrationNotesAr: string[] = [];
  const calibrationNotesEn: string[] = [];

  if (total >= 4) {
    const slRate = slExits / total;
    if (slRate >= 0.58) {
      slMultiplier = 1.15;
      calibrationNotesAr.push('تم توسيع الستوب تلقائياً (+15%) لتقليل الضرب بالذيول');
      calibrationNotesEn.push('Auto-widened SL (+15%) to reduce wick stop-outs');
    } else if (slRate <= 0.25 && overallWinRatePct >= 65) {
      slMultiplier = 0.95;
      calibrationNotesAr.push('دقة الدخول عالية — ستوب محكوم لتعظيم العائد للمخاطرة');
      calibrationNotesEn.push('High entry precision — tightened SL for superior R:R');
    }

    if (trailingExits > tpExits && total >= 5) {
      partialTpMultiplier = 0.92;
      calibrationNotesAr.push('تقريب هدف حجز 50% (-8%) لسرعة تأمين الأرباح قبل الارتداد');
      calibrationNotesEn.push('Tightened 50% partial TP (-8%) to lock gains faster');
    } else if (tpExits >= 3 && overallProfitFactor >= 1.7) {
      partialTpMultiplier = 1.06;
      calibrationNotesAr.push('الأهداف تضرب بقوة — تمديد طفيف للهدف لالتقاط أرباح أكبر');
      calibrationNotesEn.push('Strong TP follow-through — slightly extended runner target');
    }
  } else {
    calibrationNotesAr.push('طور المعايرة الأولية: يجمع المحرك بيانات الصفقات لتعزيز الدقة تلقائياً');
    calibrationNotesEn.push('Initial calibration: gathering live trade samples to adapt automatically');
  }

  // Dynamic Streak Risk Sizing Multiplier (protects capital on drawdowns, scales carefully on edge)
  let streakSizeMultiplier = 1.0;
  if (recentConsecutiveLosses >= 3) {
    streakSizeMultiplier = 0.5;
    calibrationNotesAr.push('حماية السلسلة: تقليص حجم الصفقة لـ 50% بعد 3 خسائر متتالية');
    calibrationNotesEn.push('Streak Guard: reduced position size to 50% after 3 losses');
  } else if (recentConsecutiveLosses === 2) {
    streakSizeMultiplier = 0.7;
    calibrationNotesAr.push('حماية السلسلة: تقليص حجم الصفقة لـ 70% بعد خسارتين متتاليتين');
    calibrationNotesEn.push('Streak Guard: reduced position size to 70% after 2 losses');
  } else if (recentConsecutiveWins >= 3 && overallProfitFactor >= 1.4 && total >= 4) {
    streakSizeMultiplier = 1.15;
    calibrationNotesAr.push('زخم ربحي مؤكد: تعزيز حجم الصفقات النخبوية (+15%)');
    calibrationNotesEn.push('Proven winning streak: boosted elite position sizing (+15%)');
  }

  const symbolStats: Record<string, BucketEdgeStats> = {};
  for (const [sym, list] of bySymbol.entries()) {
    symbolStats[sym] = summarizeBucket(sym, list, true);
  }

  const strategyStats: Record<string, BucketEdgeStats> = {};
  for (const [fam, list] of byStrategy.entries()) {
    strategyStats[fam] = summarizeBucket(fam, list, false);
  }

  const sessionStats = {} as Record<TradingSessionId, BucketEdgeStats>;
  for (const [sessId, list] of bySession.entries()) {
    sessionStats[sessId] = summarizeBucket(sessId, list, false);
  }

  const allSymArr = Object.values(symbolStats);
  const topSymbols = [...allSymArr]
    .filter((s) => s.totalPnlUsd > 0 && !s.frozen)
    .sort((a, b) => b.scoreDelta - a.scoreDelta || b.totalPnlUsd - a.totalPnlUsd)
    .slice(0, 5);
  const frozenSymbols = allSymArr.filter((s) => s.frozen);

  if (frozenSymbols.length > 0) {
    calibrationNotesAr.push(
      `تجميد ذكي مؤقت لـ: ${frozenSymbols.map((s) => s.key.replace('USDT', '')).join('، ')}`
    );
    calibrationNotesEn.push(
      `Auto-frozen cooldown: ${frozenSymbols.map((s) => s.key.replace('USDT', '')).join(', ')}`
    );
  }

  return {
    totalSampleTrades: total,
    maturity,
    currentSession: sessionInfo.id,
    currentSessionLabelAr: sessionInfo.labelAr,
    currentSessionLabelEn: sessionInfo.labelEn,
    overallWinRatePct,
    overallProfitFactor,
    recentConsecutiveLosses,
    recentConsecutiveWins,
    slMultiplier,
    partialTpMultiplier,
    streakSizeMultiplier,
    symbolStats,
    strategyStats,
    sessionStats,
    topSymbols,
    frozenSymbols,
    calibrationNotesAr,
    calibrationNotesEn,
  };
}

/**
 * Evaluates learned score adjustment, leverage tweak, and freeze status for a specific trade candidate.
 */
export function evaluateLearnedAdjustment(
  profile: SelfLearningProfile,
  symbol: string,
  pace: HarvestPace
): {
  blocked: boolean;
  scoreDelta: number;
  levMultiplier: number;
  slMultiplier: number;
  partialTpMultiplier: number;
  noteAr: string;
  noteEn: string;
} {
  const symStat = profile.symbolStats[symbol];
  if (symStat?.frozen) {
    return {
      blocked: true,
      scoreDelta: -20,
      levMultiplier: 0.7,
      slMultiplier: profile.slMultiplier,
      partialTpMultiplier: profile.partialTpMultiplier,
      noteAr: symStat.frozenReasonAr ?? `${symbol}: تجميد ذكي مؤقت`,
      noteEn: symStat.frozenReasonEn ?? `${symbol}: auto-frozen`,
    };
  }

  const sessStat = profile.sessionStats[profile.currentSession];
  const stratKey =
    pace === 'SNIPER_15X' ? 'SNIPER_15X' : pace === 'SCALP' ? 'SCALP' : pace === 'SWING' ? 'SWING' : 'CORE_QUANT';
  const stratStat = profile.strategyStats[stratKey];

  const rawDelta =
    (symStat?.scoreDelta ?? 0) * 0.6 +
    (sessStat?.scoreDelta ?? 0) * 0.25 +
    (stratStat?.scoreDelta ?? 0) * 0.15;
  const scoreDelta = Math.round(clamp(rawDelta, -12, 10));

  const symLev = symStat?.levMultiplier ?? 1;
  const sessLev = sessStat?.levMultiplier ?? 1;
  const levMultiplier = Number(clamp((symLev * 0.7 + sessLev * 0.3) * (profile.recentConsecutiveLosses >= 2 ? 0.85 : 1), 0.65, 1.15).toFixed(2));

  return {
    blocked: false,
    scoreDelta,
    levMultiplier,
    slMultiplier: profile.slMultiplier,
    partialTpMultiplier: profile.partialTpMultiplier,
    noteAr:
      scoreDelta > 0
        ? `تعزيز تعلّم ذاتي (+${scoreDelta})`
        : scoreDelta < 0
          ? `تشديد تعلّم ذاتي (${scoreDelta})`
          : 'معايرة متوازنة',
    noteEn:
      scoreDelta > 0
        ? `Self-learning boost (+${scoreDelta})`
        : scoreDelta < 0
          ? `Self-learning caution (${scoreDelta})`
          : 'Neutral calibration',
  };
}

/**
 * Dynamic Margin Risk Sizing based on Setup Grade (A++ / A+ / A / B+ / B)
 * + Recent Streak Protection + Symbol Learned Edge.
 */
export function computeDynamicTradeMargin(params: {
  baseMarginUsd: number;
  maxSafeMarginUsd: number;
  minMarginUsd: number;
  grade: 'A++' | 'A+' | 'A' | 'B+' | 'B' | 'REJECT';
  profile: SelfLearningProfile;
  symbol: string;
}): DynamicSizingResult {
  const { baseMarginUsd, maxSafeMarginUsd, minMarginUsd, grade, profile, symbol } = params;

  const gradeMultiplier =
    grade === 'A++'
      ? 1.2
      : grade === 'A+'
        ? 1.08
        : grade === 'A'
          ? 0.96
          : grade === 'B+'
            ? 0.82
            : 0.65;

  const symStat = profile.symbolStats[symbol];
  const symbolMultiplier =
    symStat && symStat.trades >= 3
      ? symStat.profitFactor >= 1.5
        ? 1.1
        : symStat.profitFactor < 0.85
          ? 0.78
          : 1.0
      : 1.0;

  const streakMultiplier = profile.streakSizeMultiplier;
  const rawMult = clamp(gradeMultiplier * streakMultiplier * symbolMultiplier, 0.45, 1.28);
  const rawMargin = baseMarginUsd * rawMult;
  const finalMargin = Number(
    clamp(rawMargin, minMarginUsd, Math.max(minMarginUsd, maxSafeMarginUsd)).toFixed(2)
  );

  return {
    marginUsd: finalMargin,
    multiplier: Number(rawMult.toFixed(2)),
    gradeMultiplier,
    streakMultiplier,
    symbolMultiplier,
    reasonAr: `تحجيم ذكي ${Math.round(rawMult * 100)}% (درجة ${grade} · $${finalMargin.toFixed(2)})`,
    reasonEn: `Dynamic sizing ${Math.round(rawMult * 100)}% (${grade} · $${finalMargin.toFixed(2)})`,
  };
}
