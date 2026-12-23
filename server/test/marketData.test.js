import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchActiveMarkets,
  fetchActiveMarket,
  fetchBinanceSnapshot,
  fetchMarketSnapshots,
  fetchMarketOdds,
  getPublicConnectionStates,
  probeClobHealth,
} from '../src/services/marketData.js';

const primary = 'https://data-api.binance.vision';
const fallback = 'https://api.binance.com';
const bybit = 'https://api.bybit.com';
const originalFetch = globalThis.fetch;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockMarketResponse(url) {
  if (url.includes('/klines')) {
    const candles = Array.from({ length: 30 }, (_, index) => {
      const openTime = index * 60_000;
      return [openTime, '100', '101', '99', '100', '10', openTime + 59_999];
    });
    return jsonResponse(candles);
  }
  return jsonResponse({
    bids: [['100', '2']],
    asks: [['101', '3']],
  });
}

function mockBybitResponse(url) {
  if (url.includes('/v5/market/kline')) {
    const intervalMinutes = Number(new URL(url).searchParams.get('interval'));
    const intervalMs = intervalMinutes * 60_000;
    const latestOpenTime = Math.floor(Date.now() / intervalMs) * intervalMs;
    const list = Array.from({ length: 30 }, (_, index) => {
      const openTime = latestOpenTime - index * intervalMs;
      return [String(openTime), '100', '101', '99', '100', '10', '1000'];
    });
    return jsonResponse({
      retCode: 0,
      retMsg: 'OK',
      result: { category: 'spot', symbol: 'BTCUSDT', list },
    });
  }
  return jsonResponse({
    retCode: 0,
    retMsg: 'OK',
    result: {
      b: [['100', '2']],
      a: [['101', '3']],
    },
  });
}

test('Binance uses data-api first and falls back to api.binance.com on upstream errors', async (t) => {
  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    const address = String(url);
    requestedUrls.push(address);
    if (address.startsWith(primary)) return jsonResponse({ error: 'temporarily unavailable' }, 503);
    return mockMarketResponse(address);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const snapshot = await fetchBinanceSnapshot();
  assert.deepEqual(Object.keys(snapshot).sort(), ['asks', 'bids', 'candles1m', 'candles5m']);
  assert.equal(snapshot.candles1m.length, 30);
  assert.equal(snapshot.candles5m.length, 30);
  assert.equal(requestedUrls.filter((url) => url.startsWith(primary)).length, 3);
  assert.equal(requestedUrls.filter((url) => url.startsWith(fallback)).length, 3);
  assert.ok(requestedUrls.every((url) => /\/api\/v3\/(klines|depth)\?/.test(url)));
});

