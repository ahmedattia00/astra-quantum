export type Lang = 'ar' | 'en';
export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w' | '1M';
export type MarketMode = 'SPOT' | 'FUTURES';
export type HarvestPace = 'AUTO' | 'SNIPER_15X' | 'SCALP' | 'SWING';
export type NavView = 'terminal' | 'inception' | 'research' | 'vault';

export interface Candle {
  time: number; // Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume?: number;
  takerBuyBase?: number;
  source?: 'genesis' | 'exchange';
}

export interface TickerItem {
  symbol: string;
  baseAsset: string;
  name?: string;
  rank?: number;
  cmcId?: number;
  logoUrl?: string;
  marketCap?: number;
  sector?: string;
  binanceListed?: boolean;
  price: number;
  change24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  trades24h: number;
}

export interface OrderBookLevel {
  price: number;
  qty: number;
  total: number;
}

export interface OrderBookData {
  symbol: string;
  updatedAt: number;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  imbalance: number;
  spread: number;
  spreadPct: number;
}

export interface LiveTrade {
  id: number;
  price: number;
  qty: number;
  quoteQty: number;
  time: number;
  side: 'BUY' | 'SELL';
}

export interface FuturesMetrics {
  symbol: string;
  liveFuturesFeed: boolean;
  markPrice: number;
  indexPrice: number;
  fundingRate: number;
  annualizedFundingPct: number;
  nextFundingTime: number;
  openInterestUsd: number;
  basisPct: number;
}

export interface SeasonalityMonth {
  monthIndex: number;
  samples: number;
  avgReturnPct: number;
  winRatePct: number;
}

export interface InceptionArchive {
  symbol: string;
  inceptionYear: number;
  totalMonthsAnalyzed: number;
  totalWeeksAnalyzed: number;
  allTimeHigh: number;
  allTimeLow: number;
  monthly: Candle[];
  weekly: Candle[];
  seasonality: SeasonalityMonth[];
}

export type SignalDirection = 'STRONG_LONG' | 'LONG' | 'NEUTRAL' | 'SHORT' | 'STRONG_SHORT';

export interface QuantFactorScore {
  id: 'trend' | 'momentum' | 'orderflow' | 'volatility' | 'cycle' | 'structure';
  score: number; // 0 to 100
  bias: number; // -100 to +100
  detailAr: string;
  detailEn: string;
}

export interface ProjectionPoint {
  time: number;
  mid: number;
  upper: number;
  lower: number;
}

export interface SwingPivot {
  index: number;
  time: number;
  price: number;
  type: 'HIGH' | 'LOW';
}

export interface PatternTrendline {
  startTime: number;
  startPrice: number;
  endTime: number;
  endPrice: number;
}

export interface HarmonicXABCD {
  name: string;
  bias: 'BULLISH' | 'BEARISH';
  points: {
    X: { time: number; price: number };
    A: { time: number; price: number };
    B: { time: number; price: number };
    C: { time: number; price: number };
    D: { time: number; price: number };
  };
  abRatio: number;
  bcRatio: number;
  przLow: number;
  przHigh: number;
}

export interface SmartMoneyZone {
  kind: 'FVG_BULL' | 'FVG_BEAR' | 'OB_DEMAND' | 'OB_SUPPLY';
  startTime: number;
  endTime: number;
  top: number;
  bottom: number;
  label: string;
}

export interface GhostCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  waveLabel?: string;
}

export interface DynamicChartPatterns {
  patternNameAr: string;
  patternNameEn: string;
  patternBias: 'BULLISH' | 'BEARISH' | 'BREAKOUT';
  patternState: 'FORMING' | 'BREAKOUT_CONFIRMED' | 'RETESTING';
  breakoutLevel: number;
  breakoutTargetPrice: number;
  invalidationLevel: number;
  measuredMovePct: number;
  quantAligned: boolean;
  patternConfidence: number;
  upperLine: PatternTrendline | null;
  lowerLine: PatternTrendline | null;
  medianLine: PatternTrendline | null;
  pivots: SwingPivot[];
  harmonic: HarmonicXABCD | null;
  smcZones: SmartMoneyZone[];
  ghostCandles: GhostCandle[];
  digitalLevels?: {
    gannSupport: number;
    gannResistance: number;
    gannPivot: number;
    gannStepDeg: number;
    harmonicCompletionTime: number | null;
    nextCycleTurnTime: number;
    barsToTurn: number;
    cyclePeriodBars: number;
  };
}

export interface MTFTimeframeBias {
  interval: '1h' | '4h';
  trend: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  emaFast: number;
  emaSlow: number;
  rsi14: number;
  score: number; // -100 to +100
}

