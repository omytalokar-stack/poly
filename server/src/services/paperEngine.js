import { config } from '../config.js';
import { BotConfig, getBotConfig } from '../models/BotConfig.js';
import { DailySnapshot } from '../models/DailySnapshot.js';
import { Order } from '../models/Order.js';
import { SkipLog } from '../models/SkipLog.js';

let skipInsertCount = 0;
let orderPruneCount = 0;

export function getIstDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function getIstDayStart(date = new Date()) {
  return new Date(`${getIstDateKey(date)}T00:00:00+05:30`);
}

function roundMoney(value) {
  return Number(value.toFixed(2));
}

export function calculateStakeUsd(availableBalanceUsd) {
  if (!Number.isFinite(availableBalanceUsd) || availableBalanceUsd < config.minStakeUsd) {
    return null;
  }
  return roundMoney(
    Math.min(
      config.maxStakeUsd,
      Math.max(config.minStakeUsd, availableBalanceUsd * config.riskPctPerTrade),
    ),
  );
}

export function getStreakCooldownUntil(consecutiveLosses, currentCooldownUntil, now = new Date()) {
  if (consecutiveLosses < 2) return null;
  const existingUntil = currentCooldownUntil ? new Date(currentCooldownUntil) : null;
  return existingUntil && existingUntil > now
    ? existingUntil
    : new Date(now.getTime() + config.streakCooldownMs);
}

export function evaluateRiskGuards({
  dailyNetRealizedUsd,
  dailyMaxLossUsd,
  dailyStartBalanceUsd = 0,
  dailyPeakRealizedUsd = 0,
  dailyProfitLocked = false,
  dailyProfitLockPct = config.dailyProfitLockPct,
  streakCooldownUntil = null,
  now = new Date(),
  entryOdds,
  maxEntryOdds = config.maxEntryOdds,
  openPositions,
  maxOpenPositions,
  coinCooldownActive,
}) {
  const profitTargetUsd = dailyStartBalanceUsd * dailyProfitLockPct;
  if (
    dailyProfitLocked ||
    (dailyPeakRealizedUsd >= profitTargetUsd &&
      dailyPeakRealizedUsd > 0 &&
      dailyNetRealizedUsd <= dailyPeakRealizedUsd / 2)
  ) {
    return {
      code: 'DAILY_PROFIT_LOCKED',
      message: 'Daily profit lock reached; new entries are paused for the rest of the IST day',
    };
  }
  if (dailyNetRealizedUsd <= -dailyMaxLossUsd) {
    return {
      code: 'DAILY_LOSS_LIMIT_REACHED',
      message: `Net realized loss reached the $${dailyMaxLossUsd.toFixed(2)} daily limit`,
    };
  }
  if (streakCooldownUntil && new Date(streakCooldownUntil) > now) {
    return {
      code: 'STREAK_COOLDOWN',
      message: `New entries are paused until ${new Date(streakCooldownUntil).toISOString()}`,
    };
  }
  if (Number.isFinite(entryOdds) && entryOdds > maxEntryOdds) {
    return {
      code: 'ODDS_TOO_HIGH_FOR_RR',
      message: `Entry odds ${(entryOdds * 100).toFixed(0)}¢ exceed the ${(maxEntryOdds * 100).toFixed(0)}¢ risk-to-reward limit`,
    };
  }
  if (openPositions >= maxOpenPositions) {
    return {
      code: 'MAX_OPEN_POSITIONS',
      message: `Maximum of ${maxOpenPositions} concurrent positions reached`,
    };
  }
  if (coinCooldownActive) {
    return {
      code: 'COIN_COOLDOWN',
      message: 'This coin is cooling down after a recent loss',
    };
  }
  return null;
}

async function getDailyNetRealizedUsd(now = new Date()) {
  const [result] = await Order.aggregate([
    { $match: { status: 'closed', mode: { $ne: 'live' }, closedAt: { $gte: getIstDayStart(now) } } },
    { $group: { _id: null, netPnlUsd: { $sum: '$netPnlUsd' } } },
  ]);
  return roundMoney(result?.netPnlUsd || 0);
}