test('Binance 418 and 429 cooldowns use Bybit data without skipping the snapshot', async (t) => {
  const originalDateNow = Date.now;
  const originalRandom = Math.random;
  const originalConsoleError = console.error;
  const errorLogs = [];
  let timeOffset = 0;
  Date.now = () => originalDateNow() + timeOffset;
  Math.random = () => 0;
  console.error = (...args) => errorLogs.push(args.join(' '));
  t.after(() => {
    globalThis.fetch = originalFetch;
    Math.random = originalRandom;
    Date.now = originalDateNow;
    console.error = originalConsoleError;
  });

  for (const status of [418, 429]) {
    const requestedUrls = [];
    globalThis.fetch = async (url) => {
      const address = String(url);
      requestedUrls.push(address);
      if (address.startsWith(primary)) {
        return jsonResponse({ error: 'rate limited' }, status);
      }
      if (address.startsWith(bybit)) return mockBybitResponse(address);
      throw new Error(`Unexpected request: ${address}`);
    };

    const snapshot = await fetchBinanceSnapshot();
    assert.equal(snapshot.candles1m.length, 30);
    assert.equal(snapshot.candles5m.length, 30);
    assert.deepEqual(snapshot.bids, [[100, 2]]);
    assert.deepEqual(snapshot.asks, [[101, 3]]);
    assert.ok(
      snapshot.candles1m.every(
        (candle, index, candles) => index === 0 || candle.openTime > candles[index - 1].openTime,
      ),
    );
    assert.equal(requestedUrls.filter((url) => url.startsWith(primary)).length, 1);
    assert.equal(requestedUrls.filter((url) => url.startsWith(fallback)).length, 0);
    assert.equal(requestedUrls.filter((url) => url.startsWith(bybit)).length, 3);
    assert.ok(
      errorLogs.some(
        (line) =>
          line.includes(`${primary.slice('https://'.length)}`) &&
          line.includes(`HTTP ${status}`),
      ),
    );
    assert.equal(
      getPublicConnectionStates().find((service) => service.id === 'binance').status,
      'degraded',
    );
    assert.match(
      getPublicConnectionStates().find((service) => service.id === 'binance').note,
      /Bybit public market-data fallback/,
    );

    const requestsBeforeCooldownSnapshot = requestedUrls.length;
    const cooldownSnapshot = await fetchBinanceSnapshot();
    assert.equal(cooldownSnapshot.candles1m.length, 30);
    assert.equal(
      requestedUrls.filter((url) => url.startsWith(primary)).length,
      1,
    );
    assert.equal(
      requestedUrls.filter((url) => url.startsWith(bybit)).length,
      6,
    );
    assert.equal(requestedUrls.length, requestsBeforeCooldownSnapshot + 3);
    timeOffset += 6 * 60 * 1000;
  }
  timeOffset += 10 * 60 * 1000;
});

for (const [label, outcomes, clobTokenIds] of [
  ['arrays', ['Up', 'Down'], ['up-token', 'down-token']],
  ['JSON strings', '["Up","Down"]', '["up-token","down-token"]'],
  ['snake-case fallback', ['Up', 'Down'], []],
]) {
  test(`Gamma resolves UP/DOWN CLOB tokens from ${label}`, async (t) => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    globalThis.fetch = async () =>
      jsonResponse([
        {
          question: 'Bitcoin Up or Down 5m',
          slug: `btc-updown-5m-${Math.floor(Date.now() / 300_000) * 300}`,
          active: true,
          closed: false,
          outcomes,
          clobTokenIds,
          ...(label === 'snake-case fallback'
            ? { clob_token_ids: '["up-token","down-token"]' }
            : {}),
          endDate: expiresAt,
        },
      ]);
    t.after(() => {
      globalThis.fetch = originalFetch;
    });

    const market = await fetchActiveMarket();
    assert.equal(market.upTokenId, 'up-token');
    assert.equal(market.downTokenId, 'down-token');
  });
}

