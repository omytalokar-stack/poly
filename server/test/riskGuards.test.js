import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateRiskGuards } from '../src/services/paperEngine.js';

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
