import { BotConfig, getBotConfig } from '../models/BotConfig.js';
import { Order } from '../models/Order.js';
import { config } from '../config.js';
import {
  calculateStakeUsd,
  evaluateRiskGuards,
  getIstDateKey,
  getStreakCooldownUntil,
} from './paperEngine.js';
import { openPaperTrade } from './paperEngine.js';

function roundMoney(value) {
  return Number(value.toFixed(2));
}

function liveOrderModeFilter() {
  return { mode: 'live' };
}

async function getLiveRiskContext(
  balanceUsd,
  context,
  externalPositions,
  externalOrders = [],
  now = new Date(),
) {
  const botConfig = await getBotConfig();
  const today = getIstDateKey(now);
  const [dailyResult, openOrders, recentCoinLoss] = await Promise.all([
    Order.aggregate([
      {
        $match: {
          ...liveOrderModeFilter(),
          status: 'closed',
          closedAt: { $gte: new Date(`${today}T00:00:00+05:30`) },
        },
      },
      { $group: { _id: null, netPnlUsd: { $sum: '$netPnlUsd' } } },
    ]),
    Order.find({ ...liveOrderModeFilter(), status: 'open' })
      .select('marketSlug')
      .lean(),
    Order.findOne({
      ...liveOrderModeFilter(),
      coin: String(context.market.coin || 'BTC').toUpperCase(),
      status: 'closed',
      outcome: 'loss',
      closedAt: { $gte: new Date(now.getTime() - config.coinCooldownMs) },
    })
      .select('_id')
      .lean(),
  ]);
  const dailyNetRealizedUsd = roundMoney(dailyResult[0]?.netPnlUsd || 0);
  const openPositionMarkets = new Set(
    [
      ...openOrders.map((order) => order.marketSlug),
      ...externalPositions.map((position) => position.marketSlug),
      ...externalOrders.map((order) => order.marketSlug),
    ].filter(Boolean).map(String),
  );

  let dailyStartBalanceUsd = botConfig.liveDailyStartBalanceUsd;
  let dailyPeakRealizedUsd = Number(botConfig.liveDailyPeakRealizedUsd) || 0;
  let dailyProfitLocked = botConfig.liveDailyProfitLocked;
  if (botConfig.liveRiskDateKey !== today || !Number.isFinite(dailyStartBalanceUsd)) {
    dailyStartBalanceUsd = roundMoney(balanceUsd);
    dailyPeakRealizedUsd = Math.max(0, dailyNetRealizedUsd);
    dailyProfitLocked = false;
  }
  dailyPeakRealizedUsd = Math.max(dailyPeakRealizedUsd, dailyNetRealizedUsd);
  dailyProfitLocked =
    dailyProfitLocked ||
    (dailyPeakRealizedUsd >= dailyStartBalanceUsd * config.dailyProfitLockPct &&
      dailyPeakRealizedUsd > 0 &&
      dailyNetRealizedUsd <= dailyPeakRealizedUsd / 2);

  await BotConfig.updateOne(
    { _id: 'singleton' },
    {
      $set: {
        liveRiskDateKey: today,
        liveDailyStartBalanceUsd: dailyStartBalanceUsd,
        liveDailyPeakRealizedUsd: dailyPeakRealizedUsd,
        liveDailyProfitLocked: dailyProfitLocked,
      },
    },
  );

  const dailyMaxLossUsd = roundMoney(dailyStartBalanceUsd * config.dailyLossLimitPct);
  const riskBlock = !botConfig.running
    ? { code: 'BOT_NOT_RUNNING', message: 'Trading is currently paused' }
    : evaluateRiskGuards({
        dailyNetRealizedUsd,
        dailyMaxLossUsd,
        dailyStartBalanceUsd,
        dailyPeakRealizedUsd,
        dailyProfitLocked,
        streakCooldownUntil: botConfig.liveCircuitBreakerUntil,
        entryOdds: Number(context.activeCents) / 100,
        openPositions: openPositionMarkets.size,
        maxOpenPositions: config.maxOpenPositions,
        coinCooldownActive: Boolean(recentCoinLoss),
        now,
      });

  return {
    riskBlock,
    dailyNetRealizedUsd,
    dailyStartBalanceUsd,
    dailyMaxLossUsd,
    openPositions: openPositionMarkets.size,
  };
}

