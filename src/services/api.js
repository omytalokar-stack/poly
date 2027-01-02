/**
 * Centralized API layer for the `money` BTC 5m Polymarket Bot Dashboard.
 *
 * Connecting your Node.js / Render backend:
 *   Set `VITE_API_BASE_URL=https://your-service.onrender.com` in `.env`
 *   All functions automatically switch from realistic local mock data to live
 *   REST requests without modifying any UI component.
 */

export const INR_PER_USD = 92.42;

const API_BASE_URL = (import.meta.env?.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const USE_MOCK = !API_BASE_URL;

// -------------------- Internal Mock Store --------------------

const NOW = () => Date.now();
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function formatISTTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function formatISTDate(timestamp) {
  return new Date(timestamp).toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: 'numeric',
  });
}

function getNext10PmIstIso() {
  const now = new Date();
  // Convert to IST (+05:30)
  const istOffsetMs = 5.5 * HOUR;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const target = new Date(istNow);
  target.setUTCHours(22, 0, 0, 0);
  if (target.getTime() <= istNow.getTime()) {
    target.setUTCDate(target.getUTCDate() + 1);
  }
  return new Date(target.getTime() - istOffsetMs).toISOString();
}

const mockState = {
  botRunning: true,
  mode: 'paper', // 'paper' | 'live'
  liveBalanceUsd: 100,
  settings: {
    currency: 'INR',
    consensusRule: 5,
    volumeMultiplier: 1.25,
    trapWickPct: 45,
    entryMinCents: 45,
    entryMaxCents: 65,
    roundCutoffSec: 45,
    pollingIntervalSec: 3,
  },
  openTrades: [
    {
      id: 'ord-open-1',
      market: 'BTC Up or Down 5m',
      windowLabel: 'Current 5m round',
      side: 'UP',
      entryCents: 54,
      currentCents: 59,
      stakeUsd: 5.0,
      endsAt: NOW() + 134 * 1000, // 02:14 left
      basis: '5m: 5/6 UP · 1m Vol: 1.42x · Wick: 21%',
    },
    {
      id: 'ord-open-2',
      market: 'BTC Up or Down 5m',
      windowLabel: 'Follow-up window',
      side: 'DOWN',
      entryCents: 49,
      currentCents: 47,
      stakeUsd: 4.0,
      endsAt: NOW() + 248 * 1000, // 04:08 left
      basis: '5m: 5/6 DOWN · 1m Vol: 1.31x · Wick: 29%',
    },
  ],
  btcPrice: 97428.4,
  priceToBeat: 97364.0,
  oddsUpCents: 58,
  ordersSummary: {
    todayWins: 11,
    todayLosses: 4,
    liveAvailableProfitUsd: 31.84,
    liveLossUsd: 11.4,
    snapshot10PmUsd: 248.65,
    snapshot10PmLabel: "Today's 10 PM Available Fund",
    snapshot10PmTakenAt: 'Saved 10:00 PM IST',
  },
  brain: {
    lastAnalysisTickAt: NOW() - 1200,
    signalsEvaluatedToday: 184,
    trapsBlockedToday: 29,
    circuitBreaker: 'Healthy',
    skipLogsCount: 46,
  },
  lastSkip: {
    code: 'LOW_VOLUME_FAKEOUT',
    message: '1m candle volume 1.08x below 1.25x threshold',
    at: NOW() - 4 * MIN,
  },
  connections: [
    {
      id: 'binance',
      name: 'Binance Public API',
      endpoint: 'api.binance.com',
      status: 'healthy',
      latencyMs: 68,
      lastSyncAt: NOW() - 1400,
      note: 'Spot BTCUSDT klines & book',
    },
    {
      id: 'gamma',
      name: 'Polymarket Gamma API',
      endpoint: 'gamma-api.polymarket.com',
      status: 'healthy',
      latencyMs: 118,
      lastSyncAt: NOW() - 2100,
      note: 'Market discovery & round metadata',
    },
    {
      id: 'clob',
      name: 'Polymarket CLOB API',
      endpoint: 'clob.polymarket.com',
      status: 'healthy',
      latencyMs: 142,
      lastSyncAt: NOW() - 1600,
      note: 'Order book depth & share quotes',
    },
    {
      id: 'mongo',
      name: 'MongoDB Atlas',
      endpoint: 'cluster0.mongodb.net',
      status: 'healthy',
      latencyMs: 49,
      lastSyncAt: NOW() - 3200,
      note: 'M0 Free Tier · Auto snapshots active',
      storage: {
        usedMb: 14,
        totalMb: 512,
        percent: 2.7,
      },
    },
    {
      id: 'render',
      name: 'Render Backend',
      endpoint: '/api/health/live',
      status: 'healthy',
      latencyMs: 84,
      lastSyncAt: NOW() - 1000,
      note: 'Service live · Memory 112 MB',
      uptime: '99.94% · 6d 14h',
    },
  ],
  closedTrades: [],
  nextWaitUntil: 0,
};

