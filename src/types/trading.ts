export type CurrencyCode = 'INR' | 'USD';
export type TradingMode = 'paper' | 'live';
export type TradeSide = 'UP' | 'DOWN';
export type NavTab = 'home' | 'signals' | 'orders' | 'profile';
export type HistorySide = 'profit' | 'loss';
export type HistoryRange = 'today' | 'week' | 'month' | 'year';
export type HealthStatus = 'healthy' | 'degraded' | 'offline';
export type ConsensusRule = 5 | 6;
export type PollingIntervalSec = 3 | 5 | 10;

export interface OpenTrade {
  id: string;
  market: string;
  windowLabel: string;
  side: TradeSide;
  entryCents: number;
  currentCents: number;
  stakeUsd: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
  endsAt: number; // unix ms
  secondsLeft: number;
  basis: string;
}

export interface SignalIndicator {
  id: string;
  name: string;
  vote: 'UP' | 'DOWN' | 'NEUTRAL';
  value: string;
}

export interface MarketScan {
  id: string;
  coin: string;
  symbol: string;
  timeframe: '5m' | '15m' | '1h';
  marketLabel: string;
  status: 'ready' | 'blocked' | 'unavailable';
  consensusSide: TradeSide;
  consensusCount: number;
  consensusTotal: number;
  consensusRule: ConsensusRule;
  upCents: number;
  downCents: number;
  lastSkipCode: string | null;
  statusMessage: string;
  endsAt: number;
}

export interface RiskGuardState {
  dailyNetRealizedUsd: number;
  dailyMaxLossUsd: number;
  openPositions: number;
  maxOpenPositions: number;
  paperStakeUsd: number;
  blocked: boolean;
  blockReason: string | null;
  availableBalanceUsd?: number | null;
}

export interface SignalsPayload {
  updatedAt: number;
  coin: string;
  symbol: string;
  timeframe: '5m' | '15m' | '1h';
  btcPrice: number;
  priceToBeat: number;
  consensusSide: TradeSide;
  consensusCount: number;
  consensusTotal: number;
  consensusRule: ConsensusRule;
  indicators: SignalIndicator[];
  confirmationGate: {
    directionMatch: { passed: boolean; label: string; detail: string };
    validVolume: { passed: boolean; label: string; detail: string; ratio: number; threshold: number };
    trapDetector: { passed: boolean; label: string; detail: string; wickPct: number; maxWickPct: number };
  };
  odds: {
    upCents: number;
    downCents: number;
    spreadCents: number;
    marketLabel: string;
  };
  lastSkip: {
    code: string;
    message: string;
    at: number;
  } | null;
  scans: MarketScan[];
  riskGuard: RiskGuardState | null;
}

export interface OrdersSummary {
  updatedAt: number;
  todayWins: number;
  todayLosses: number;
  liveAvailableProfitUsd: number;
  liveLossUsd: number;
  netTodayUsd: number;
  snapshot10PmUsd: number;
  snapshot10PmLabel: string;
  snapshot10PmTakenAt: string;
}

export interface ClosedTrade {
  id: string;
  market: string;
  side: TradeSide;
  entryCents: number;
  payoutCents: number;
  stakeUsd: number;
  netPnlUsd: number;
  closedAt: number;
  timeLabel: string;
  dateLabel: string;
  basis: string;
  outcome: 'profit' | 'loss';
}

export interface HistoryResponse {
  side: HistorySide;
  range: HistoryRange;
  totalUsd: number;
  tradeCount: number;
  trades: ClosedTrade[];
}

export interface ServiceConnection {
  id: string;
  name: string;
  endpoint?: string;
  status: HealthStatus;
  latencyMs: number;
  lastSyncAt: number;
  note?: string;
  storage?: {
    usedMb: number;
    totalMb: number;
    percent: number;
  };
  uptime?: string;
}

export interface BotSettings {
  currency: CurrencyCode;
  consensusRule: ConsensusRule;
  volumeMultiplier: number;
  trapWickPct: number;
  entryMinCents: number;
  entryMaxCents: number;
  roundCutoffSec: number;
  pollingIntervalSec: PollingIntervalSec;
}

export interface BrainHealth {
  lastAnalysisTickAt: number;
  signalsEvaluatedToday: number;
  trapsBlockedToday: number;
  circuitBreaker: 'Healthy' | 'Cooldown' | 'Tripped';
  skipLogsCount: number;
}

export interface ProfileState {
  botRunning: boolean;
  mode: TradingMode;
  liveBalanceUsd: number | null;
  connections: ServiceConnection[];
  brain: BrainHealth;
  settings: BotSettings;
  nextSnapshotIso: string;
  lastSnapshotAt: string;
  snapshotBalanceUsd: number;
}