function liveOrderData(context, stakeUsd, marketSlug, orderId, placed) {
  const price = Number(context.activeCents) / 100;
  const market = context.market;
  const actualStakeUsd = placed.stakeUsd > 0 ? placed.stakeUsd : stakeUsd;
  const actualSharesQty = placed.sharesQty > 0
    ? placed.sharesQty
    : actualStakeUsd / price;
  const entryCents = placed.entryCents || context.activeCents;
  return {
    market: market.question,
    marketSlug: market.slug,
    coin: String(market.coin || 'BTC').toUpperCase(),
    timeframe: market.timeframe || '5m',
    roundStartAt: new Date(market.startsAt),
    endsAt: new Date(market.endsAt),
    priceToBeat: context.priceToBeat,
    side: context.side,
    mode: 'live',
    tokenId: '',
    clobOrderId: orderId,
    entryCents,
    currentCents: entryCents,
    stakeUsd: actualStakeUsd,
    sharesQty: actualSharesQty,
    payoutCents: 0,
    netPnlUsd: 0,
    status: 'open',
    outcome: null,
    basis: `${market.timeframe || '5m'}: ${context.consensusCount}/6 ${context.side} · 1m Vol: ${context.volumeRatio.toFixed(2)}x · Wick: ${Math.round(context.wickPct)}%`,
    openedAt: new Date(),
  };
}

