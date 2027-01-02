import test from 'node:test';
import assert from 'node:assert/strict';
import { apiRouter } from '../src/routes/api.js';
import { BotConfig } from '../src/models/BotConfig.js';
import { DailySnapshot } from '../src/models/DailySnapshot.js';
import { Order } from '../src/models/Order.js';
import { SkipLog } from '../src/models/SkipLog.js';

test('all frontend API paths and HTTP methods are registered', () => {
  const registered = apiRouter.stack
    .filter((layer) => layer.route)
    .flatMap((layer) =>
      Object.keys(layer.route.methods).map((method) => `${method.toUpperCase()} ${layer.route.path}`),
    );
  const expected = [
    'GET /health/live',
    'GET /trades/open',
    'GET /signals/live',
    'GET /orders/summary',
    'GET /orders/history',
    'PATCH /settings',
    'POST /bot/toggle',
    'POST /bot/mode',
    'GET /bot/preflight',
    'POST /snapshots/run',
    'POST /health/test-all',
    'DELETE /logs/skips',
  ];
  for (const route of expected) assert.ok(registered.includes(route), `${route} is registered`);
});

test('skip logs have the exact seven-day MongoDB TTL index', () => {
  const ttlIndex = SkipLog.schema.indexes().find(
    ([keys, options]) => keys.createdAt === 1 && options.expireAfterSeconds !== undefined,
  );
  assert.ok(ttlIndex);
  assert.equal(ttlIndex[1].expireAfterSeconds, 604800);
});

test('Mongo models cover the required paper trading and daily snapshot data', () => {
  for (const field of [
    'status',
    'side',
    'entryCents',
    'stakeUsd',
    'basis',
    'priceToBeat',
    'endsAt',
    'coin',
    'timeframe',
    'mode',
    'tokenId',
    'clobOrderId',
  ]) {
    assert.ok(Order.schema.path(field), `Order.${field} exists`);
  }
  assert.ok(DailySnapshot.schema.path('dateKey'));
  assert.ok(DailySnapshot.schema.path('availableFundUsd'));
  assert.ok(BotConfig.schema.path('minConsensusVotes'));
  assert.ok(BotConfig.schema.path('pollingIntervalMs'));
  assert.ok(BotConfig.schema.path('openPositionCount'));
  assert.ok(BotConfig.schema.path('dailyNetRealizedUsd'));
  assert.ok(BotConfig.schema.path('dailyStartBalanceUsd'));
  assert.ok(BotConfig.schema.path('dailyPeakRealizedUsd'));
  assert.ok(BotConfig.schema.path('dailyProfitLocked'));
  assert.ok(BotConfig.schema.path('riskDateKey'));
  assert.deepEqual(BotConfig.schema.path('mode').enumValues, ['paper', 'live']);
  assert.equal(BotConfig.schema.path('mode').defaultValue, 'paper');
});