async function getDailyRiskState(now = new Date()) {
  const today = getIstDateKey(now);
  let botConfig = await getBotConfig();
  if (botConfig.riskDateKey !== today) {
    const dailyNetRealizedUsd = await getDailyNetRealizedUsd(now);
    await BotConfig.updateOne(
      { _id: 'singleton', riskDateKey: { $ne: today } },
      {
        $set: {
          riskDateKey: today,
          dailyNetRealizedUsd,
          dailyStartBalanceUsd: roundMoney(botConfig.paperCashUsd),
          dailyPeakRealizedUsd: Math.max(0, dailyNetRealizedUsd),
          dailyProfitLocked: false,
        },
      },
    );
    botConfig = await getBotConfig();
  }

  const dailyNetRealizedUsd = await getDailyNetRealizedUsd(now);
  const dailyStartBalanceUsd = Number.isFinite(botConfig.dailyStartBalanceUsd)
    ? botConfig.dailyStartBalanceUsd
    : botConfig.paperCashUsd;
  const dailyPeakRealizedUsd = Math.max(
    Number(botConfig.dailyPeakRealizedUsd) || 0,
    dailyNetRealizedUsd,
  );
  const dailyProfitLocked =
    botConfig.dailyProfitLocked ||
    (dailyPeakRealizedUsd >= dailyStartBalanceUsd * config.dailyProfitLockPct &&
      dailyPeakRealizedUsd > 0 &&
      dailyNetRealizedUsd <= dailyPeakRealizedUsd / 2);
  const update = { $max: { dailyPeakRealizedUsd } };
  if (dailyProfitLocked) update.$set = { dailyProfitLocked: true };
  botConfig = await BotConfig.findOneAndUpdate(
    { _id: 'singleton', riskDateKey: today },
    update,
    { new: true },
  );
  if (!botConfig) throw new Error('Unable to update the daily paper risk state.');

  return {
    botConfig,
    dailyNetRealizedUsd,
    dailyStartBalanceUsd,
    dailyPeakRealizedUsd: botConfig.dailyPeakRealizedUsd,
    dailyProfitLocked: botConfig.dailyProfitLocked,
  };
}

export async function getRiskGuardState(now = new Date()) {
  const [dailyRisk, openPositions] = await Promise.all([
    getDailyRiskState(now),
    Order.countDocuments({ status: 'open', mode: { $ne: 'live' } }),
  ]);
  const dailyMaxLossUsd = roundMoney(
    dailyRisk.dailyStartBalanceUsd * config.dailyLossLimitPct,
  );
  const block = evaluateRiskGuards({
    ...dailyRisk,
    dailyMaxLossUsd,
    openPositions,
    maxOpenPositions: config.maxOpenPositions,
    coinCooldownActive: false,
    streakCooldownUntil: dailyRisk.botConfig.circuitBreakerUntil,
    now,
  });
  const nextStake = calculateStakeUsd(dailyRisk.botConfig.paperCashUsd);
  return {
    dailyNetRealizedUsd: dailyRisk.dailyNetRealizedUsd,
    dailyStartBalanceUsd: dailyRisk.dailyStartBalanceUsd,
    dailyPeakRealizedUsd: dailyRisk.dailyPeakRealizedUsd,
    dailyProfitLocked: dailyRisk.dailyProfitLocked,
    dailyMaxLossUsd,
    openPositions,
    maxOpenPositions: config.maxOpenPositions,
    paperStakeUsd: nextStake || 0,
    riskPctPerTrade: config.riskPctPerTrade,
    maxEntryOdds: config.maxEntryOdds,
    streakCooldownUntil: dailyRisk.botConfig.circuitBreakerUntil,
    blocked: Boolean(block),
    blockReason: block?.code || null,
  };
}

export async function reconcileOpenPositionCount() {
  const openPositionCount = await Order.countDocuments({
    status: 'open',
    mode: { $ne: 'live' },
  });
  await BotConfig.updateOne(
    { _id: 'singleton' },
    { $set: { openPositionCount } },
  );
  return openPositionCount;
}

export function formatIstTime(date) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function formatIstDate(date) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export async function resetDailyCounters() {
  const today = getIstDateKey();
  await getBotConfig();
  await BotConfig.updateOne(
    { _id: 'singleton', countersDateKey: { $ne: today } },
    {
      $set: {
        countersDateKey: today,
        signalsEvaluatedToday: 0,
        trapsBlockedToday: 0,
      },
    },
  );
  await getDailyRiskState();
  return getBotConfig();
}

