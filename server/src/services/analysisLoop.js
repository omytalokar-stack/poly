import { BotConfig, getBotConfig } from '../models/BotConfig.js';
import { Order } from '../models/Order.js';
import { config } from '../config.js';
import { createUnavailableSignals, evaluateSignals } from './analyzer.js';
import {
  fetchActiveMarkets,
  fetchMarketOdds,
  fetchMarketSnapshots,
  probeClobHealth,
} from './marketData.js';
import {
  getLatestSkip,
  getRiskGuardState,
  recordSkip,
  resetDailyCounters,
  settleDueTrades,
  updateOpenTradePricesBatch,
} from './paperEngine.js';
import { executionRouter } from './executionRouter.js';

let latestPayload = null;
let interval = null;
let tickRunning = false;
let lastTickAt = 0;
const recordedMarketSkips = new Map();

async function getModeAwareRiskGuardState() {
  const riskGuard = await getRiskGuardState();
  if (config.tradingMode !== 'live') return riskGuard;

  const availableBalanceUsd = executionRouter.getLastLiveBalanceUsd();
  const balanceUnavailable = !Number.isFinite(availableBalanceUsd);
  const insufficientBalance =
    !balanceUnavailable && availableBalanceUsd < config.minStakeUsd;
  return {
    ...riskGuard,
    availableBalanceUsd: balanceUnavailable ? null : availableBalanceUsd,
    blocked: balanceUnavailable || insufficientBalance,
    blockReason: balanceUnavailable
      ? 'LIVE_BALANCE_UNAVAILABLE'
      : insufficientBalance
        ? 'INSUFFICIENT_BALANCE'
        : null,
  };
}

function skipSummary(record) {
  if (!record) return null;
  return {
    code: record.code,
    message: record.message,
    at: new Date(record.createdAt).getTime(),
  };
}

function marketKey(market) {
  return `${market.symbol}:${market.timeframe}`;
}

function marketScan(market, result, status, errorMessage = '') {
  const payload = result?.payload;
  return {
    id: market.slug,
    coin: market.coin,
    symbol: market.symbol,
    timeframe: market.timeframe,
    marketLabel: market.question,
    status,
    consensusSide: payload?.consensusSide || 'UP',
    consensusCount: payload?.consensusCount || 0,
    consensusTotal: payload?.consensusTotal || 6,
    consensusRule: payload?.consensusRule || 5,
    upCents: payload?.odds.upCents || 0,
    downCents: payload?.odds.downCents || 0,
    lastSkipCode: result?.skip?.code || (errorMessage ? 'MARKET_DATA_UNAVAILABLE' : null),
    statusMessage: result?.skip?.message || errorMessage,
    endsAt: market.endsAt,
  };
}

async function recordMarketSkipOnce(market, code, message) {
  const key = `${market?.slug || 'global'}:${code}`;
  if (recordedMarketSkips.has(key)) return;
  recordedMarketSkips.set(key, Date.now());
  if (recordedMarketSkips.size > 5000) {
    const oldestKey = recordedMarketSkips.keys().next().value;
    recordedMarketSkips.delete(oldestKey);
  }
  await recordSkip(code, message, market?.slug || '');
}

function symbolForCoin(coin) {
  return `${String(coin || 'BTC').toUpperCase()}USDT`;
}

export async function getLatestAnalysis() {
  const [botConfig, latestSkip, riskGuard] = await Promise.all([
    getBotConfig(),
    getLatestSkip(),
    getModeAwareRiskGuardState(),
  ]);
  if (!latestPayload) {
    latestPayload = createUnavailableSignals(
      Date.now(),
      botConfig.minConsensusVotes,
      skipSummary(latestSkip),
    );
  }
  return {
    ...latestPayload,
    mode: config.tradingMode,
    tradingMode: config.tradingMode,
    lastSkip: skipSummary(latestSkip),
    riskGuard,
  };
}