export interface PreTradeGateReport {
  side: 'LONG' | 'SHORT';
  mtf1h: MTFTimeframeBias | null;
  mtf4h: MTFTimeframeBias | null;
  mtfAligned: boolean;
  mtfReasonAr: string;
  mtfReasonEn: string;
  volumeRatio: number; // current/recent bar vol divided by 20-bar avg
  takerBuyPct: number;
  volumeConfirmed: boolean;
  volumeReasonAr: string;
  volumeReasonEn: string;
  notionalUsd: number;
  roundTripFeeUsd: number;
  grossTpProfitUsd: number;
  netTpProfitUsd: number;
  feeSharePct: number;
  feeViable: boolean;
  feeReasonAr: string;
  feeReasonEn: string;
  allPassed: boolean;
}

export interface BinanceBridgeStatus {
  configured: boolean;
  connected: boolean;
  network: 'TESTNET' | 'MAINNET';
  spotUsdtFree: number;
  futuresUsdtAvailable: number;
  futuresWalletBalance?: number;
  futuresMarginBalance?: number;
  futuresUnrealizedProfit?: number;
  futuresMaxWithdraw?: number;
  futuresPositionMargin?: number;
  canTradeSpot: boolean;
  canTradeFutures: boolean;
  rateLimitedUntil?: number | null;
  stale?: boolean;
  message: string;
}

export interface TradePerformanceStats {
  totalRealizedPnlUsd: number;
  todayRealizedPnlUsd: number;
  winRatePct: number;
  avgWinUsd: number;
  avgLossUsd: number;
  profitFactor: number;
  totalTrades: number;
  wins: number;
  losses: number;
  isRealExchange: boolean;
}

export interface QuantAnalysis {
  symbol: string;
  interval: Timeframe;
  lastPrice: number;
  direction: SignalDirection;
  conviction: number; // 0-100 empirical confluence
  netBias: number; // -100 to +100
  regime: 'TRENDING' | 'MEAN_REVERTING' | 'BREAKOUT_SQUEEZE' | 'TRANSITIONAL';
  recommendedMode: MarketMode;
  recommendedLeverage: number;
  maxSafeLeverage: number;
  kellyFractionPct: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  takeProfit3: number;
  riskRewardRatio: number;
  liquidationPrice: number;
  indicators: {
    ema9: number;
    ema21: number;
    ema55: number;
    ema200: number;
    rsi14: number;
    macdLine: number;
    macdSignal: number;
    macdHistogram: number;
    atr14: number;
    atrPct: number;
    bbUpper: number;
    bbMiddle: number;
    bbLower: number;
    bbWidthPct: number;
    vwap: number;
    vpoc: number;
    hurst: number;
    zScore: number;
    takerBuyRatioPct: number;
    dominantCycleBars: number;
    cyclePhaseDeg: number;
    barsToNextInflection: number;
    structureTag: 'BOS_BULL' | 'BOS_BEAR' | 'CHOCH_BULL' | 'CHOCH_BEAR' | 'RANGE';
  };
  factors: QuantFactorScore[];
  emaSeries: {
    ema9: Array<{ time: number; value: number }>;
    ema21: Array<{ time: number; value: number }>;
    ema55: Array<{ time: number; value: number }>;
    ema200: Array<{ time: number; value: number }>;
  };
  projection: ProjectionPoint[];
  patterns: DynamicChartPatterns;
}

export interface BacktestTrade {
  id: number;
  entryTime: number;
  exitTime: number;
  side: 'LONG' | 'SHORT';
  mode: MarketMode;
  leverage: number;
  conviction: number;
  entryPrice: number;
  exitPrice: number;
  pnlUsd: number;
  returnPct: number;
  exitReason: 'TP' | 'SL' | 'SIGNAL_FLIP' | 'LIQUIDATION';
}

export interface BacktestResult {
  initialCapital: number;
  finalEquity: number;
  totalReturnPct: number;
  buyHoldReturnPct: number;
  alphaPct: number;
  maxDrawdownPct: number;
  winRatePct: number;
  profitFactor: number;
  sharpeRatio: number;
  totalTrades: number;
  liquidations: number;
  avgLeverage: number;
  equityCurve: Array<{ time: number; equity: number; benchmark: number }>;
  trades: BacktestTrade[];
}

export interface VaultPosition {
  id: string;
  symbol: string;
  interval: Timeframe;
  mode: MarketMode;
  side: 'LONG' | 'SHORT';
  leverage: number;
  marginUsd: number;
  notionalUsd: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  liquidationPrice: number;
  conviction: number;
  openedAt: number;
  strategyName: string;
  isRealExchange?: boolean;
  bracketProtected?: boolean;
  hasRealSl?: boolean;
  hasRealTp?: boolean;
  markPrice?: number;
  unrealizedProfitUsd?: number;
  positionQty?: number;
  partialTpTaken?: boolean;
  partialTpPrice?: number;
}

