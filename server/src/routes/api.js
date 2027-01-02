import { Router } from 'express';
import mongoose from 'mongoose';
import { arePolymarketCredentialsConfigured, config } from '../config.js';
import { BotConfig, getBotConfig } from '../models/BotConfig.js';
import { Order } from '../models/Order.js';
import { SkipLog } from '../models/SkipLog.js';
import { getLastAnalysisTickAt, getLatestAnalysis } from '../services/analysisLoop.js';
import {
  getPublicConnectionStates,
  testPublicConnections,
} from '../services/marketData.js';
import {
  clearSkipLogs,
  formatIstDate,
  formatIstTime,
  getLatestSnapshot,
  nextSnapshotDate,
  takeDailySnapshot,
} from '../services/paperEngine.js';
import { executionRouter } from '../services/executionRouter.js';
import { runLivePreflight } from '../services/livePreflight.js';
import { getAvailableBalanceUsd } from '../services/polymarketExecutor.js';

export const apiRouter = Router();

const asyncRoute = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

const DAY_MS = 24 * 60 * 60 * 1000;
const HISTORY_RANGES = {
  today: DAY_MS,
  week: 7 * DAY_MS,
  month: 30 * DAY_MS,
  year: 365 * DAY_MS,
};
function activeOrderModeFilter() {
  return config.tradingMode === 'live'
    ? { mode: 'live' }
    : { mode: { $ne: 'live' } };
}

function settingsPayload(botConfig) {
  return {
    mode: botConfig.mode,
    tradingMode: botConfig.mode,
    currency: botConfig.currency,
    consensusRule: botConfig.minConsensusVotes,
    volumeMultiplier: botConfig.volumeMultiplier,
    trapWickPct: botConfig.maxWickPercent,
    entryMinCents: botConfig.minEntryCents,
    entryMaxCents: botConfig.maxEntryCents,
    roundCutoffSec: botConfig.cutoffSeconds,
    pollingIntervalSec: botConfig.pollingIntervalMs / 1000,
  };
}

function orderPayload(order) {
  const priceDiff = order.side === 'UP'
    ? order.currentCents - order.entryCents
    : order.entryCents - order.currentCents;
  const unrealizedPnlUsd = Number(
    ((order.stakeUsd * priceDiff) / order.entryCents).toFixed(2),
  );
  return {
    id: String(order._id),
    market: order.market,
    windowLabel: `Current ${order.timeframe || '5m'} round`,
    side: order.side,
    entryCents: order.entryCents,
    currentCents: order.currentCents,
    stakeUsd: order.stakeUsd,
    unrealizedPnlUsd,
    unrealizedPnlPct: Number(((priceDiff / order.entryCents) * 100).toFixed(1)),
    endsAt: order.endsAt.getTime(),
    secondsLeft: Math.max(0, Math.round((order.endsAt.getTime() - Date.now()) / 1000)),
    basis: order.basis,
    mode: order.mode || 'paper',
    tradingMode: order.mode || 'paper',
  };
}

function closedOrderPayload(order) {
  return {
    id: String(order._id),
    market: order.market,
    side: order.side,
    entryCents: order.entryCents,
    payoutCents: order.payoutCents,
    stakeUsd: order.stakeUsd,
    netPnlUsd: order.netPnlUsd,
    closedAt: order.closedAt.getTime(),
    timeLabel: formatIstTime(order.closedAt),
    dateLabel: formatIstDate(order.closedAt),
    basis: order.basis,
    outcome: order.outcome,
    mode: order.mode || 'paper',
    tradingMode: order.mode || 'paper',
  };
}