export async function runAnalysisTick() {
  if (tickRunning) return;
  tickRunning = true;
  lastTickAt = Date.now();
  void probeClobHealth().catch((error) => {
    console.error('[analysis] CLOB health probe failed:', error);
  });
  try {
    const botConfig = await resetDailyCounters();
    await executionRouter.reconcile();
    let markets;
    try {
      markets = await fetchActiveMarkets();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Market discovery failed';
      await recordMarketSkipOnce(null, 'MARKET_NOT_FOUND', message);
      latestPayload = {
        ...createUnavailableSignals(Date.now(), botConfig.minConsensusVotes),
        scans: [],
        riskGuard: await getModeAwareRiskGuardState(),
        mode: config.tradingMode,
        tradingMode: config.tradingMode,
      };
      return;
    }

    if (!markets.length) {
      await recordMarketSkipOnce(
        null,
        'MARKET_NOT_FOUND',
        'No active supported crypto Up or Down markets are available',
      );
      latestPayload = {
        ...createUnavailableSignals(Date.now(), botConfig.minConsensusVotes),
        scans: [],
        riskGuard: await getModeAwareRiskGuardState(),
        mode: config.tradingMode,
        tradingMode: config.tradingMode,
      };
      return;
    }

    const openOrders = await Order.find({
      status: 'open',
      ...(config.tradingMode === 'live' ? { mode: 'live' } : { mode: { $ne: 'live' } }),
    })
      .select('coin timeframe')
      .lean();
    const marketDataRequests = [
      ...markets,
      ...openOrders.map((order) => ({
        coin: order.coin || 'BTC',
        symbol: symbolForCoin(order.coin),
        timeframe: order.timeframe || '5m',
      })),
    ];
    const { snapshots } = await fetchMarketSnapshots(marketDataRequests);
    const finalPrices = {};
    for (const order of openOrders) {
      const coin = String(order.coin || 'BTC').toUpperCase();
      const snapshot = snapshots.get(`${symbolForCoin(coin)}:${order.timeframe || '5m'}`);
      const price = snapshot?.candles1m.at(-1)?.close;
      if (Number.isFinite(price)) finalPrices[coin] = price;
    }
    await settleDueTrades(finalPrices);

    const evaluations = await Promise.all(
      markets.map(async (market) => {
        const snapshot = snapshots.get(marketKey(market));
        if (!snapshot) {
          return {
            market,
            result: null,
            errorMessage: 'No matching Binance/Bybit spot snapshot is available',
          };
        }
        try {
          const odds = await fetchMarketOdds(market);
          const result = evaluateSignals(
            {
              market,
              odds,
              candles1m: snapshot.candles1m,
              candlesByTimeframe: snapshot.candlesByTimeframe,
              bids: snapshot.bids,
              asks: snapshot.asks,
            },
            botConfig,
          );
          return { market, result };
        } catch (error) {
          return {
            market,
            result: null,
            errorMessage: error instanceof Error ? error.message : 'Signal evaluation failed',
          };
        }
      }),
    );

    const priceUpdates = evaluations
      .filter((entry) => entry.result)
      .map(({ market, result }) => ({
        marketSlug: market.slug,
        upCents: result.payload.odds.upCents,
        downCents: result.payload.odds.downCents,
      }));
    await updateOpenTradePricesBatch(priceUpdates);

    const successfulEvaluations = evaluations.filter((entry) => entry.result);
    if (successfulEvaluations.length) {
      await BotConfig.updateOne(
        { _id: 'singleton' },
        {
          $inc: {
            signalsEvaluatedToday: successfulEvaluations.length,
            trapsBlockedToday: successfulEvaluations.filter(
              ({ result }) => result.skip?.code === 'TRAP_DETECTED',
            ).length,
          },
        },
      );
    }

    for (const entry of evaluations) {
      if (entry.errorMessage) {
        await recordMarketSkipOnce(
          entry.market,
          'MARKET_DATA_UNAVAILABLE',
          entry.errorMessage,
        );
      } else if (entry.result?.skip) {
        await recordMarketSkipOnce(
          entry.market,
          entry.result.skip.code,
          entry.result.skip.message,
        );
      }
    }

    if (botConfig.running) {
      for (const { market, result } of successfulEvaluations) {
        if (result.skip || !result.context) continue;
        const existing = await Order.exists({ marketSlug: market.slug });
        if (existing) continue;
        const opened = await executionRouter.execute(result.context);
        if (!opened.opened && opened.reason) {
          await recordMarketSkipOnce(market, opened.reason, opened.message);
          result.skip = { code: opened.reason, message: opened.message };
        }
      }
    }

    const primary =
      successfulEvaluations.find(
        ({ market }) => market.coin === 'BTC' && market.timeframe === '5m',
      ) || successfulEvaluations[0];
    const scans = successfulEvaluations.map(({ market, result }) =>
      marketScan(market, result, result.skip ? 'blocked' : 'ready'),
    );
    latestPayload = {
      ...(primary?.result?.payload ||
        createUnavailableSignals(Date.now(), botConfig.minConsensusVotes)),
      updatedAt: Date.now(),
      scans,
      riskGuard: await getModeAwareRiskGuardState(),
      mode: config.tradingMode,
      tradingMode: config.tradingMode,
    };
  } catch (error) {
    console.error('[analysis] Tick failed:', error);
    try {
      await recordSkip(
        'ANALYSIS_ERROR',
        error instanceof Error ? error.message : 'Unexpected analysis error',
      );
    } catch (storageError) {
      console.error('[analysis] Could not persist the skip record:', storageError);
    }
  } finally {
    tickRunning = false;
  }
}

export function getLastAnalysisTickAt() {
  return lastTickAt;
}

export function startAnalysisLoop() {
  if (interval) return;
  void runAnalysisTick();
  interval = setInterval(() => {
    void runAnalysisTick();
  }, config.analysisIntervalMs);
  interval.unref?.();
}

export function stopAnalysisLoop() {
  if (interval) clearInterval(interval);
  interval = null;
}