async function pruneSkipLogs() {
  const count = await SkipLog.countDocuments();
  const excess = count - config.maxSkipLogs;
  if (excess <= 0) return;
  const oldest = await SkipLog.find().sort({ createdAt: 1 }).limit(excess).select('_id').lean();
  if (oldest.length) {
    await SkipLog.deleteMany({ _id: { $in: oldest.map((record) => record._id) } });
  }
}

export async function recordSkip(code, message, marketSlug = '') {
  await SkipLog.create({
    code: String(code).slice(0, 48),
    message: String(message).slice(0, 180),
    marketSlug: String(marketSlug).slice(0, 180),
  });
  skipInsertCount += 1;
  if (skipInsertCount % 100 === 0) await pruneSkipLogs();
}

export async function getLatestSkip() {
  return SkipLog.findOne().sort({ createdAt: -1 }).lean();
}

export async function clearSkipLogs() {
  const result = await SkipLog.deleteMany({});
  return { removed: result.deletedCount || 0 };
}

async function pruneOrders() {
  const count = await Order.countDocuments();
  const excess = count - config.maxOrders;
  if (excess <= 0) return;
  const oldestClosed = await Order.find({ status: 'closed' })
    .sort({ closedAt: 1 })
    .limit(excess)
    .select('_id')
    .lean();
  if (oldestClosed.length) {
    await Order.deleteMany({ _id: { $in: oldestClosed.map((order) => order._id) } });
  }
}

export async function updateOpenTradePrices(marketSlug, upCents, downCents) {
  if (!marketSlug) return;
  await Promise.all([
    Order.updateMany(
      { status: 'open', marketSlug, side: 'UP' },
      { $set: { currentCents: upCents } },
    ),
    Order.updateMany(
      { status: 'open', marketSlug, side: 'DOWN' },
      { $set: { currentCents: downCents } },
    ),
  ]);
}

export async function updateOpenTradePricesBatch(prices) {
  const operations = prices.flatMap(({ marketSlug, upCents, downCents }) => [
    {
      updateMany: {
        filter: { status: 'open', marketSlug, side: 'UP' },
        update: { $set: { currentCents: upCents } },
      },
    },
    {
      updateMany: {
        filter: { status: 'open', marketSlug, side: 'DOWN' },
        update: { $set: { currentCents: downCents } },
      },
    },
  ]);
  if (operations.length) await Order.bulkWrite(operations, { ordered: false });
}