// Seed realistic historical trades across Today, Week, Month, Year
function seedClosedTrades() {
  const base = NOW();
  const seeds = [
    // Today - Profits
    { offset: 18 * MIN, side: 'UP', entry: 52, payout: 100, stake: 5.0, basis: '5m: 6/6 UP · 1m Vol: 1.48x · Wick: 18%' },
    { offset: 41 * MIN, side: 'DOWN', entry: 56, payout: 100, stake: 5.0, basis: '5m: 5/6 DOWN · 1m Vol: 1.32x · Wick: 24%' },
    { offset: 72 * MIN, side: 'UP', entry: 48, payout: 100, stake: 4.5, basis: '5m: 6/6 UP · 1m Vol: 1.64x · Wick: 12%' },
    { offset: 115 * MIN, side: 'UP', entry: 59, payout: 100, stake: 5.0, basis: '5m: 5/6 UP · 1m Vol: 1.29x · Wick: 31%' },
    { offset: 162 * MIN, side: 'DOWN', entry: 53, payout: 100, stake: 5.0, basis: '5m: 6/6 DOWN · 1m Vol: 1.55x · Wick: 19%' },
    { offset: 210 * MIN, side: 'UP', entry: 51, payout: 100, stake: 4.0, basis: '5m: 5/6 UP · 1m Vol: 1.37x · Wick: 27%' },
    // Today - Losses
    { offset: 29 * MIN, side: 'DOWN', entry: 55, payout: 0, stake: 3.0, basis: '5m: 5/6 DOWN · 1m Vol: 1.28x · Wick: 38%' },
    { offset: 95 * MIN, side: 'UP', entry: 57, payout: 0, stake: 2.8, basis: '5m: 5/6 UP · 1m Vol: 1.26x · Wick: 41%' },
    { offset: 188 * MIN, side: 'DOWN', entry: 52, payout: 0, stake: 3.1, basis: '5m: 5/6 DOWN · 1m Vol: 1.33x · Wick: 34%' },
    { offset: 245 * MIN, side: 'UP', entry: 61, payout: 0, stake: 2.5, basis: '5m: 5/6 UP · 1m Vol: 1.30x · Wick: 39%' },
    // This Week
    { offset: 1.4 * DAY, side: 'UP', entry: 50, payout: 100, stake: 6.0, basis: '5m: 6/6 UP · 1m Vol: 1.71x · Wick: 16%' },
    { offset: 2.2 * DAY, side: 'DOWN', entry: 54, payout: 100, stake: 5.0, basis: '5m: 5/6 DOWN · 1m Vol: 1.42x · Wick: 22%' },
    { offset: 2.8 * DAY, side: 'UP', entry: 58, payout: 0, stake: 3.5, basis: '5m: 5/6 UP · 1m Vol: 1.27x · Wick: 43%' },
    { offset: 3.6 * DAY, side: 'UP', entry: 47, payout: 100, stake: 5.5, basis: '5m: 6/6 UP · 1m Vol: 1.58x · Wick: 14%' },
    { offset: 4.5 * DAY, side: 'DOWN', entry: 53, payout: 0, stake: 4.0, basis: '5m: 5/6 DOWN · 1m Vol: 1.31x · Wick: 37%' },
    { offset: 5.2 * DAY, side: 'UP', entry: 55, payout: 100, stake: 5.0, basis: '5m: 6/6 UP · 1m Vol: 1.49x · Wick: 20%' },
    // This Month
    { offset: 10 * DAY, side: 'DOWN', entry: 49, payout: 100, stake: 6.5, basis: '5m: 6/6 DOWN · 1m Vol: 1.62x · Wick: 17%' },
    { offset: 14 * DAY, side: 'UP', entry: 60, payout: 0, stake: 4.2, basis: '5m: 5/6 UP · 1m Vol: 1.29x · Wick: 42%' },
    { offset: 18 * DAY, side: 'UP', entry: 52, payout: 100, stake: 7.0, basis: '5m: 6/6 UP · 1m Vol: 1.83x · Wick: 11%' },
    { offset: 22 * DAY, side: 'DOWN', entry: 56, payout: 0, stake: 3.8, basis: '5m: 5/6 DOWN · 1m Vol: 1.28x · Wick: 40%' },
    // This Year
    { offset: 48 * DAY, side: 'UP', entry: 51, payout: 100, stake: 8.0, basis: '5m: 6/6 UP · 1m Vol: 1.91x · Wick: 15%' },
    { offset: 82 * DAY, side: 'DOWN', entry: 53, payout: 100, stake: 7.5, basis: '5m: 5/6 DOWN · 1m Vol: 1.44x · Wick: 23%' },
    { offset: 114 * DAY, side: 'UP', entry: 59, payout: 0, stake: 4.5, basis: '5m: 5/6 UP · 1m Vol: 1.25x · Wick: 44%' },
    { offset: 165 * DAY, side: 'UP', entry: 46, payout: 100, stake: 9.0, basis: '5m: 6/6 UP · 1m Vol: 2.04x · Wick: 10%' },
  ];

  return seeds.map((s, idx) => {
    const closedAt = base - s.offset;
    const isProfit = s.payout > 0;
    const netPnlUsd = isProfit
      ? Number(((s.stake * (100 - s.entry)) / s.entry).toFixed(2))
      : -Number(s.stake.toFixed(2));
    return {
      id: `hist-${idx + 1}`,
      market: 'BTC Up or Down 5m',
      side: s.side,
      entryCents: s.entry,
      payoutCents: s.payout,
      stakeUsd: s.stake,
      netPnlUsd,
      closedAt,
      timeLabel: formatISTTime(closedAt),
      dateLabel: formatISTDate(closedAt),
      basis: s.basis,
      outcome: isProfit ? 'profit' : 'loss',
    };
  });
}

