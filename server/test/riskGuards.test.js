import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateStakeUsd,
  evaluateRiskGuards,
  getStreakCooldownUntil,
} from '../src/services/paperEngine.js';
import { config } from '../src/config.js';

const limits = {
  dailyMaxLossUsd: 15,
  openPositions: 0,
  maxOpenPositions: 3,
  coinCooldownActive: false,
};

test('daily loss cap blocks new entries at the configured net realized threshold', () => {
  assert.equal(
    evaluateRiskGuards({ ...limits, dailyNetRealizedUsd: -15 }).code,
    'DAILY_LOSS_LIMIT_REACHED',
  );
  assert.equal(
    evaluateRiskGuards({ ...limits, dailyNetRealizedUsd: -14.99 }),
    null,
  );
});

test('realized profits offset earlier losses when evaluating the daily net cap', () => {
  assert.equal(
    evaluateRiskGuards({ ...limits, dailyNetRealizedUsd: -10 }),
    null,
  );
  assert.equal(
    evaluateRiskGuards({ ...limits, dailyNetRealizedUsd: -16 }).code,
    'DAILY_LOSS_LIMIT_REACHED',
  );
});

test('position and per-coin cooldown guards return explicit skip reasons', () => {
  assert.equal(
    evaluateRiskGuards({
      ...limits,
      dailyNetRealizedUsd: 0,
      openPositions: 3,
    }).code,
    'MAX_OPEN_POSITIONS',
  );
  assert.equal(
    evaluateRiskGuards({
      ...limits,
      dailyNetRealizedUsd: 0,
      coinCooldownActive: true,
    }).code,
    'COIN_COOLDOWN',
  );
});

test('position sizing follows available balance percentage and enforces stake bounds', () => {
  assert.equal(calculateStakeUsd(100), 2);
  assert.equal(calculateStakeUsd(1000), config.maxStakeUsd);
  assert.equal(calculateStakeUsd(10), config.minStakeUsd);
  assert.equal(calculateStakeUsd(config.minStakeUsd - 0.01), null);
});

test('entries above the risk-to-reward odds cap are blocked', () => {
  assert.equal(
    evaluateRiskGuards({
      ...limits,
      dailyNetRealizedUsd: 0,
      entryOdds: 0.53,
    }).code,
    'ODDS_TOO_HIGH_FOR_RR',
  );
  assert.equal(
    evaluateRiskGuards({
      ...limits,
      dailyNetRealizedUsd: 0,
      entryOdds: config.maxEntryOdds,
    }),
    null,
  );
});

test('two consecutive losses start a 45-minute entry cooldown', () => {
  const now = new Date('2026-12-29T10:00:00.000Z');
  assert.equal(getStreakCooldownUntil(1, null, now), null);
  assert.equal(
    getStreakCooldownUntil(2, null, now).getTime() - now.getTime(),
    config.streakCooldownMs,
  );
  const activeUntil = new Date(now.getTime() + 10_000);
  assert.equal(getStreakCooldownUntil(3, activeUntil, now).getTime(), activeUntil.getTime());
  assert.equal(
    evaluateRiskGuards({
      ...limits,
      dailyNetRealizedUsd: 0,
      streakCooldownUntil: new Date(now.getTime() + config.streakCooldownMs),
      now,
    }).code,
    'STREAK_COOLDOWN',
  );
});

test('daily profit lock triggers after a 50% giveback from the qualifying peak', () => {
  const risk = {
    ...limits,
    dailyNetRealizedUsd: 3,
    dailyStartBalanceUsd: 100,
    dailyPeakRealizedUsd: 6,
  };
  assert.equal(evaluateRiskGuards(risk).code, 'DAILY_PROFIT_LOCKED');
  assert.equal(
    evaluateRiskGuards({ ...risk, dailyNetRealizedUsd: 3.01 }),
    null,
  );
  assert.equal(
    evaluateRiskGuards({ ...risk, dailyProfitLocked: true, dailyNetRealizedUsd: 5 }).code,
    'DAILY_PROFIT_LOCKED',
  );
});