test('Gamma looks up the current round slug before scanning all active markets', async (t) => {
  const requestedUrls = [];
  const currentRoundSlug = `btc-updown-5m-${Math.floor(Date.now() / 300_000) * 300}`;
  globalThis.fetch = async (url) => {
    const address = String(url);
    requestedUrls.push(address);
    if (address.includes('?slug=')) return jsonResponse([]);
    return jsonResponse([
      {
        question: 'Bitcoin Up or Down 5m',
        slug: currentRoundSlug,
        active: true,
        closed: false,
        outcomes: ['Up', 'Down'],
        clobTokenIds: ['up-token', 'down-token'],
        endDate: new Date(Date.now() + 60_000).toISOString(),
      },
    ]);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const market = await fetchActiveMarket();
  assert.equal(market.slug, currentRoundSlug);
  assert.equal(requestedUrls.length, 2);
  assert.ok(requestedUrls[0].includes(`slug=${currentRoundSlug}`));
  assert.ok(requestedUrls[1].includes('active=true&closed=false&limit=200'));
});

test('Gamma reports market-selection counts when an active market has no token pair', async (t) => {
  const originalConsoleError = console.error;
  const errorLogs = [];
  globalThis.fetch = async () =>
    jsonResponse([
      {
        question: 'Bitcoin Up or Down 5m',
        slug: `btc-updown-5m-${Math.floor(Date.now() / 300_000) * 300}`,
        active: true,
        closed: false,
        outcomes: ['Up', 'Down'],
        clobTokenIds: [],
        endDate: new Date(Date.now() + 60_000).toISOString(),
      },
    ]);
  console.error = (...args) => errorLogs.push(args.join(' '));
  t.after(() => {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  });

  await assert.rejects(
    fetchActiveMarket(),
    /records=1, matching=1, active=1, tokenPairs=0, futureEnd=0/,
  );
  assert.ok(errorLogs.some((line) => line.includes('tokenPairs=0')));
});

test('Gamma discovers supported coins across 5m, 15m, and 1h markets', async (t) => {
  const now = Date.now();
  const requestedUrls = [];
  const fixtures = [
    { coin: 'Bitcoin', symbol: 'btc', timeframe: '5m', duration: 5 * 60_000 },
    { coin: 'Ethereum', symbol: 'eth', timeframe: '15m', duration: 15 * 60_000 },
    { coin: 'Solana', symbol: 'sol', timeframe: '1h', duration: 60 * 60_000 },
  ];
  globalThis.fetch = async (url) => {
    const address = String(url);
    requestedUrls.push(address);
    if (!address.includes('/markets?')) throw new Error(`Unexpected request: ${address}`);
    const offset = Number(new URL(address).searchParams.get('offset'));
    if (offset !== 0) return jsonResponse([]);
    return jsonResponse(
      fixtures.map((fixture) => ({
        question: `${fixture.coin} Up or Down ${fixture.timeframe}`,
        slug: `${fixture.symbol}-updown-${fixture.timeframe}-${Math.floor(now / 1000)}`,
        active: true,
        closed: false,
        outcomes: ['Up', 'Down'],
        clobTokenIds: [`${fixture.symbol}-up`, `${fixture.symbol}-down`],
        startDate: new Date(now - 30_000).toISOString(),
        endDate: new Date(now + fixture.duration).toISOString(),
      })),
    );
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const markets = await fetchActiveMarkets(true);
  assert.deepEqual(
    markets.map(({ coin, timeframe }) => `${coin}:${timeframe}`).sort(),
    ['BTC:5m', 'ETH:15m', 'SOL:1h'],
  );
  assert.equal(markets.find((market) => market.coin === 'ETH').upTokenId, 'eth-up');
  assert.ok(requestedUrls.some((url) => url.includes('slug=eth-updown-15m-')));
});

test('market snapshots keep symbols and timeframe candles isolated', async (t) => {
  const originalDateNow = Date.now;
  Date.now = () => originalDateNow() + 10 * 60 * 1000;
  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    const address = String(url);
    requestedUrls.push(address);
    if (address.startsWith(primary)) return mockMarketResponse(address);
    throw new Error(`Unexpected request: ${address}`);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    Date.now = originalDateNow;
  });

  const { snapshots, failures } = await fetchMarketSnapshots([
    { symbol: 'ETHUSDT', timeframe: '15m' },
  ]);
  assert.equal(failures.length, 0);
  const snapshot = snapshots.get('ETHUSDT:15m');
  assert.equal(snapshot.symbol, 'ETHUSDT');
  assert.equal(snapshot.candles1m.length, 30);
  assert.equal(snapshot.candlesByTimeframe['15m'].length, 30);
  assert.ok(requestedUrls.some((url) => url.includes('symbol=ETHUSDT&interval=15m')));
  assert.ok(requestedUrls.every((url) => url.includes('symbol=ETHUSDT')));
});