function formatUptime(seconds) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${days}d ${hours}h ${minutes}m`;
}

async function getMongoMetrics() {
  const startedAt = Date.now();
  await mongoose.connection.db.admin().ping();
  const stats = await mongoose.connection.db.stats();
  const usedBytes = (stats.storageSize || 0) + (stats.indexSize || 0);
  const usedMb = Number((usedBytes / (1024 * 1024)).toFixed(1));
  const totalMb = config.mongoStorageLimitMb;
  return {
    id: 'mongo',
    name: 'MongoDB Atlas',
    endpoint: mongoose.connection.host || 'MongoDB Atlas',
    status: 'healthy',
    latencyMs: Date.now() - startedAt,
    lastSyncAt: Date.now(),
    note: 'Database reachable',
    storage: {
      usedMb,
      totalMb,
      percent: Number(Math.min(100, (usedMb / totalMb) * 100).toFixed(1)),
    },
  };
}

async function getBackendHealth() {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);
  try {
    const response = await fetch(`http://127.0.0.1:${config.port}/api/health/live`, {
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Liveness endpoint returned HTTP ${response.status}`);
    await response.arrayBuffer();
    return {
      id: 'render',
      name: 'Render Backend',
      endpoint: '/api/health/live',
      status: 'healthy',
      latencyMs: Date.now() - startedAt,
      lastSyncAt: Date.now(),
      note: 'Service is responding',
      uptime: formatUptime(process.uptime()),
    };
  } catch (error) {
    return {
      id: 'render',
      name: 'Render Backend',
      endpoint: '/api/health/live',
      status: 'offline',
      latencyMs: Date.now() - startedAt,
      lastSyncAt: 0,
      note: error instanceof Error ? error.message : 'Liveness check failed',
      uptime: formatUptime(process.uptime()),
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function buildConnections() {
  const [mongo, render] = await Promise.all([getMongoMetrics(), getBackendHealth()]);
  return [...getPublicConnectionStates(), mongo, render];
}

async function buildOrdersSummary() {
  const now = new Date();
  const since = new Date(now.getTime() - DAY_MS);
  const [closed, open, botConfig, snapshot] = await Promise.all([
    Order.find({
      ...activeOrderModeFilter(),
      status: 'closed',
      closedAt: { $gte: since },
    })
      .select('outcome netPnlUsd')
      .lean(),
    Order.find({ ...activeOrderModeFilter(), status: 'open' })
      .select('side entryCents currentCents stakeUsd')
      .lean(),
    getBotConfig(),
    getLatestSnapshot(),
  ]);
  const todayWins = closed.filter((order) => order.outcome === 'profit');
  const todayLosses = closed.filter((order) => order.outcome === 'loss');
  const activePnls = open.map((order) => {
    const diff = order.side === 'UP'
      ? order.currentCents - order.entryCents
      : order.entryCents - order.currentCents;
    return (order.stakeUsd * diff) / order.entryCents;
  });
  const liveAvailableProfitUsd =
    todayWins.reduce((sum, order) => sum + order.netPnlUsd, 0) +
    activePnls.reduce((sum, pnl) => sum + Math.max(0, pnl), 0);
  const liveLossUsd =
    todayLosses.reduce((sum, order) => sum + Math.abs(order.netPnlUsd), 0) +
    activePnls.reduce((sum, pnl) => sum + Math.max(0, -pnl), 0);

  return {
    updatedAt: Date.now(),
    mode: botConfig.mode,
    tradingMode: botConfig.mode,
    todayWins: todayWins.length,
    todayLosses: todayLosses.length,
    liveAvailableProfitUsd: Number(liveAvailableProfitUsd.toFixed(2)),
    liveLossUsd: Number(liveLossUsd.toFixed(2)),
    netTodayUsd: Number((liveAvailableProfitUsd - liveLossUsd).toFixed(2)),
    snapshot10PmUsd: snapshot?.availableFundUsd ?? botConfig.paperCashUsd,
    snapshot10PmLabel: "Today's 10 PM Available Fund",
    snapshot10PmTakenAt: snapshot
      ? `Saved ${formatIstTime(snapshot.capturedAt)} IST`
      : 'No snapshot saved yet',
  };
}

function parseSettingsPatch(body, botConfig) {
  const allowed = new Set([
    'currency',
    'consensusRule',
    'volumeMultiplier',
    'trapWickPct',
    'entryMinCents',
    'entryMaxCents',
    'roundCutoffSec',
    'pollingIntervalSec',
  ]);
  const keys = Object.keys(body || {});
  if (!keys.length) throw Object.assign(new Error('Provide at least one setting to update.'), { status: 400 });
  const unknown = keys.find((key) => !allowed.has(key));
  if (unknown) throw Object.assign(new Error(`Unknown setting: ${unknown}`), { status: 400 });

  const next = {
    currency: botConfig.currency,
    minConsensusVotes: botConfig.minConsensusVotes,
    volumeMultiplier: botConfig.volumeMultiplier,
    maxWickPercent: botConfig.maxWickPercent,
    minEntryCents: botConfig.minEntryCents,
    maxEntryCents: botConfig.maxEntryCents,
    cutoffSeconds: botConfig.cutoffSeconds,
    pollingIntervalMs: botConfig.pollingIntervalMs,
  };
  const finite = (key, min, max) => {
    const value = Number(body[key]);
    if (!Number.isFinite(value) || value < min || value > max) {
      throw Object.assign(new Error(`${key} must be between ${min} and ${max}.`), { status: 400 });
    }
    return value;
  };

  for (const key of keys) {
    switch (key) {
      case 'currency':
        if (!['INR', 'USD'].includes(body.currency)) {
          throw Object.assign(new Error('currency must be INR or USD.'), { status: 400 });
        }
        next.currency = body.currency;
        break;
      case 'consensusRule':
        if (![5, 6].includes(Number(body.consensusRule))) {
          throw Object.assign(new Error('consensusRule must be 5 or 6.'), { status: 400 });
        }
        next.minConsensusVotes = Number(body.consensusRule);
        break;
      case 'volumeMultiplier':
        next.volumeMultiplier = finite(key, 1, 3);
        break;
      case 'trapWickPct':
        next.maxWickPercent = finite(key, 20, 75);
        break;
      case 'entryMinCents':
        next.minEntryCents = finite(key, 20, 85);
        break;
      case 'entryMaxCents':
        next.maxEntryCents = finite(key, 22, 85);
        break;
      case 'roundCutoffSec':
        next.cutoffSeconds = finite(key, 15, 120);
        break;
      case 'pollingIntervalSec': {
        const seconds = Number(body.pollingIntervalSec);
        if (![3, 5, 10].includes(seconds)) {
          throw Object.assign(new Error('pollingIntervalSec must be 3, 5, or 10.'), { status: 400 });
        }
        next.pollingIntervalMs = seconds * 1000;
        break;
      }
      default:
        break;
    }
  }
  if (next.minEntryCents >= next.maxEntryCents) {
    throw Object.assign(new Error('Entry minimum must be lower than entry maximum.'), { status: 400 });
  }
  return next;
}

export function createModeSwitchHandler({
  getBotConfigFn = getBotConfig,
  hasLiveCredentials = arePolymarketCredentialsConfigured,
  getAvailableBalance = getAvailableBalanceUsd,
  setActiveMode = (mode, balanceUsd) => {
    config.tradingMode = mode;
    executionRouter.setTradingMode(mode);
    executionRouter.setLastLiveBalanceUsd(balanceUsd);
  },
  minStakeUsd = config.minStakeUsd,
} = {}) {
  return async (req, res) => {
    const mode = req.body?.tradingMode ?? req.body?.mode;
    if (!['paper', 'live'].includes(mode)) {
      return res.status(400).json({ error: 'tradingMode must be paper or live.' });
    }

    let balanceUsd = null;
    if (mode === 'live') {
      if (!hasLiveCredentials()) {
        return res.status(400).json({
          error: 'Polymarket credentials are not configured on the backend',
          code: 'LIVE_CREDENTIALS_MISSING',
        });
      }
      try {
        balanceUsd = await getAvailableBalance();
      } catch (error) {
        console.error('[api] Unable to check live USD buying power:', error);
      }
      if (!Number.isFinite(balanceUsd) || balanceUsd < minStakeUsd) {
        return res.status(400).json({
          error: 'Insufficient USDC balance in real wallet',
          code: 'INSUFFICIENT_BALANCE',
          balanceUsd: Number.isFinite(balanceUsd) ? balanceUsd : null,
        });
      }
    }

    const botConfig = await getBotConfigFn();
    botConfig.mode = mode;
    await botConfig.save();
    setActiveMode(mode, balanceUsd);
    return res.json({ mode, tradingMode: mode, balanceUsd });
  };
}

export function createLivePreflightHandler({
  runPreflight = runLivePreflight,
} = {}) {
  return async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    let result;
    try {
      result = await runPreflight();
    } catch {
      return res.status(500).json({
        summary: { status: 'FAIL', passed: 0, total: 4 },
        checks: [
          'Auth & Balance',
          'Open Positions & Orders',
          'Scanner Slug Compatibility',
          'Dry-Run Order Sizing',
        ].map((name) => ({
          name,
          status: 'FAIL',
          error: 'Preflight could not complete.',
        })),
      });
    }
    return res.json({
      summary: result.summary,
      checks: result.checks.map(({ name, status, error }) => ({
        name,
        status,
        error,
      })),
    });
  };
}

apiRouter.get('/health/live', (req, res) => {
  res.json({ ok: 1 });
});

apiRouter.get('/trades/open', asyncRoute(async (_req, res) => {
  const orders = await Order.find({ ...activeOrderModeFilter(), status: 'open' })
    .sort({ openedAt: 1 })
    .lean();
  res.json(orders.map(orderPayload));
}));

apiRouter.get('/signals/live', asyncRoute(async (_req, res) => {
  res.json(await getLatestAnalysis());
}));

apiRouter.get('/orders/summary', asyncRoute(async (_req, res) => {
  res.json(await buildOrdersSummary());
}));

apiRouter.get('/orders/history', asyncRoute(async (req, res) => {
  const { side = 'profit', range = 'today' } = req.query;
  if (!['profit', 'loss'].includes(side)) {
    return res.status(400).json({ error: 'side must be profit or loss.' });
  }
  if (!Object.hasOwn(HISTORY_RANGES, range)) {
    return res.status(400).json({ error: 'range must be today, week, month, or year.' });
  }
  const cutoff = new Date(Date.now() - HISTORY_RANGES[range]);
  const trades = await Order.find({
    ...activeOrderModeFilter(),
    status: 'closed',
    outcome: side,
    closedAt: { $gte: cutoff },
  })
    .sort({ closedAt: -1 })
    .limit(config.maxOrders)
    .lean();
  const totalUsd = trades.reduce((sum, trade) => sum + Math.abs(trade.netPnlUsd), 0);
  return res.json({
    side,
    range,
    mode: config.tradingMode,
    tradingMode: config.tradingMode,
    totalUsd: Number(totalUsd.toFixed(2)),
    tradeCount: trades.length,
    trades: trades.map(closedOrderPayload),
  });
}));

apiRouter.get('/orders/history.csv', asyncRoute(async (_req, res) => {
  const trades = await Order.find({ ...activeOrderModeFilter(), status: 'closed' })
    .sort({ closedAt: -1 })
    .limit(config.maxOrders)
    .lean();
  const csvEscape = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const rows = [
    ['Date', 'Time (IST)', 'Trading Mode', 'Market', 'Side', 'Outcome', 'Entry (cents)', 'Payout (cents)', 'Stake (USD)', 'Net PnL (USD)', 'Basis'],
    ...trades.map((trade) => [
      formatIstDate(trade.closedAt),
      formatIstTime(trade.closedAt),
      trade.mode || 'paper',
      trade.market,
      trade.side,
      String(trade.outcome).toUpperCase(),
      trade.entryCents,
      trade.payoutCents,
      trade.stakeUsd.toFixed(2),
      trade.netPnlUsd.toFixed(2),
      trade.basis,
    ]),
  ];
  const csv = rows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
  res
    .type('text/csv')
    .attachment(`money-btc5m-history-${new Date().toISOString().slice(0, 10)}.csv`)
    .send(csv);
}));

apiRouter.get('/profile/state', asyncRoute(async (_req, res) => {
  const [botConfig, connections, snapshot] = await Promise.all([
    getBotConfig(),
    buildConnections(),
    getLatestSnapshot(),
  ]);
  const cooldownUntil = botConfig.mode === 'live'
    ? botConfig.liveCircuitBreakerUntil
    : botConfig.circuitBreakerUntil;
  const inCooldown = cooldownUntil && cooldownUntil > new Date();
  const skipLogsCount = await SkipLog.countDocuments();
  res.json({
    botRunning: botConfig.running,
    mode: botConfig.mode,
    tradingMode: botConfig.mode,
    liveBalanceUsd: botConfig.mode === 'live'
      ? executionRouter.getLastLiveBalanceUsd()
      : null,
    connections,
    brain: {
      lastAnalysisTickAt: getLastAnalysisTickAt() || Date.now(),
      signalsEvaluatedToday: botConfig.signalsEvaluatedToday,
      trapsBlockedToday: botConfig.trapsBlockedToday,
      circuitBreaker: inCooldown ? 'Cooldown' : 'Healthy',
      skipLogsCount,
    },
    settings: settingsPayload(botConfig),
    nextSnapshotIso: nextSnapshotDate(),
    lastSnapshotAt: snapshot
      ? `Saved ${formatIstTime(snapshot.capturedAt)} IST`
      : 'No snapshot saved yet',
    snapshotBalanceUsd: snapshot?.availableFundUsd ?? botConfig.paperCashUsd,
  });
}));

apiRouter.patch('/settings', asyncRoute(async (req, res) => {
  const botConfig = await getBotConfig();
  Object.assign(botConfig, parseSettingsPatch(req.body, botConfig));
  await botConfig.save();
  res.json(settingsPayload(botConfig));
}));

apiRouter.post('/bot/toggle', asyncRoute(async (req, res) => {
  if (typeof req.body?.running !== 'boolean') {
    return res.status(400).json({ error: 'running must be a boolean.' });
  }
  const botConfig = await getBotConfig();
  const cooldownUntil = config.tradingMode === 'live'
    ? botConfig.liveCircuitBreakerUntil
    : botConfig.circuitBreakerUntil;
  const inCooldown = cooldownUntil && cooldownUntil > new Date();
  if (req.body.running && inCooldown) {
    return res.status(409).json({ error: 'The circuit breaker is cooling down. Try again after the cooldown ends.' });
  }
  botConfig.running = req.body.running;
  if (req.body.running) {
    if (config.tradingMode === 'live') {
      botConfig.liveConsecutiveLosses = 0;
      botConfig.liveCircuitBreakerUntil = null;
    } else {
      botConfig.consecutiveLosses = 0;
      botConfig.circuitBreakerUntil = null;
    }
  }
  await botConfig.save();
  return res.json({
    botRunning: botConfig.running,
    mode: config.tradingMode,
    tradingMode: config.tradingMode,
  });
}));

apiRouter.post('/bot/mode', asyncRoute(async (req, res) => {
  return createModeSwitchHandler()(req, res);
}));

apiRouter.get('/bot/preflight', asyncRoute(async (req, res) => {
  return createLivePreflightHandler()(req, res);
}));

apiRouter.post('/snapshots/run', asyncRoute(async (_req, res) => {
  const snapshot = await takeDailySnapshot();
  return res.json({
    mode: config.tradingMode,
    tradingMode: config.tradingMode,
    snapshotBalanceUsd: snapshot.availableFundUsd,
    lastSnapshotAt: `Updated ${formatIstTime(snapshot.capturedAt)} IST`,
  });
}));

apiRouter.post('/health/test-all', asyncRoute(async (_req, res) => {
  const [results, render] = await Promise.all([
    testPublicConnections(),
    getBackendHealth(),
  ]);
  let mongo = null;
  try {
    mongo = await getMongoMetrics();
  } catch {
    mongo = {
      id: 'mongo',
      name: 'MongoDB Atlas',
      endpoint: mongoose.connection.host || 'MongoDB Atlas',
      status: 'offline',
      latencyMs: 0,
      lastSyncAt: 0,
      note: 'Database ping failed',
    };
  }
  const connections = [
    ...getPublicConnectionStates().map((connection) => {
      const result = results.find((item) => item.id === connection.id);
      return result?.ok ? connection : { ...connection, status: 'offline' };
    }),
    mongo,
    render,
  ];
  return res.json(connections);
}));

apiRouter.delete('/logs/skips', asyncRoute(async (_req, res) => {
  res.json(await clearSkipLogs());
}));

apiRouter.get('/health/ready', (_req, res) => {
  res.json({ ready: mongoose.connection.readyState === 1 });
});

apiRouter.get('/health/metrics', asyncRoute(async (_req, res) => {
  const connections = await buildConnections();
  res.json({ connections });
}));
