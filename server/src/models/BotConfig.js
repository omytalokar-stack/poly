import mongoose from 'mongoose';
import { config } from '../config.js';

const botConfigSchema = new mongoose.Schema(
  {
    _id: { type: String, default: 'singleton' },
    mode: { type: String, enum: ['paper', 'live'], default: 'paper' },
    running: { type: Boolean, default: true },
    currency: { type: String, enum: ['INR', 'USD'], default: 'INR' },
    minConsensusVotes: { type: Number, enum: [5, 6], default: 5 },
    volumeMultiplier: { type: Number, min: 1, max: 3, default: 1.25 },
    maxWickPercent: { type: Number, min: 10, max: 90, default: 45 },
    minEntryCents: { type: Number, min: 1, max: 98, default: 45 },
    maxEntryCents: { type: Number, min: 2, max: 99, default: 65 },
    cutoffSeconds: { type: Number, min: 5, max: 180, default: 45 },
    pollingIntervalMs: { type: Number, enum: [3000, 5000, 10000], default: 3000 },
    paperCashUsd: { type: Number, min: 0, default: config.startingBalanceUsd },
    openPositionCount: { type: Number, min: 0, default: 0 },
    riskDateKey: { type: String, maxlength: 10, default: '' },
    dailyNetRealizedUsd: { type: Number, default: 0 },
    dailyStartBalanceUsd: { type: Number, min: 0 },
    dailyPeakRealizedUsd: { type: Number, default: 0 },
    dailyProfitLocked: { type: Boolean, default: false },
    liveRiskDateKey: { type: String, maxlength: 10, default: '' },
    liveDailyStartBalanceUsd: { type: Number, min: 0 },
    liveDailyPeakRealizedUsd: { type: Number, default: 0 },
    liveDailyProfitLocked: { type: Boolean, default: false },
    liveConsecutiveLosses: { type: Number, min: 0, default: 0 },
    liveCircuitBreakerUntil: { type: Date, default: null },
    consecutiveLosses: { type: Number, min: 0, default: 0 },
    circuitBreakerUntil: { type: Date, default: null },
    signalsEvaluatedToday: { type: Number, min: 0, default: 0 },
    trapsBlockedToday: { type: Number, min: 0, default: 0 },
    countersDateKey: { type: String, maxlength: 10, default: '' },
  },
  { timestamps: true, strict: 'throw' },
);

export const BotConfig = mongoose.model('BotConfig', botConfigSchema);

export async function getBotConfig() {
  let botConfig = await BotConfig.findById('singleton');
  if (!botConfig) {
    try {
      botConfig = await BotConfig.create({
        _id: 'singleton',
        mode: config.tradingMode,
      });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      botConfig = await BotConfig.findById('singleton');
    }
  }
  if (!botConfig) throw new Error('Unable to initialize the bot configuration.');
  return botConfig;
}