mockState.closedTrades = seedClosedTrades();

// Gentle live drift so dashboards feel alive on every poll
function advanceMockSimulation() {
  const now = NOW();

  // If bot paused, keep values calm
  if (!mockState.botRunning) {
    return;
  }

  // Subtle BTC spot and Polymarket odds drift
  const drift = (Math.random() - 0.48) * 18.5;
  mockState.btcPrice = Number((mockState.btcPrice + drift).toFixed(2));
  const oddsDelta = Math.random() > 0.65 ? (Math.random() > 0.48 ? 1 : -1) : 0;
  mockState.oddsUpCents = Math.min(72, Math.max(32, mockState.oddsUpCents + oddsDelta));

  // Update open trades
  mockState.openTrades = mockState.openTrades.filter((trade) => {
    const secondsLeft = Math.max(0, Math.round((trade.endsAt - now) / 1000));
    if (secondsLeft === 0) {
      // Settle trade into history
      const isWin =
        (trade.side === 'UP' && trade.currentCents >= trade.entryCents) ||
        (trade.side === 'DOWN' && trade.currentCents <= trade.entryCents);
      const payout = isWin ? 100 : 0;
      const netPnlUsd = isWin
        ? Number(((trade.stakeUsd * (100 - trade.entryCents)) / trade.entryCents).toFixed(2))
        : -Number(trade.stakeUsd.toFixed(2));

      mockState.closedTrades.unshift({
        id: `hist-${now}`,
        market: trade.market,
        side: trade.side,
        entryCents: trade.entryCents,
        payoutCents: payout,
        stakeUsd: trade.stakeUsd,
        netPnlUsd,
        closedAt: now,
        timeLabel: formatISTTime(now),
        dateLabel: formatISTDate(now),
        basis: trade.basis,
        outcome: isWin ? 'profit' : 'loss',
      });

      if (isWin) {
        mockState.ordersSummary.todayWins += 1;
        mockState.ordersSummary.liveAvailableProfitUsd = Number(
          (mockState.ordersSummary.liveAvailableProfitUsd + netPnlUsd).toFixed(2),
        );
      } else {
        mockState.ordersSummary.todayLosses += 1;
        mockState.ordersSummary.liveLossUsd = Number(
          (mockState.ordersSummary.liveLossUsd + Math.abs(netPnlUsd)).toFixed(2),
        );
      }
      mockState.nextWaitUntil = now + 12 * 1000;
      return false;
    }
    const move = Math.random() > 0.55 ? (Math.random() > 0.46 ? 1 : -1) : 0;
    trade.currentCents = Math.min(89, Math.max(18, trade.currentCents + move));
    return true;
  });

  // Re-open a fresh round after short waiting pause so demo stays alive
  if (mockState.openTrades.length === 0 && now > mockState.nextWaitUntil) {
    const side = mockState.oddsUpCents >= 50 ? 'UP' : 'DOWN';
    const entry = side === 'UP' ? mockState.oddsUpCents : 100 - mockState.oddsUpCents;
    mockState.openTrades.push({
      id: `ord-open-${now}`,
      market: 'BTC Up or Down 5m',
      windowLabel: 'Current 5m round',
      side,
      entryCents: Math.min(64, Math.max(46, entry)),
      currentCents: Math.min(66, Math.max(44, entry + (Math.random() > 0.5 ? 2 : -1))),
      stakeUsd: 5.0,
      endsAt: now + 286 * 1000,
      basis: `5m: ${mockState.settings.consensusRule}/6 ${side} · 1m Vol: 1.38x · Wick: 23%`,
    });
  }

  // Smoothly wiggle live PnL numbers in Orders ticker
  const profitWiggle = (Math.random() - 0.46) * 0.48;
  const lossWiggle = (Math.random() - 0.52) * 0.22;
  mockState.ordersSummary.liveAvailableProfitUsd = Math.max(
    0,
    Number((mockState.ordersSummary.liveAvailableProfitUsd + profitWiggle).toFixed(2)),
  );
  mockState.ordersSummary.liveLossUsd = Math.max(
    0,
    Number((mockState.ordersSummary.liveLossUsd + lossWiggle).toFixed(2)),
  );

  // Update brain tick
  mockState.brain.lastAnalysisTickAt = now;
  if (Math.random() > 0.65) {
    mockState.brain.signalsEvaluatedToday += 1;
  }

  // Touch connection sync timestamps slightly
  mockState.connections = mockState.connections.map((conn) => ({
    ...conn,
    lastSyncAt: now - Math.floor(Math.random() * 2500 + 400),
    latencyMs: Math.max(24, conn.latencyMs + Math.floor((Math.random() - 0.5) * 14)),
  }));
}

