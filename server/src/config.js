import 'dotenv/config';

function positiveNumber(name, fallback) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function positiveInteger(name, fallback) {
  const parsed = Number(process.env[name]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export const config = {
  port: Number(process.env.PORT) || 5000,
  mongoUri: process.env.MONGODB_URI || '',
  corsOrigins: (process.env.CORS_ORIGIN || 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  startingBalanceUsd: positiveNumber('STARTING_BALANCE_USD', 100),
  paperStakeUsd: positiveNumber('PAPER_STAKE_USD', 5),
  dailyMaxLossUsd: positiveNumber('DAILY_MAX_LOSS_USD', 15),
  maxOpenPositions: positiveInteger('MAX_OPEN_POSITIONS', 3),
  coinCooldownMs: positiveInteger('COIN_COOLDOWN_MS', 15 * 60 * 1000),
  analysisIntervalMs: 5000,
  maxOrders: 5000,
  maxSnapshots: 400,
  maxSkipLogs: 10000,
  mongoStorageLimitMb: 512,
};

export function validateConfig() {
  if (!config.mongoUri) {
    throw new Error('MONGODB_URI is required. Copy server/.env.example to server/.env and configure MongoDB Atlas.');
  }
}