test('CLOB odds requests set healthy status and aggregate latency', async (t) => {
  globalThis.fetch = async (url) => {
    const address = String(url);
    if (address.includes('/price?')) {
      return jsonResponse({
        price: address.includes('up-token') ? '0.58' : '0.42',
      });
    }
    if (address.includes('/midpoint?')) {
      return jsonResponse({
        mid: address.includes('up-token') ? '0.57' : '0.43',
      });
    }
    return jsonResponse({ spread: '0.02' });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const odds = await fetchMarketOdds({
    upTokenId: 'up-token',
    downTokenId: 'down-token',
  });
  const clob = getPublicConnectionStates().find((service) => service.id === 'clob');
  assert.deepEqual(odds, {
    upCents: 58,
    downCents: 42,
    upMidpointCents: 57,
    downMidpointCents: 43,
    spreadCents: 2,
  });
  assert.equal(clob.status, 'healthy');
  assert.ok(clob.latencyMs >= 0);
  assert.ok(clob.lastSyncAt > 0);
});

test('CLOB health probe marks API healthy independently of market odds', async (t) => {
  let requests = 0;
  globalThis.fetch = async (url) => {
    requests += 1;
    assert.ok(String(url).endsWith('/time'));
    return jsonResponse({ server_time: '1798050000' });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  await probeClobHealth(true);
  await probeClobHealth();
  const clob = getPublicConnectionStates().find((service) => service.id === 'clob');
  assert.equal(requests, 1);
  assert.equal(clob.status, 'healthy');
  assert.ok(clob.lastSyncAt > 0);
});

test('CLOB failures log HTTP status and update degraded health latency', async (t) => {
  const originalConsoleError = console.error;
  const errorLogs = [];
  globalThis.fetch = async () => jsonResponse({ error: 'upstream unavailable' }, 503);
  console.error = (...args) => errorLogs.push(args.join(' '));
  t.after(() => {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  });

  await assert.rejects(
    fetchMarketOdds({ upTokenId: 'up-token', downTokenId: 'down-token' }),
    /HTTP 503/,
  );
  const clob = getPublicConnectionStates().find((service) => service.id === 'clob');
  assert.ok(['degraded', 'offline'].includes(clob.status));
  assert.ok(clob.latencyMs >= 0);
  assert.ok(errorLogs.some((line) => line.includes('HTTP 503')));
  assert.ok(errorLogs.every((line) => !line.includes('up-token')));
});

test('Bybit unsupported symbols are cached and stop repeat REST requests', async (t) => {
  const originalDateNow = Date.now;
  const originalConsoleError = console.error;
  const errorLogs = [];
  let timeOffset = 10 * 60 * 1000;
  let bybitRequests = 0;
  Date.now = () => originalDateNow() + timeOffset;
  globalThis.fetch = async (url) => {
    const address = String(url);
    if (address.startsWith(primary)) return jsonResponse({ error: 'rate limited' }, 418);
    if (address.startsWith(bybit)) {
      bybitRequests += 1;
      return jsonResponse({
        retCode: 10001,
        retMsg: 'Not supported symbols',
      });
    }
    throw new Error(`Unexpected request: ${address}`);
  };
  console.error = (...args) => errorLogs.push(args.join(' '));
  t.after(() => {
    globalThis.fetch = originalFetch;
    Date.now = originalDateNow;
    console.error = originalConsoleError;
  });

  const market = { symbol: 'ZECUSDT', timeframe: '5m' };
  const firstAttempt = await fetchMarketSnapshots([market]);
  const initialBybitRequestCount = bybitRequests;
  const secondAttempt = await fetchMarketSnapshots([market]);

  assert.equal(firstAttempt.failures.length, 1);
  assert.equal(secondAttempt.failures.length, 1);
  assert.equal(initialBybitRequestCount, 3);
  assert.equal(bybitRequests, initialBybitRequestCount);
  assert.equal(
    errorLogs.filter((line) => line.includes('Bybit REST')).length,
    1,
  );
  assert.ok(errorLogs.some((line) => line.includes('retCode 10001')));
});