export function createExecutionRouter({
  tradingMode = config.tradingMode,
  paperExecutor = openPaperTrade,
  liveExecutor,
  readLiveRiskContext = getLiveRiskContext,
  persistLiveOrder = (orderData) => Order.create(orderData),
} = {}) {
  if (!['paper', 'live'].includes(tradingMode)) {
    throw new Error('Execution router mode must be either "paper" or "live".');
  }
  let activeTradingMode = tradingMode;
  let lastLiveBalanceUsd = null;

  async function getLiveExecutor() {
    if (liveExecutor) return liveExecutor;
    liveExecutor = await import('./polymarketExecutor.js');
    return liveExecutor;
  }

  async function refreshLiveBalance() {
    try {
      const executor = await getLiveExecutor();
      const balanceUsd = await executor.getAvailableBalanceUsd();
      if (!Number.isFinite(balanceUsd) || balanceUsd < 0) {
        throw new Error('Live executor returned invalid USD buying power.');
      }
      lastLiveBalanceUsd = balanceUsd;
      return balanceUsd;
    } catch (error) {
      lastLiveBalanceUsd = null;
      throw error;
    }
  }

  async function reconcileLiveOrders(executor) {
    const now = new Date();
    const dueOrders = await Order.find({
      mode: 'live',
      status: 'open',
      endsAt: { $lte: now },
    }).select('_id marketSlug side sharesQty stakeUsd');
    if (!dueOrders.length) return;

    const settledByMarket = new Map(
      (await executor.getResolvedPositions(
        dueOrders.map((order) => order.marketSlug),
      )).map((position) => [String(position.marketSlug || ''), position]),
    );
    for (const order of dueOrders) {
      const position = settledByMarket.get(order.marketSlug);
      const settlementPrice = Number(position?.settlementPrice);
      if (
        !position ||
        (settlementPrice !== 0 && settlementPrice !== 1)
      ) {
        continue;
      }

      const closedAt = new Date();
      const won =
        (order.side === 'UP' && settlementPrice === 1) ||
        (order.side === 'DOWN' && settlementPrice === 0);
      const netPnlUsd = won
        ? Number(order.sharesQty) - Number(order.stakeUsd)
        : -Number(order.stakeUsd);
      const updated = await Order.updateOne(
        { _id: order._id, mode: 'live', status: 'open' },
        {
          $set: {
            status: 'closed',
            outcome: won ? 'profit' : 'loss',
            payoutCents: won ? 100 : 0,
            currentCents: won ? 100 : 0,
            netPnlUsd: roundMoney(netPnlUsd),
            closedAt,
          },
        },
      );
      if (updated.modifiedCount !== 1) continue;

      const liveBotConfig = won
        ? await BotConfig.findOneAndUpdate(
            { _id: 'singleton' },
            { $set: { liveConsecutiveLosses: 0 } },
            { new: true },
          )
        : await BotConfig.findOneAndUpdate(
            { _id: 'singleton' },
            { $inc: { liveConsecutiveLosses: 1 } },
            { new: true },
          );
      if (!liveBotConfig) throw new Error('Unable to update live loss-streak state.');
      const cooldownUntil = getStreakCooldownUntil(
        liveBotConfig.liveConsecutiveLosses,
        liveBotConfig.liveCircuitBreakerUntil,
        closedAt,
      );
      if (
        cooldownUntil &&
        (!liveBotConfig.liveCircuitBreakerUntil ||
          liveBotConfig.liveCircuitBreakerUntil <= closedAt)
      ) {
        await BotConfig.updateOne(
          {
            _id: 'singleton',
            liveConsecutiveLosses: { $gte: 2 },
            $or: [
              { liveCircuitBreakerUntil: null },
              { liveCircuitBreakerUntil: { $lte: closedAt } },
            ],
          },
          { $set: { liveCircuitBreakerUntil: cooldownUntil } },
        );
      }
    }
  }

  return {
    get tradingMode() {
      return activeTradingMode;
    },
    setTradingMode(mode) {
      if (!['paper', 'live'].includes(mode)) {
        throw new Error('Execution router mode must be either "paper" or "live".');
      }
      activeTradingMode = mode;
    },
    setLastLiveBalanceUsd(balanceUsd) {
      lastLiveBalanceUsd = balanceUsd;
    },
    getLastLiveBalanceUsd() {
      return lastLiveBalanceUsd;
    },
    refreshLiveBalance,
    async reconcile() {
      if (activeTradingMode !== 'live') return;
      const executor = await getLiveExecutor();
      await reconcileLiveOrders(executor);
    },
    async execute(context) {
      if (activeTradingMode === 'paper') return paperExecutor(context);

      const executor = await getLiveExecutor();
      const balanceUsd = await refreshLiveBalance();
      if (balanceUsd < config.minStakeUsd) {
        return {
          opened: false,
          reason: 'INSUFFICIENT_BALANCE',
          balanceUsd,
          message: `Available live USD buying power is $${balanceUsd.toFixed(2)}, below the $${config.minStakeUsd.toFixed(2)} minimum`,
        };
      }
      const externalPositions = await executor.getOpenPositions();
      const externalOrders = executor.getOpenOrders
        ? await executor.getOpenOrders()
        : [];

      const risk = await readLiveRiskContext(
        balanceUsd,
        context,
        externalPositions,
        externalOrders,
      );
      if (risk.riskBlock) {
        return {
          opened: false,
          reason: risk.riskBlock.code,
          message: risk.riskBlock.message,
        };
      }
      const stakeUsd = calculateStakeUsd(balanceUsd);
      if (stakeUsd === null) {
        return {
          opened: false,
          reason: 'INSUFFICIENT_BALANCE',
          balanceUsd,
          message: `Available live USD buying power is below the $${config.minStakeUsd.toFixed(2)} minimum`,
        };
      }

      const marketSlug = context.market.slug;
      if (!marketSlug) {
        return {
          opened: false,
          reason: 'MISSING_MARKET_SLUG',
          message: 'The selected market has no Polymarket US market slug',
        };
      }
      const price = Number(context.activeCents) / 100;
      if (!Number.isFinite(price) || price > config.maxEntryOdds) {
        return {
          opened: false,
          reason: 'ODDS_TOO_HIGH_FOR_RR',
          message: `Entry odds exceed the ${(config.maxEntryOdds * 100).toFixed(0)}¢ risk-to-reward limit`,
        };
      }
      if (
        externalPositions.some(
          (position) => position.marketSlug === String(marketSlug),
        ) ||
        externalOrders.some((order) => order.marketSlug === String(marketSlug))
      ) {
        return {
          opened: false,
          reason: 'POSITION_ALREADY_OPEN',
          message: 'A position already exists for this Polymarket outcome',
        };
      }

      const placed = await executor.placeOrder({
        marketSlug,
        side: context.side,
        stakeUsd,
        price,
      });
      if (placed?.filled !== true) {
        return {
          opened: false,
          reason: 'ORDER_NOT_FILLED',
          message: 'The marketable order did not match; no live position was opened',
        };
      }
      if (!placed.orderId) {
        throw new Error('Polymarket US returned a filled order without an order ID.');
      }
      try {
        await persistLiveOrder(
          liveOrderData(context, stakeUsd, marketSlug, placed.orderId, placed),
        );
      } catch (error) {
        try {
          await executor.cancelOrder(placed.orderId, marketSlug);
        } catch (cancelError) {
          throw new AggregateError(
            [error, cancelError],
            'The Polymarket US order was accepted, persistence failed, and cancellation could not be confirmed.',
          );
        }
        if (error?.code === 11000) {
          return {
            opened: false,
            reason: 'ROUND_ALREADY_TRADED',
            message: 'An order already exists for this market',
          };
        }
        throw error;
      }
      return { opened: true, stakeUsd, orderId: placed.orderId };
    },
  };
}

export const executionRouter = createExecutionRouter();