async function requestJson(path, options = {}) {
  const url = `${API_BASE_URL}${path}`;
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  if (!res.ok) {
    const body = await res.text();
    let message = body;
    if (body) {
      try {
        const payload = JSON.parse(body);
        message = payload.error || payload.message || body;
      } catch {
        message = body;
      }
    }
    throw new Error(message || `API ${res.status}: ${res.statusText}`);
  }
  return res.json();
}

const delay = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));

// -------------------- Public API Methods --------------------

export async function fetchOpenTrades() {
  if (!USE_MOCK) {
    return requestJson('/api/trades/open');
  }
  advanceMockSimulation();
  const now = NOW();
  return mockState.openTrades.map((trade) => {
    const isUp = trade.side === 'UP';
    const priceDiff = isUp
      ? trade.currentCents - trade.entryCents
      : trade.entryCents - trade.currentCents;
    const unrealizedPnlPct = Number(((priceDiff / trade.entryCents) * 100).toFixed(1));
    const unrealizedPnlUsd = Number(((trade.stakeUsd * priceDiff) / trade.entryCents).toFixed(2));
    return {
      ...trade,
      unrealizedPnlUsd,
      unrealizedPnlPct,
      secondsLeft: Math.max(0, Math.round((trade.endsAt - now) / 1000)),
    };
  });
}