export async function openPaperTrade(context) {
  const now = new Date();
  const coin = String(context.market.coin || 'BTC').toUpperCase();
  const entryOdds = Number(context.activeCents) / 100;
  const recentLossCoinFilter = coin === 'BTC'
    ? {
        $or: [
          { coin },
          { coin: { $exists: false }, marketSlug: /^btc-updown-5m-/i },
        ],
      }
    : { coin };
  const [dailyRisk, openPositions, recentCoinLoss] = await Promise.all([
    getDailyRiskState(now),
    Order.countDocuments({ status: 'open', mode: { $ne: 'live' } }),
    Order.findOne({
      ...recentLossCoinFilter,
      status: 'closed',
      outcome: 'loss',
      closedAt: { $gte: new Date(now.getTime() - config.coinCooldownMs) },
    })
      .select('_id')
      .lean(),
  ]);
  const dailyMaxLossUsd = roundMoney(
    dailyRisk.dailyStartBalanceUsd * config.dailyLossLimitPct,
  );
  const riskBlock = evaluateRiskGuards({
    ...dailyRisk,
    dailyMaxLossUsd,
    openPositions,
    maxOpenPositions: config.maxOpenPositions,
    coinCooldownActive: Boolean(recentCoinLoss),
    streakCooldownUntil: dailyRisk.botConfig.circuitBreakerUntil,
    entryOdds,
    now,
  });
  if (riskBlock) {
    return { opened: false, reason: riskBlock.code, message: riskBlock.message };
  }

  let botConfig = dailyRisk.botConfig;
  let stakeUsd;
  let reservedConfig;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const availableBalanceUsd = botConfig.paperCashUsd;
    stakeUsd = calculateStakeUsd(availableBalanceUsd);
    if (stakeUsd === null) {
      return {
        opened: false,
        reason: 'INSUFFICIENT_BALANCE',
        message: `Available paper balance is below the $${config.minStakeUsd.toFixed(2)} minimum`,
      };
    }

    const dailyMaxLossUsd = roundMoney(
      dailyRisk.dailyStartBalanceUsd * config.dailyLossLimitPct,
    );
    reservedConfig = await BotConfig.findOneAndUpdate(
      {
        _id: 'singleton',
        running: true,
        paperCashUsd: availableBalanceUsd,
        riskDateKey: getIstDateKey(now),
        dailyNetRealizedUsd: { $gt: -dailyMaxLossUsd },
        dailyProfitLocked: { $ne: true },
        $and: [
          { $or: [{ circuitBreakerUntil: null }, { circuitBreakerUntil: { $lte: now } }] },
          {
            $or: [
              { openPositionCount: { $lt: config.maxOpenPositions } },
              { openPositionCount: { $exists: false } },
            ],
          },
        ],
      },
      { $inc: { paperCashUsd: -stakeUsd, openPositionCount: 1 } },
      { new: true },
    );
    if (reservedConfig) break;

    const currentConfig = await getBotConfig();
    if (currentConfig.paperCashUsd === availableBalanceUsd) break;
    botConfig = currentConfig;
  }
  if (!reservedConfig) {
    const [currentConfig, currentRisk, currentOpenPositions] = await Promise.all([
      getBotConfig(),
      getDailyRiskState(now),
      Order.countDocuments({ status: 'open', mode: { $ne: 'live' } }),
    ]);
    const currentMaxLossUsd = roundMoney(
      currentRisk.dailyStartBalanceUsd * config.dailyLossLimitPct,
    );
    const currentBlock = evaluateRiskGuards({
      ...currentRisk,
      dailyMaxLossUsd: currentMaxLossUsd,
      openPositions: currentOpenPositions,
      maxOpenPositions: config.maxOpenPositions,
      coinCooldownActive: Boolean(recentCoinLoss),
      streakCooldownUntil: currentRisk.botConfig.circuitBreakerUntil,
      entryOdds,
      now,
    });
    if (currentBlock) {
      return { opened: false, reason: currentBlock.code, message: currentBlock.message };
    }
    if (currentConfig.paperCashUsd < config.minStakeUsd) {
      return {
        opened: false,
        reason: 'INSUFFICIENT_BALANCE',
        message: `Available paper balance is below the $${config.minStakeUsd.toFixed(2)} minimum`,
      };
    }
    return {
      opened: false,
      reason: currentConfig.running ? 'PAPER_RESERVATION_CONFLICT' : 'BOT_NOT_RUNNING',
      message: currentConfig.running
        ? 'Paper balance changed while reserving a position; retry on the next analysis cycle'
        : 'Paper trading is currently paused',
    };
  }

  const openedAt = now;
  const orderData = {
    market: context.market.question,
    marketSlug: context.market.slug,
    coin,
    timeframe: context.market.timeframe || '5m',
    roundStartAt: new Date(context.market.startsAt),
    endsAt: new Date(context.market.endsAt),
    priceToBeat: context.priceToBeat,
    side: context.side,
    entryCents: context.activeCents,
    currentCents: context.activeCents,
    stakeUsd,
    sharesQty: stakeUsd / (context.activeCents / 100),
    payoutCents: 0,
    netPnlUsd: 0,
    status: 'open',
    outcome: null,
    basis: `${context.market.timeframe || '5m'}: ${context.consensusCount}/6 ${context.side} · 1m Vol: ${context.volumeRatio.toFixed(2)}x · Wick: ${Math.round(context.wickPct)}%`,
    openedAt,
  };

  try {
    await Order.create(orderData);
    return { opened: true };
  } catch (error) {
    await BotConfig.updateOne(
      { _id: 'singleton' },
      { $inc: { paperCashUsd: stakeUsd, openPositionCount: -1 } },
    );
    if (error?.code === 11000) {
      return { opened: false, reason: 'ROUND_ALREADY_TRADED', message: 'A paper trade already exists for this 5-minute market' };
    }
    throw error;
  }
}

