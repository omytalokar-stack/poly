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

export async function openPaperTrade(context, botConfig) {
  botConfig ||= await getBotConfig();
  const stakeUsd = botConfig.paperStakeUsd || config.paperStakeUsd;
  const reservedConfig = await BotConfig.findOneAndUpdate(
    {
      _id: 'singleton',
      running: true,
      paperCashUsd: { $gte: stakeUsd },
      $or: [{ circuitBreakerUntil: null }, { circuitBreakerUntil: { $lte: new Date() } }],
    },
    { $inc: { paperCashUsd: -stakeUsd } },
    { new: true },
  );
  if (!reservedConfig) {
    return { opened: false, reason: 'INSUFFICIENT_PAPER_BALANCE', message: 'Paper balance is too low or the circuit breaker is active' };
  }

  const openedAt = new Date();
  const orderData = {
    market: context.market.question,
    marketSlug: context.market.slug,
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
    basis: `5m: ${context.consensusCount}/6 ${context.side} · 1m Vol: ${context.volumeRatio.toFixed(2)}x · Wick: ${Math.round(context.wickPct)}%`,
    openedAt,
  };

  try {
    await Order.create(orderData);
    return { opened: true };
  } catch (error) {
    await BotConfig.updateOne({ _id: 'singleton' }, { $inc: { paperCashUsd: stakeUsd } });
    if (error?.code === 11000) {
      return { opened: false, reason: 'ROUND_ALREADY_TRADED', message: 'A paper trade already exists for this 5-minute market' };
    }
    throw error;
  }
}

export async function settleDueTrades(finalBtcPrice) {
  if (!Number.isFinite(finalBtcPrice) || finalBtcPrice <= 0) return [];
  const dueOrders = await Order.find({
    status: 'open',
    endsAt: { $lte: new Date() },
  }).limit(50);
  const settled = [];

  for (const order of dueOrders) {
    const isUp = finalBtcPrice >= order.priceToBeat;
    const won = (order.side === 'UP' && isUp) || (order.side === 'DOWN' && !isUp);
    const payoutUsd = won ? order.sharesQty : 0;
    const pnlUsd = Number((payoutUsd - order.stakeUsd).toFixed(2));
    const update = await Order.updateOne(
      { _id: order._id, status: 'open' },
      {
        $set: {
          status: 'closed',
          outcome: won ? 'profit' : 'loss',
          payoutCents: won ? 100 : 0,
          currentCents: won ? 100 : 0,
          netPnlUsd: pnlUsd,
          closedAt: new Date(),
        },
      },
    );
    if (update.modifiedCount !== 1) continue;

    await BotConfig.updateOne(
      { _id: 'singleton' },
      won
        ? { $inc: { paperCashUsd: payoutUsd }, $set: { consecutiveLosses: 0 } }
        : { $inc: { paperCashUsd: payoutUsd, consecutiveLosses: 1 } },
    );
    if (!won) {
      const current = await getBotConfig();
      if (current.consecutiveLosses >= 3) {
        current.running = false;
        current.circuitBreakerUntil = new Date(Date.now() + 60 * 60 * 1000);
        await current.save();
      }
    }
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