export async function fetchSignals() {
  if (!USE_MOCK) {
    return requestJson('/api/signals/live');
  }
  advanceMockSimulation();
  const gap = mockState.btcPrice - mockState.priceToBeat;
  const isUpBias = gap >= 0;
  const ratio = Number((1.31 + (Math.random() - 0.45) * 0.14).toFixed(2));
  const wickPct = Math.round(24 + (Math.random() - 0.5) * 16);
  const volPassed = ratio >= mockState.settings.volumeMultiplier;
  const wickPassed = wickPct <= mockState.settings.trapWickPct;

  const indicators = [
    {
      id: 'ema',
      name: 'EMA 9/21',
      vote: isUpBias ? 'UP' : 'DOWN',
      value: isUpBias ? '+0.14%' : '-0.11%',
    },
    {
      id: 'vwap',
      name: 'VWAP',
      vote: isUpBias ? 'UP' : 'DOWN',
      value: gap >= 0 ? 'Above' : 'Below',
    },
    {
      id: 'rsi',
      name: 'RSI (14)',
      vote: 'UP',
      value: `${(57.4 + (Math.random() - 0.5) * 2.2).toFixed(1)}`,
    },
    {
      id: 'gap',
      name: 'Price-to-Beat Gap',
      vote: gap >= 0 ? 'UP' : 'DOWN',
      value: `${gap >= 0 ? '+' : ''}$${gap.toFixed(1)}`,
    },
    {
      id: 'orderbook',
      name: 'Order Book Pressure',
      vote: 'UP',
      value: `${(58 + (Math.random() - 0.5) * 4).toFixed(0)}% bids`,
    },
    {
      id: 'macd',
      name: 'MACD (6,13,4)',
      vote: 'DOWN',
      value: '-4.2 hist',
    },
  ];

  const upVotes = indicators.filter((i) => i.vote === 'UP').length;
  const downVotes = indicators.filter((i) => i.vote === 'DOWN').length;
  const consensusSide = upVotes >= downVotes ? 'UP' : 'DOWN';
  const consensusCount = Math.max(upVotes, downVotes);

  return {
    updatedAt: NOW(),
    coin: 'BTC',
    symbol: 'BTCUSDT',
    timeframe: '5m',
    btcPrice: mockState.btcPrice,
    priceToBeat: mockState.priceToBeat,
    consensusSide,
    consensusCount,
    consensusTotal: 6,
    consensusRule: mockState.settings.consensusRule,
    indicators,
    confirmationGate: {
      directionMatch: {
        passed: consensusCount >= mockState.settings.consensusRule,
        label: 'Direction Match',
        detail: `${consensusCount}/6 ${consensusSide} vs 1m candle`,
      },
      validVolume: {
        passed: volPassed,
        label: 'Valid Volume',
        detail: `${ratio.toFixed(2)}x avgVol20 (min ${mockState.settings.volumeMultiplier.toFixed(2)}x)`,
        ratio,
        threshold: mockState.settings.volumeMultiplier,
      },
      trapDetector: {
        passed: wickPassed,
        label: 'Trap Detector',
        detail: `Wick ${wickPct}% (max ${mockState.settings.trapWickPct}%)`,
        wickPct,
        maxWickPct: mockState.settings.trapWickPct,
      },
    },
    odds: {
      upCents: mockState.oddsUpCents,
      downCents: 100 - mockState.oddsUpCents,
      spreadCents: 2,
      marketLabel: 'BTC Up or Down 5m',
    },
    lastSkip: mockState.lastSkip,
    scans: [
      {
        id: 'mock-btc-5m',
        coin: 'BTC',
        symbol: 'BTCUSDT',
        timeframe: '5m',
        marketLabel: 'BTC Up or Down 5m',
        status: 'ready',
        consensusSide,
        consensusCount,
        consensusTotal: 6,
        consensusRule: mockState.settings.consensusRule,
        upCents: mockState.oddsUpCents,
        downCents: 100 - mockState.oddsUpCents,
        lastSkipCode: null,
        statusMessage: '',
        endsAt: NOW() + 180_000,
      },
      {
        id: 'mock-eth-15m',
        coin: 'ETH',
        symbol: 'ETHUSDT',
        timeframe: '15m',
        marketLabel: 'ETH Up or Down 15m',
        status: 'blocked',
        consensusSide: 'DOWN',
        consensusCount: 4,
        consensusTotal: 6,
        consensusRule: mockState.settings.consensusRule,
        upCents: 47,
        downCents: 53,
        lastSkipCode: 'LOW_CONSENSUS',
        statusMessage: '4/6 indicators agree',
        endsAt: NOW() + 540_000,
      },
      {
        id: 'mock-sol-1h',
        coin: 'SOL',
        symbol: 'SOLUSDT',
        timeframe: '1h',
        marketLabel: 'SOL Up or Down 1h',
        status: 'blocked',
        consensusSide: 'UP',
        consensusCount: 5,
        consensusTotal: 6,
        consensusRule: mockState.settings.consensusRule,
        upCents: 68,
        downCents: 32,
        lastSkipCode: 'ODDS_OUT_OF_RANGE',
        statusMessage: 'UP share exceeds the entry range',
        endsAt: NOW() + 2100_000,
      },
    ],
    riskGuard: {
      dailyNetRealizedUsd:
        mockState.ordersSummary.liveAvailableProfitUsd -
        mockState.ordersSummary.liveLossUsd,
      dailyMaxLossUsd: 15,
      openPositions: mockState.openTrades.length,
      maxOpenPositions: 3,
      paperStakeUsd: 5,
      blocked: false,
      blockReason: null,
      availableBalanceUsd:
        mockState.mode === 'live' ? mockState.liveBalanceUsd : null,
    },
  };
}

