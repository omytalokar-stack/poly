import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { config } from '../src/config.js';
import { createModeSwitchHandler } from '../src/routes/api.js';
import { createExecutionRouter } from '../src/services/executionRouter.js';

async function requestMode(handler, tradingMode = 'live') {
  let statusCode = 200;
  let body;
  const response = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      body = payload;
      return this;
    },
  };
  await handler({ body: { tradingMode } }, response);
  return { statusCode, body };
}

function signal(activeCents = 50) {
  return {
    market: {
      slug: 'btc-updown-5m-test',
      question: 'Bitcoin Up or Down',
      coin: 'BTC',
      timeframe: '5m',
      startsAt: Date.now(),
      endsAt: Date.now() + 60_000,
      upTokenId: 'up-token',
      downTokenId: 'down-token',
    },
    side: 'UP',
    activeCents,
    priceToBeat: 100,
    consensusCount: 5,
    volumeRatio: 1.5,
    wickPct: 20,
  };
}

test('default mode is paper and does not call the live executor', async () => {
  assert.equal(config.tradingMode, 'paper');
  let paperCalls = 0;
  let liveCalls = 0;
  const router = createExecutionRouter({
    paperExecutor: async () => {
      paperCalls += 1;
      return { opened: true };
    },
    liveExecutor: {
      async getAvailableBalanceUsd() {
        liveCalls += 1;
      },
      async getOpenPositions() {
        liveCalls += 1;
      },
      async placeOrder() {
        liveCalls += 1;
      },
    },
  });

  assert.equal(router.tradingMode, 'paper');
  assert.deepEqual(await router.execute(signal()), { opened: true });
  assert.equal(paperCalls, 1);
  assert.equal(liveCalls, 0);
});

test('live mode switch rejects missing credentials without persisting or activating live mode', async () => {
  let persisted = false;
  let balanceCalls = 0;
  let activeMode;
  const response = await requestMode(createModeSwitchHandler({
    hasLiveCredentials: () => false,
    getAvailableBalance: async () => {
      balanceCalls += 1;
      return 100;
    },
    getBotConfigFn: async () => {
      persisted = true;
      return { mode: 'paper', async save() {} };
    },
    setActiveMode: (mode) => {
      activeMode = mode;
    },
  }));

  assert.equal(response.statusCode, 400);
  assert.deepEqual(response.body, {
    error: 'Polymarket credentials are not configured on the backend',
    code: 'LIVE_CREDENTIALS_MISSING',
  });
  assert.equal(persisted, false);
  assert.equal(balanceCalls, 0);
  assert.equal(activeMode, undefined);
});

test('live mode switch rejects low or unavailable USDC balance and preserves paper mode', async () => {
  for (const balanceResult of [0.5, new Error('CLOB unavailable')]) {
    let persisted = false;
    let activeMode;
    const response = await requestMode(createModeSwitchHandler({
      hasLiveCredentials: () => true,
      getAvailableBalance: async () => {
        if (balanceResult instanceof Error) throw balanceResult;
        return balanceResult;
      },
      getBotConfigFn: async () => {
        persisted = true;
        return { mode: 'paper', async save() {} };
      },
      setActiveMode: (mode) => {
        activeMode = mode;
      },
    }));

    assert.equal(response.statusCode, 400);
    assert.equal(response.body.error, 'Insufficient USDC balance in real wallet');
    assert.equal(response.body.code, 'INSUFFICIENT_BALANCE');
    assert.equal(response.body.balanceUsd, balanceResult instanceof Error ? null : 0.5);
    assert.equal(persisted, false);
    assert.equal(activeMode, undefined);
  }
});

test('live mode switch persists and activates only after credentials and balance pass', async () => {
  const persistedConfig = {
    mode: 'paper',
    async save() {
      this.saved = true;
    },
  };
  let activeMode;
  let activeBalance;
  const response = await requestMode(createModeSwitchHandler({
    hasLiveCredentials: () => true,
    getAvailableBalance: async () => 12.34,
    getBotConfigFn: async () => persistedConfig,
    setActiveMode: (mode, balanceUsd) => {
      activeMode = mode;
      activeBalance = balanceUsd;
    },
  }));

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, {
    mode: 'live',
    tradingMode: 'live',
    balanceUsd: 12.34,
  });
  assert.equal(persistedConfig.mode, 'live');
  assert.equal(persistedConfig.saved, true);
  assert.equal(activeMode, 'live');
  assert.equal(activeBalance, 12.34);
});

