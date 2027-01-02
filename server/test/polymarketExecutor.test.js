import test from 'node:test';
import assert from 'node:assert/strict';
import { createPolymarketExecutor } from '../src/services/polymarketExecutor.js';

function fakeClient(overrides = {}) {
  const calls = [];
  const client = {
    account: {
      async balances() {
        return {
          balances: [{ currency: 'USD', currentBalance: 150, buyingPower: 120.5 }],
        };
      },
    },
    portfolio: {
      async positions(params) {
        calls.push(['positions', params]);
        if (!params.cursor) {
          return {
            positions: { 'btc-updown-test': { netPosition: '2' } },
            eof: false,
            nextCursor: 'next-page',
          };
        }
        return {
          positions: { 'eth-updown-test': { netPosition: '0' } },
          eof: true,
        };
      },
    },
    markets: {
      async retrieveBySlug(marketSlug) {
        calls.push(['market', marketSlug]);
        return {
          market: {
            slug: marketSlug,
            active: true,
            closed: false,
            minimumTradeQty: 1,
            orderPriceMinTickSize: 0.01,
          },
        };
      },
      async settlement(marketSlug) {
        return {
          marketSlug,
          settlementPrice: { value: '1', currency: 'USD' },
        };
      },
    },
    orders: {
      async list() {
        return { orders: [] };
      },
      async create(params) {
        calls.push(['create', params]);
        return {
          id: 'us-order-1',
          executions: [{
            type: 'EXECUTION_TYPE_FILL',
            lastShares: '3',
            lastPx: { value: '0.48', currency: 'USD' },
            commissionNotionalCollected: { value: '0.01', currency: 'USD' },
          }],
        };
      },
      async cancel(orderId, params) {
        calls.push(['cancel', orderId, params]);
      },
    },
    ...overrides,
  };
  return { client, calls };
}

test('Polymarket US client is initialized lazily and returns USD buying power', async () => {
  let factoryCalls = 0;
  const { client } = fakeClient();
  const executor = createPolymarketExecutor({
    clientFactory: () => {
      factoryCalls += 1;
      return client;
    },
  });

  assert.equal(factoryCalls, 0);
  assert.equal(await executor.getAvailableBalanceUsd(), 120.5);
  assert.equal(factoryCalls, 1);
});

test('Polymarket US positions are read across pages by market slug', async () => {
  const { client, calls } = fakeClient();
  const executor = createPolymarketExecutor({ clientFactory: () => client });

  assert.deepEqual(await executor.getOpenPositions(), [
    { netPosition: '2', marketSlug: 'btc-updown-test', quantity: 2 },
  ]);
  assert.deepEqual(calls, [
    ['positions', {}],
    ['positions', { cursor: 'next-page' }],
  ]);
});

test('orders use US market slugs, selected-outcome odds caps, and contract quantities', async () => {
  const { client, calls } = fakeClient();
  const executor = createPolymarketExecutor({ clientFactory: () => client });

  const placed = await executor.placeOrder({
    marketSlug: 'btc-updown-test',
    side: 'DOWN',
    stakeUsd: 2,
    price: 0.52,
  });

  assert.deepEqual(placed, {
    orderId: 'us-order-1',
    filled: true,
    sharesQty: 3,
    stakeUsd: 1.57,
    entryCents: 52,
  });
  const submitted = calls.find(([name]) => name === 'create')[1];
  assert.equal(submitted.marketSlug, 'btc-updown-test');
  assert.equal(submitted.intent, 'ORDER_INTENT_BUY_SHORT');
  assert.equal(submitted.price.value, '0.48');
  assert.equal(submitted.quantity, 3);
  assert.equal(submitted.tif, 'TIME_IN_FORCE_IMMEDIATE_OR_CANCEL');
  assert.ok(submitted.quantity * 0.52 <= 2);

  await assert.rejects(
    executor.placeOrder({
      marketSlug: 'btc-updown-test',
      side: 'UP',
      stakeUsd: 2,
      price: 0.53,
    }),
    /Entry odds must not exceed/,
  );
  assert.equal(calls.filter(([name]) => name === 'create').length, 1);
});

test('orders refuse a slug that does not resolve to the requested US market', async () => {
  const { client } = fakeClient({
    markets: {
      async retrieveBySlug() {
        return {
          market: {
            slug: 'different-market',
            active: true,
            closed: false,
          },
        };
      },
    },
  });
  const executor = createPolymarketExecutor({ clientFactory: () => client });

  await assert.rejects(
    executor.placeOrder({
      marketSlug: 'btc-updown-test',
      side: 'UP',
      stakeUsd: 2,
      price: 0.5,
    }),
    /market not found/,
  );
});