export async function fetchOrdersSummary() {
  if (!USE_MOCK) {
    return requestJson('/api/orders/summary');
  }
  advanceMockSimulation();
  const s = mockState.ordersSummary;
  return {
    updatedAt: NOW(),
    todayWins: s.todayWins,
    todayLosses: s.todayLosses,
    liveAvailableProfitUsd: s.liveAvailableProfitUsd,
    liveLossUsd: s.liveLossUsd,
    netTodayUsd: Number((s.liveAvailableProfitUsd - s.liveLossUsd).toFixed(2)),
    snapshot10PmUsd: s.snapshot10PmUsd,
    snapshot10PmLabel: s.snapshot10PmLabel,
    snapshot10PmTakenAt: s.snapshot10PmTakenAt,
  };
}

export async function fetchHistory({ side = 'profit', range = 'today' } = {}) {
  if (!USE_MOCK) {
    const qs = new URLSearchParams({ side, range }).toString();
    return requestJson(`/api/orders/history?${qs}`);
  }
  await delay(90);
  const now = NOW();
  const cutoffs = {
    today: DAY,
    week: 7 * DAY,
    month: 30 * DAY,
    year: 365 * DAY,
  };
  const cutoffMs = now - (cutoffs[range] || DAY);

  const filtered = mockState.closedTrades
    .filter((t) => t.outcome === side && t.closedAt >= cutoffMs)
    .sort((a, b) => b.closedAt - a.closedAt);

  const totalUsd = Number(
    filtered.reduce((sum, t) => sum + Math.abs(t.netPnlUsd), 0).toFixed(2),
  );

  return {
    side,
    range,
    totalUsd,
    tradeCount: filtered.length,
    trades: filtered,
  };
}

export async function fetchProfileState() {
  if (!USE_MOCK) {
    return requestJson('/api/profile/state');
  }
  return {
    botRunning: mockState.botRunning,
    mode: mockState.mode,
    liveBalanceUsd:
      mockState.mode === 'live' ? mockState.liveBalanceUsd : null,
    connections: mockState.connections.map((c) => ({ ...c })),
    brain: { ...mockState.brain },
    settings: { ...mockState.settings },
    nextSnapshotIso: getNext10PmIstIso(),
    lastSnapshotAt: mockState.ordersSummary.snapshot10PmTakenAt,
    snapshotBalanceUsd: mockState.ordersSummary.snapshot10PmUsd,
  };
}

