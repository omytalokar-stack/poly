import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchBinanceSnapshot,
  getPublicConnectionStates,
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

test('Binance 429 pauses future requests and leaves health degraded', async (t) => {
  const requestedUrls = [];
  const originalRandom = Math.random;
  Math.random = () => 0;
  globalThis.fetch = async (url) => {
    requestedUrls.push(String(url));
    return jsonResponse({ error: 'rate limited' }, 429);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    Math.random = originalRandom;
  });

  await assert.rejects(fetchBinanceSnapshot(), /HTTP 429/);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const requestsAtRateLimit = requestedUrls.length;
  assert.ok(requestsAtRateLimit > 0);
  assert.ok(requestedUrls.every((url) => url.startsWith(primary)));

  await assert.rejects(fetchBinanceSnapshot(), /paused for \d+s/);
  assert.equal(requestedUrls.length, requestsAtRateLimit);
  assert.equal(
    getPublicConnectionStates().find((service) => service.id === 'binance').status,
    'degraded',
  );
});