export async function settleDueTrades(finalPrices) {
  const getFinalPrice = (coin) =>
    typeof finalPrices === 'number'
      ? finalPrices
      : Number(finalPrices?.[coin] ?? finalPrices?.BTC);
  const dueOrders = await Order.find({
    status: 'open',
    mode: { $ne: 'live' },
    endsAt: { $lte: new Date() },
  }).limit(50);
  const settled = [];

  for (const order of dueOrders) {
    const finalPrice = getFinalPrice(order.coin || 'BTC');
    if (!Number.isFinite(finalPrice) || finalPrice <= 0) continue;
    const isUp = finalPrice >= order.priceToBeat;
    const won = (order.side === 'UP' && isUp) || (order.side === 'DOWN' && !isUp);
    const payoutUsd = won ? order.sharesQty : 0;
    const pnlUsd = Number((payoutUsd - order.stakeUsd).toFixed(2));
    const closedAt = new Date();
    const update = await Order.updateOne(
      { _id: order._id, status: 'open', mode: { $ne: 'live' } },
      {
        $set: {
          status: 'closed',
          outcome: won ? 'profit' : 'loss',
          payoutCents: won ? 100 : 0,
          currentCents: won ? 100 : 0,
          netPnlUsd: pnlUsd,
          closedAt,
        },
      },
    );
    if (update.modifiedCount !== 1) continue;

    await BotConfig.updateOne(
      { _id: 'singleton' },
      won
        ? {
            $inc: {
              paperCashUsd: payoutUsd,
              openPositionCount: -1,
              dailyNetRealizedUsd: pnlUsd,
            },
            $set: { consecutiveLosses: 0 },
          }
        : {
            $inc: {
              paperCashUsd: payoutUsd,
              openPositionCount: -1,
              consecutiveLosses: 1,
              dailyNetRealizedUsd: pnlUsd,
            },
          },
    );
    if (!won) {
      const current = await getBotConfig();
      const cooldownUntil = getStreakCooldownUntil(
        current.consecutiveLosses,
        current.circuitBreakerUntil,
        closedAt,
      );
      if (cooldownUntil && (!current.circuitBreakerUntil || current.circuitBreakerUntil <= closedAt)) {
        await BotConfig.updateOne(
          {
            _id: 'singleton',
            consecutiveLosses: { $gte: 2 },
            $or: [
              { circuitBreakerUntil: null },
              { circuitBreakerUntil: { $lte: closedAt } },
            ],
          },
          { $set: { circuitBreakerUntil: cooldownUntil } },
        );
      }
    }
    await getDailyRiskState(closedAt);
    orderPruneCount += 1;
    settled.push({ id: String(order._id), won, pnlUsd });
  }

  if (orderPruneCount > 0 && orderPruneCount % 50 === 0) await pruneOrders();
  return settled;
}

export async function takeDailySnapshot() {
  const botConfig = await getBotConfig();
  const capturedAt = new Date();
  const snapshot = await DailySnapshot.findOneAndUpdate(
    { dateKey: getIstDateKey(capturedAt) },
    {
      $set: {
        availableFundUsd: Number(botConfig.paperCashUsd.toFixed(2)),
        capturedAt,
      },
    },
    { upsert: true, new: true, runValidators: true },
  );
  const count = await DailySnapshot.countDocuments();
  if (count > config.maxSnapshots) {
    const oldest = await DailySnapshot.find()
      .sort({ capturedAt: 1 })
      .limit(count - config.maxSnapshots)
      .select('_id')
      .lean();
    if (oldest.length) {
      await DailySnapshot.deleteMany({ _id: { $in: oldest.map((record) => record._id) } });
    }
  }
  return snapshot;
}

export function nextSnapshotDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const currentIst = new Date(`${values.year}-${values.month}-${values.day}T22:00:00+05:30`);
  if (currentIst <= now) currentIst.setUTCDate(currentIst.getUTCDate() + 1);
  return currentIst.toISOString();
}

export async function getLatestSnapshot() {
  return DailySnapshot.findOne().sort({ capturedAt: -1 }).lean();
}
