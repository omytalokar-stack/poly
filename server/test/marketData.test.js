import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchActiveMarket,
  fetchBinanceSnapshot,
  fetchMarketOdds,
  getPublicConnectionStates,
  probeClobHealth,
} from '../src/services/marketData.js';

const primary = 'https://data-api.binance.vision';
const fallback = 'https://api.binance.com';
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
  assert.equal(snapshot.candles1m.length, 30);
  assert.equal(snapshot.candles5m.length, 30);
  assert.equal(requestedUrls.filter((url) => url.startsWith(primary)).length, 3);
  assert.equal(requestedUrls.filter((url) => url.startsWith(fallback)).length, 3);
  assert.ok(requestedUrls.every((url) => /\/api\/v3\/(klines|depth)\?/.test(url)));
});

test('Binance 418 and 429 pause future requests and log HTTP status', async (t) => {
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
      requestedUrls.push(String(url));
      return jsonResponse({ error: 'rate limited' }, status);
    };

    await assert.rejects(fetchBinanceSnapshot(), new RegExp(`HTTP ${status}`));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const requestsAtRateLimit = requestedUrls.length;
    assert.ok(requestsAtRateLimit > 0);
    assert.ok(requestedUrls.every((url) => url.startsWith(primary)));
    assert.ok(
      errorLogs.some(
        (line) =>
          line.includes(`${primary.slice('https://'.length)}`) &&
          line.includes(`HTTP ${status}`),
      ),
    );

    await assert.rejects(fetchBinanceSnapshot(), /paused for 120s/);
    assert.equal(requestedUrls.length, requestsAtRateLimit);
    assert.equal(
      getPublicConnectionStates().find((service) => service.id === 'binance').status,
      'degraded',
    );
    timeOffset += 6 * 60 * 1000;
  }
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