export interface VaultClosedTrade {
  id: string;
  symbol: string;
  mode: MarketMode;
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
}

export interface VaultConfig {
  autoEnabled: boolean;
  minConviction: number;
  maxLeverageCap: number;
  riskPerTradePct: number;
  allowFutures: boolean;
  allowShorts: boolean;
  activeStrategy: 'QUANT_CONFLUENCE' | 'FUNDING_HARVEST' | 'CYCLE_SNIPER';
  dailyMaxLossPct: number;
  dailyProfitTargetPct: number;
  maxConsecutiveLosses: number;
}

export interface DeepResearchResult {
  symbol: string;
  interval: Timeframe;
  generatedAt: number;
  analysis: string;
  sources: Array<{ title: string; uri: string }>;
}

export interface BinancePreflightPair {
  symbol: string;
  markPrice: number;
  minNotional: number;
  minQty: number;
  stepSize: string;
  tickSize: string;
  canOpenWithBalance: boolean;
  suggestedMarginUsd: number;
  suggestedLeverage: number;
  projectedNotionalUsd: number;
}

export interface BinancePreflightResult {
  ready: boolean;
  checkedAt: number;
  symbol: string;
  canTradeFutures: boolean;
  canTradeSpot: boolean;
  futuresAvailableUsd: number;
  spotFreeUsd: number;
  writeAuthVerified: boolean;
  writeAuthDetail: string;
  bracketReady: boolean;
  selectedPair: BinancePreflightPair | null;
  tradablePairs: BinancePreflightPair[];
  warningsAr: string[];
  warningsEn: string[];
}

export type CatalystCategory = 'COIN_EVENT' | 'CRYPTO_NEWS' | 'FED_MACRO';
export type CatalystImpact = 'HIGH' | 'MEDIUM' | 'LOW';
export type CatalystSentiment = 'BULLISH' | 'BEARISH' | 'NEUTRAL';

export interface CatalystItem {
  id: string;
  category: CatalystCategory;
  title: string;
  summary: string;
  source: string;
  url: string;
  publishedAt: number;
  scheduledFor?: string;
  impact: CatalystImpact;
  sentiment: CatalystSentiment;
  coins: string[];
}

export interface CatalystIntelPayload {
  symbol: string;
  updatedAt: number;
  highImpactMacroAlert: string | null;
  highImpactMacroAlertAr: string | null;
  sentimentScore: number; // -100 to +100
  counts: {
    total: number;
    coinEvents: number;
    cryptoNews: number;
    fedMacro: number;
  };
  items: CatalystItem[];
  sourcesActive: string[];
}

export interface ServerAutopilotConfig {
  enabled: boolean;
  pace: HarvestPace;
  marginUsd: number;
  maxLeverageCap: number;
  maxOpenPositions: number;
  makerFirst: boolean;
  allowShorts: boolean;
  minConviction: number;
  liveEpochStartMs?: number;
}

export interface ServerAutopilotLogItem {
  id: string;
  time: number;
  kind: 'OPEN' | 'SCAN' | 'MAKER' | 'LEARN' | 'WARN';
  textAr: string;
  textEn: string;
}

export interface ServerAutopilotState {
  config: ServerAutopilotConfig;
  binanceConfigured: boolean;
  running: boolean;
  lastScanAt: number;
  scansCount: number;
  makerFillsCount: number;
  marketFallbackCount: number;
  estimatedFeesSavedUsd: number;
  btcRegime: 'BULL_PUMP' | 'BEAR_DUMP' | 'NEUTRAL';
  lastDecisionAr: string;
  lastDecisionEn: string;
  logs: ServerAutopilotLogItem[];
  learning: {
    totalSampleTrades: number;
    maturity: 'COLD_START' | 'LEARNING' | 'CALIBRATED';
    currentSessionLabelAr: string;
    currentSessionLabelEn: string;
    overallWinRatePct: number;
    overallProfitFactor: number;
    slMultiplier: number;
    partialTpMultiplier: number;
    streakSizeMultiplier: number;
    topSymbols: Array<{
      key: string;
      winRatePct: number;
      profitFactor: number;
      totalPnlUsd: number;
      scoreDelta: number;
    }>;
    frozenSymbols: Array<{
      key: string;
      consecutiveLosses: number;
      totalPnlUsd: number;
    }>;
    calibrationNotesAr: string[];
    calibrationNotesEn: string[];
  };
}