export async function updateSettings(partial) {
  if (!USE_MOCK) {
    return requestJson('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(partial),
    });
  }
  await delay(60);
  mockState.settings = { ...mockState.settings, ...partial };
  return { ...mockState.settings };
}

export async function toggleBotMaster(running) {
  if (!USE_MOCK) {
    return requestJson('/api/bot/toggle', {
      method: 'POST',
      body: JSON.stringify({ running }),
    });
  }
  await delay(100);
  mockState.botRunning = running;
  return { botRunning: mockState.botRunning };
}

export async function toggleTradingMode(tradingMode) {
  if (!['paper', 'live'].includes(tradingMode)) {
    throw new Error('tradingMode must be paper or live.');
  }
  if (!USE_MOCK) {
    return requestJson('/api/bot/mode', {
      method: 'POST',
      body: JSON.stringify({ tradingMode }),
    });
  }
  await delay(120);
  mockState.mode = tradingMode;
  return {
    mode: mockState.mode,
    tradingMode: mockState.mode,
    balanceUsd: mockState.mode === 'live' ? mockState.liveBalanceUsd : null,
  };
}

export async function runSnapshotNow() {
  if (!USE_MOCK) {
    return requestJson('/api/snapshots/run', { method: 'POST' });
  }
  await delay(320);
  const net = mockState.ordersSummary.liveAvailableProfitUsd - mockState.ordersSummary.liveLossUsd;
  const newBalance = Number(Math.max(0, 228.21 + net).toFixed(2));
  const label = `Updated ${formatISTTime(NOW())} IST`;
  mockState.ordersSummary.snapshot10PmUsd = newBalance;
  mockState.ordersSummary.snapshot10PmTakenAt = label;
  return {
    snapshotBalanceUsd: newBalance,
    lastSnapshotAt: label,
  };
}

export async function testAllConnections() {
  if (!USE_MOCK) {
    return requestJson('/api/health/test-all', { method: 'POST' });
  }
  await delay(650);
  const now = NOW();
  mockState.connections = mockState.connections.map((conn) => {
    const baseLatency =
      conn.id === 'mongo' ? 42 : conn.id === 'binance' ? 61 : conn.id === 'render' ? 76 : 112;
    return {
      ...conn,
      status: 'healthy',
      latencyMs: baseLatency + Math.floor(Math.random() * 28),
      lastSyncAt: now,
    };
  });
  return mockState.connections.map((c) => ({ ...c }));
}

export async function clearOldSkipLogs() {
  if (!USE_MOCK) {
    return requestJson('/api/logs/skips', { method: 'DELETE' });
  }
  await delay(260);
  const removed = mockState.brain.skipLogsCount;
  mockState.brain.skipLogsCount = 0;
  mockState.lastSkip = null;
  return { removed };
}

export async function exportHistoryCsv(currency = 'INR') {
  const trades = USE_MOCK
    ? [...mockState.closedTrades].sort((a, b) => b.closedAt - a.closedAt)
    : (await fetchHistory({ side: 'profit', range: 'year' })).trades.concat(
        (await fetchHistory({ side: 'loss', range: 'year' })).trades,
      );

  const rate = currency === 'INR' ? INR_PER_USD : 1;
  const symbol = currency === 'INR' ? 'INR' : 'USD';
  const headers = ['Date', 'Time (IST)', 'Market', 'Side', 'Outcome', 'Entry (cents)', 'Payout (cents)', `Stake (${symbol})`, `Net PnL (${symbol})`, 'Basis'];
  const rows = trades.map((t) => [
    t.dateLabel,
    t.timeLabel,
    t.market,
    t.side,
    t.outcome.toUpperCase(),
    t.entryCents,
    t.payoutCents,
    (t.stakeUsd * rate).toFixed(2),
    (t.netPnlUsd * rate).toFixed(2),
    `"${t.basis.replace(/"/g, '""')}"`,
  ]);

  const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `money-btc5m-history-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return { count: trades.length };
}

export function isUsingMockData() {
  return USE_MOCK;
}
