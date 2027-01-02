import test from 'node:test';
import assert from 'node:assert/strict';
import { createLivePreflightHandler } from '../src/routes/api.js';
import { runLivePreflight } from '../src/services/livePreflight.js';

const settings = {
  polymarketKeyId: 'private-key-id',
  polymarketSecretKey: 'private-secret-key',
  minStakeUsd: 1,
  riskPctPerTrade: 0.02,
  maxEntryOdds: 0.52,
};

function fakeClient() {
  const calls = [];
  return {
    calls,
    client: {
      account: {
        async balances() {
          calls.push('balances');
          return { balances: [{ currency: 'USD', buyingPower: '100' }] };
        },
      },
      portfolio: {
        async positions() {
          calls.push('positions');
          return { positions: {}, eof: true };
        },
      },
      orders: {
        async list() {
          calls.push('list');
          return { orders: [] };
        },
        async create() {
          assert.fail('Preflight must never create orders');
        },
        async cancel() {
          assert.fail('Preflight must never cancel orders');
        },
      },
      markets: {
        async retrieveBySlug(slug) {
          calls.push(`market:${slug}`);
          return {
            market: {
              slug,
              active: true,
              closed: false,
              minimumTradeQty: 1,
              orderPriceMinTickSize: 0.01,
            },
          };
        },
      },
    },
  };
}

test('live preflight runs all four read-only checks', async () => {
  const { client, calls } = fakeClient();
  const result = await runLivePreflight({
    settings,
    clientFactory: () => client,
    fetchScannerMarkets: async () => [{ slug: 'btc-updown-5m-test' }],
  });

  assert.deepEqual(result.summary, { status: 'PASS', passed: 4, total: 4 });
  assert.deepEqual(
    result.checks.map(({ name, status }) => [name, status]),
    [
      ['Auth & Balance', 'PASS'],
      ['Open Positions & Orders', 'PASS'],
      ['Scanner Slug Compatibility', 'PASS'],
      ['Dry-Run Order Sizing', 'PASS'],
    ],
  );
  assert.ok(calls.includes('balances'));
  assert.ok(calls.includes('positions'));
  assert.ok(calls.includes('list'));
  assert.ok(!calls.some((call) => call === 'create' || call === 'cancel'));
});

test('preflight endpoint returns only status and sanitized errors', async () => {
  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    set(name, value) {
      this.headers = { ...this.headers, [name]: value };
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  const handler = createLivePreflightHandler({
    runPreflight: async () => ({
      summary: { status: 'FAIL', passed: 3, total: 4 },
      checks: [
        {
          name: 'Auth & Balance',
          status: 'FAIL',
          error: 'Request failed',
          detail: { availableBalanceUsd: 999, secret: settings.polymarketSecretKey },
        },
        ...['Open Positions & Orders', 'Scanner Slug Compatibility', 'Dry-Run Order Sizing']
          .map((name) => ({ name, status: 'PASS', error: null, detail: { secret: 'hidden' } })),
      ],
    }),
  });

  await handler({}, response);
  assert.deepEqual(response.body, {
    summary: { status: 'FAIL', passed: 3, total: 4 },
    checks: [
      { name: 'Auth & Balance', status: 'FAIL', error: 'Request failed' },
      { name: 'Open Positions & Orders', status: 'PASS', error: null },
      { name: 'Scanner Slug Compatibility', status: 'PASS', error: null },
      { name: 'Dry-Run Order Sizing', status: 'PASS', error: null },
    ],
  });
  assert.equal(JSON.stringify(response.body).includes(settings.polymarketSecretKey), false);
  assert.equal(JSON.stringify(response.body).includes('999'), false);
  assert.equal(response.headers['Cache-Control'], 'no-store');
});

test('preflight errors redact configured credentials', async () => {
  const { client } = fakeClient();
  client.account.balances = async () => {
    throw new Error(`SDK echoed ${settings.polymarketKeyId} and ${settings.polymarketSecretKey}`);
  };

  const result = await runLivePreflight({
    settings,
    clientFactory: () => client,
    fetchScannerMarkets: async () => [{ slug: 'btc-updown-5m-test' }],
  });

  assert.equal(result.checks[0].status, 'FAIL');
  assert.equal(result.checks[0].error.includes(settings.polymarketKeyId), false);
  assert.equal(result.checks[0].error.includes(settings.polymarketSecretKey), false);
});

test('preflight reports missing credential variable names without values', async () => {
  const { client } = fakeClient();
  const result = await runLivePreflight({
    settings: { ...settings, polymarketKeyId: '', polymarketSecretKey: '' },
    clientFactory: () => client,
    fetchScannerMarkets: async () => [{ slug: 'btc-updown-5m-test' }],
  });

  assert.equal(result.checks[0].status, 'FAIL');
  assert.match(result.checks[0].error, /POLYMARKET_KEY_ID/);
  assert.match(result.checks[0].error, /POLYMARKET_SECRET_KEY/);
});

test('preflight endpoint masks unexpected runner errors', async () => {
  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    set(name, value) {
      this.headers = { ...this.headers, [name]: value };
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  const handler = createLivePreflightHandler({
    runPreflight: async () => {
      throw new Error(settings.polymarketSecretKey);
    },
  });

  await handler({}, response);
  assert.equal(response.statusCode, 500);
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.equal(response.body.summary.status, 'FAIL');
  assert.equal(JSON.stringify(response.body).includes(settings.polymarketSecretKey), false);
});
