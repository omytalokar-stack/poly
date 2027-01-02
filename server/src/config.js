import 'dotenv/config';

function positiveNumber(name, fallback) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function positiveInteger(name, fallback) {
  const parsed = Number(process.env[name]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function fraction(name, fallback) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 1 ? parsed : fallback;
}

const minStakeUsd = positiveNumber('MIN_STAKE_USD', 1);

export const config = {
  tradingMode: process.env.TRADING_MODE || 'paper',
  polymarketKeyId: process.env.POLYMARKET_KEY_ID || '',
  polymarketSecretKey: process.env.POLYMARKET_SECRET_KEY || '',
  port: Number(process.env.PORT) || 5000,
  mongoUri: process.env.MONGODB_URI || '',
  corsOrigins: (process.env.CORS_ORIGIN || 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  startingBalanceUsd: positiveNumber('STARTING_BALANCE_USD', 100),
  riskPctPerTrade: fraction('RISK_PCT_PER_TRADE', 0.02),
  minStakeUsd,
  maxStakeUsd: Math.max(minStakeUsd, positiveNumber('MAX_STAKE_USD', 10)),
  maxEntryOdds: fraction('MAX_ENTRY_ODDS', 0.52),
  dailyProfitLockPct: fraction('DAILY_PROFIT_LOCK_PCT', 0.06),
  dailyLossLimitPct: fraction('DAILY_LOSS_LIMIT_PCT', 0.05),
  streakCooldownMs: positiveInteger('STREAK_COOLDOWN_MS', 45 * 60 * 1000),
  maxOpenPositions: positiveInteger('MAX_OPEN_POSITIONS', 3),
  coinCooldownMs: positiveInteger('COIN_COOLDOWN_MS', 15 * 60 * 1000),
  analysisIntervalMs: 5000,
  maxOrders: 5000,
  maxSnapshots: 400,
  maxSkipLogs: 10000,
  mongoStorageLimitMb: 512,
};

export function arePolymarketCredentialsConfigured() {
  return [
    config.polymarketKeyId,
    config.polymarketSecretKey,
  ].every((value) => value.trim().length > 0);
}

export function validateLiveCredentials() {
  if (!arePolymarketCredentialsConfigured()) {
    const required = [
      ['POLYMARKET_KEY_ID', config.polymarketKeyId],
      ['POLYMARKET_SECRET_KEY', config.polymarketSecretKey],
    ];
    const missing = required.filter(([, value]) => !value.trim()).map(([name]) => name);
    throw new Error(`TRADING_MODE=live requires: ${missing.join(', ')}.`);
  }
}

export function validateConfig() {
  if (!['paper', 'live'].includes(config.tradingMode)) {
    throw new Error('TRADING_MODE must be either "paper" or "live".');
  }
  if (config.tradingMode === 'live') {
    validateLiveCredentials();
  }
  if (!config.mongoUri) {
    throw new Error('MONGODB_URI is required. Copy server/.env.example to server/.env and configure MongoDB Atlas.');
  }
}