test('live startup rejects missing Polymarket credentials', () => {
  const child = spawnSync(
    process.execPath,
    ['src/index.js'],
    {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: {
        ...process.env,
        TRADING_MODE: 'live',
        MONGODB_URI: 'mongodb://127.0.0.1/money-test',
        POLYMARKET_PRIVATE_KEY: '',
        POLYMARKET_FUNDER_ADDRESS: '',
        POLYMARKET_API_KEY: '',
        POLYMARKET_API_SECRET: '',
        POLYMARKET_API_PASSPHRASE: '',
      },
    },
  );

  assert.notEqual(child.status, 0);
  assert.match(child.stderr, /TRADING_MODE=live requires:/);
  assert.match(child.stderr, /POLYMARKET_PRIVATE_KEY/);
  assert.doesNotMatch(child.stdout + child.stderr, /money API listening/);
});

test('live mode reads real balance, sizes at 2%, and submits the selected outcome', async () => {
  const calls = [];
  const router = createExecutionRouter({
    tradingMode: 'live',
    liveExecutor: {
      async getAvailableBalanceUsd() {
        calls.push('balance');
        return 100;
      },
      async getOpenPositions() {
        calls.push('positions');
        return [];
      },
      async placeOrder(order) {
        calls.push(order);
        return { orderId: 'clob-order-1' };
      },
      async cancelOrder() {
        assert.fail('No cancellation expected');
      },
    },
    readLiveRiskContext: async () => ({ riskBlock: null }),
    persistLiveOrder: async (order) => calls.push(order),
  });

  const result = await router.execute(signal());
  assert.equal(result.opened, true);
  assert.equal(calls[0], 'balance');
  assert.equal(calls[1], 'positions');
  assert.deepEqual(calls[2], {
    tokenId: 'up-token',
    side: 'UP',
    stakeUsd: 2,
    price: 0.5,
  });
  assert.equal(calls[3].mode, 'live');
  assert.equal(calls[3].clobOrderId, 'clob-order-1');
  assert.equal(calls[3].stakeUsd, 2);
});

test('live mode blocks entries above MAX_ENTRY_ODDS before placing an order', async () => {
  let placeCalls = 0;
  const router = createExecutionRouter({
    tradingMode: 'live',
    liveExecutor: {
      async getAvailableBalanceUsd() {
        return 100;
      },
      async getOpenPositions() {
        return [];
      },
      async placeOrder() {
        placeCalls += 1;
        return { orderId: 'unexpected' };
      },
    },
    readLiveRiskContext: async () => ({ riskBlock: null }),
    persistLiveOrder: async () => {},
  });

  const result = await router.execute(signal(53));
  assert.equal(result.opened, false);
  assert.equal(result.reason, 'ODDS_TOO_HIGH_FOR_RR');
  assert.equal(placeCalls, 0);
});

test('live mode reports exact low wallet balance and skips position reads and order placement', async () => {
  let positionCalls = 0;
  let placeCalls = 0;
  const router = createExecutionRouter({
    tradingMode: 'live',
    liveExecutor: {
      async getAvailableBalanceUsd() {
        return 0.42;
      },
      async getOpenPositions() {
        positionCalls += 1;
        return [];
      },
      async placeOrder() {
        placeCalls += 1;
        return { orderId: 'unexpected' };
      },
    },
  });

  const result = await router.execute(signal());
  assert.deepEqual(result, {
    opened: false,
    reason: 'INSUFFICIENT_BALANCE',
    balanceUsd: 0.42,
    message: 'Available live USDC balance is $0.42, below the $1.00 minimum',
  });
  assert.equal(router.getLastLiveBalanceUsd(), 0.42);
  assert.equal(positionCalls, 0);
  assert.equal(placeCalls, 0);
});
