import { candles1m, candles5m } from './candleBuffer.js';

const BINANCE_BASES = [
  'https://data-api.binance.vision',
  'https://api.binance.com',
];
const BYBIT = 'https://api.bybit.com';
const GAMMA = 'https://gamma-api.polymarket.com';
const CLOB = 'https://clob.polymarket.com';
const REQUEST_TIMEOUT_MS = 8000;
const BINANCE_COOLDOWN_MIN_MS = 2 * 60 * 1000;
const BINANCE_COOLDOWN_MAX_MS = 5 * 60 * 1000;
const CLOB_HEALTH_INTERVAL_MS = 60 * 1000;
let binanceCooldownUntil = 0;
let lastClobHealthProbeAt = 0;
let clobHealthProbePromise = null;
let lastGammaSelectionFailure = null;
let lastBinanceFallbackReason = null;

const services = new Map([
  ['binance', { status: 'offline', latencyMs: 0, lastSyncAt: 0 }],
  ['gamma', { status: 'offline', latencyMs: 0, lastSyncAt: 0 }],
  ['clob', { status: 'offline', latencyMs: 0, lastSyncAt: 0 }],
]);

const defaultHealthDetails = {
  binance: {
    name: 'Binance Public API',
    endpoint: 'data-api.binance.vision → api.binance.com',
    note: 'BTCUSDT klines and order book',
  },
  gamma: {
    name: 'Polymarket Gamma API',
    endpoint: 'gamma-api.polymarket.com',
    note: 'Active market discovery',
  },
  clob: {
    name: 'Polymarket CLOB API',
    endpoint: 'clob.polymarket.com',
    note: 'Outcome prices and spread',
  },
};

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'money-btc5m-dashboard/1.0' },
    });
    if (!response.ok) {
      const error = new Error(`Upstream returned HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function failureKind(error) {
  if (Number.isInteger(error?.status)) return `HTTP ${error.status}`;
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') return 'timeout';
  return 'network/response error';
}

function logRequestFailure(serviceName, error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[market-data] ${serviceName} failed (${failureKind(error)}): ${message}`);
}

function markServiceHealthy(serviceId, latencyMs) {
  services.set(serviceId, {
    status: 'healthy',
    latencyMs,
    lastSyncAt: Date.now(),
  });
}

function markServiceFailure(serviceId, latencyMs, error) {
  const previous = services.get(serviceId);
  services.set(serviceId, {
    status: previous?.lastSyncAt ? 'degraded' : 'offline',
    latencyMs,
    lastSyncAt: previous?.lastSyncAt || 0,
    note: error instanceof Error ? error.message : String(error),
  });
}

function updateBinanceStatus(status, latencyMs, note, lastSyncAt) {
  const previous = services.get('binance');
  services.set('binance', {
    status,
    latencyMs,
    lastSyncAt: lastSyncAt ?? previous?.lastSyncAt ?? 0,
    note,
  });
}

function createCooldownError() {
  const remainingMs = Math.max(0, binanceCooldownUntil - Date.now());
  const error = new Error(
    `Binance REST calls paused for ${Math.ceil(remainingMs / 1000)}s after a rate limit`,
  );
  error.status = 429;
  error.cooldown = true;
  return error;
}

async function requestBinance(path) {
  if (Date.now() < binanceCooldownUntil) {
    updateBinanceStatus(
      'degraded',
      services.get('binance')?.latencyMs || 0,
      'Rate limited; Binance REST calls are cooling down',
    );
    throw createCooldownError();
  }

  let lastError;
  for (let index = 0; index < BINANCE_BASES.length; index += 1) {
    const startedAt = Date.now();
    try {
      const result = await fetchJson(`${BINANCE_BASES[index]}${path}`);
      if (Date.now() >= binanceCooldownUntil) {
        updateBinanceStatus(
          'healthy',
          Date.now() - startedAt,
          index === 0 ? 'BTCUSDT klines and order book' : 'Connected through fallback host',
          Date.now(),
        );
      }
      return result;
    } catch (error) {
      lastError = error;
      logRequestFailure(`Binance REST ${new URL(BINANCE_BASES[index]).host}${path}`, error);
      if (error.status === 418 || error.status === 429) {
        const now = Date.now();
        if (now >= binanceCooldownUntil) {
          const cooldownMs = Math.floor(
            BINANCE_COOLDOWN_MIN_MS +
              Math.random() * (BINANCE_COOLDOWN_MAX_MS - BINANCE_COOLDOWN_MIN_MS + 1),
          );
          binanceCooldownUntil = now + cooldownMs;
        }
        updateBinanceStatus(
          'degraded',
          Date.now() - startedAt,
          `Rate limited (HTTP ${error.status}); Binance REST calls are cooling down`,
        );
        throw error;
      }

      const canUseFallback =
        index === 0 && (!Number.isInteger(error.status) || error.status >= 500);
      if (!canUseFallback) {
        const previous = services.get('binance');
        updateBinanceStatus(
          previous?.lastSyncAt ? 'degraded' : 'offline',
          Date.now() - startedAt,
          error.message,
        );
        throw error;
      }
    }
  }

  const previous = services.get('binance');
  updateBinanceStatus(
    previous?.lastSyncAt ? 'degraded' : 'offline',
    previous?.latencyMs || 0,
    lastError?.message || 'Binance hosts are unavailable',
  );
  throw lastError || new Error('Binance hosts are unavailable.');
}

async function trackedRequest(serviceId, url) {
  const startedAt = Date.now();
  try {
    const data = await fetchJson(url);
    markServiceHealthy(serviceId, Date.now() - startedAt);
    return data;
  } catch (error) {
    logRequestFailure(defaultHealthDetails[serviceId].name, error);
    markServiceFailure(serviceId, Date.now() - startedAt, error);
    throw new Error(`${defaultHealthDetails[serviceId].name}: ${error.message}`, {
      cause: error,
    });
  }
}

function parseArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed;
    if (typeof parsed === 'string') {
      const nested = JSON.parse(parsed);
      return Array.isArray(nested) ? nested : [];
    }
    return [];
  } catch {
    return [];
  }
}

function selectFiveMinuteMarket(payload) {
  const markets = [];
  for (const item of Array.isArray(payload) ? payload : []) {
    if (Array.isArray(item.markets)) markets.push(...item.markets);
    if (item.question || item.slug) markets.push(item);
  }

  const now = Date.now();
  const diagnostics = {
    records: markets.length,
    matchingFiveMinute: 0,
    active: 0,
    withTokenPair: 0,
    withFutureEnd: 0,
  };
  const candidates = markets
    .map((market) => {
      const question = String(market.question || market.title || '');
      const slug = String(market.slug || '');
      const identity = `${question} ${slug}`;
      const fiveMinuteBitcoin =
        /btc.*up.*down.*5m|bitcoin.*up.*down.*5m|up.*or.*down.*5m/i.test(identity) ||
        /btc-updown-5m-\d+/i.test(slug);
      if (!fiveMinuteBitcoin) return null;
      diagnostics.matchingFiveMinute += 1;
      if (market.closed === true || market.active === false) return null;
      diagnostics.active += 1;

      const outcomes = parseArray(market.outcomes);
      const camelCaseTokenIds = parseArray(market.clobTokenIds);
      const tokenIds = camelCaseTokenIds.length
        ? camelCaseTokenIds
        : parseArray(market.clob_token_ids);
      const tokens = Array.isArray(market.tokens) ? market.tokens : [];
      let upTokenId = '';
      let downTokenId = '';

      outcomes.forEach((outcome, index) => {
        const label = String(outcome).toLowerCase();
        if (label === 'up' || label.includes('up')) upTokenId = String(tokenIds[index] || '');
        if (label === 'down' || label.includes('down')) downTokenId = String(tokenIds[index] || '');
      });
      for (const token of tokens) {
        const label = String(token.outcome || token.name || '').toLowerCase();
        if (label === 'up') upTokenId = String(token.token_id || token.tokenId || '');
        if (label === 'down') downTokenId = String(token.token_id || token.tokenId || '');
      }

      if (!upTokenId || !downTokenId) return null;
      diagnostics.withTokenPair += 1;
      const endAt = new Date(market.endDate || market.endDateIso || 0).getTime();
      const roundStartAt = new Date(market.startDate || market.startDateIso || 0).getTime();
      if (!Number.isFinite(endAt) || endAt <= now) return null;
      diagnostics.withFutureEnd += 1;
      const startsAt = Number.isFinite(roundStartAt) && roundStartAt > 0
        ? roundStartAt
        : endAt - 5 * 60 * 1000;

      return {
        slug: slug || `btc-updown-5m-${Math.floor(startsAt / 1000)}`,
        question: question || 'BTC Up or Down 5m',
        upTokenId,
        downTokenId,
        startsAt,
        endsAt: endAt,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.endsAt - b.endsAt);

  return { market: candidates[0] || null, diagnostics };
}

function createSnapshot(oneMinute, fiveMinute, depth) {
  if (!Array.isArray(oneMinute) || !Array.isArray(fiveMinute)) {
    throw new Error('Market data provider returned an invalid kline response.');
  }

  const bids = Array.isArray(depth.bids) ? depth.bids.slice(0, 20) : [];
  const asks = Array.isArray(depth.asks) ? depth.asks.slice(0, 20) : [];
  if (!bids.length || !asks.length) {
    throw new Error('Market data provider returned an empty order book.');
  }
  return {
    candles1m: candles1m.append(oneMinute),
    candles5m: candles5m.append(fiveMinute),
    bids: bids.map(([price, quantity]) => [Number(price), Number(quantity)]),
    asks: asks.map(([price, quantity]) => [Number(price), Number(quantity)]),
  };
}

async function fetchBinanceSnapshotPrimary() {
  const oneMinute = await requestBinance(
    '/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=30',
  );
  const fiveMinute = await requestBinance(
    '/api/v3/klines?symbol=BTCUSDT&interval=5m&limit=30',
  );
  const depth = await requestBinance('/api/v3/depth?symbol=BTCUSDT&limit=20');
  return createSnapshot(oneMinute, fiveMinute, depth);
}

async function fetchBybitResult(path) {
  try {
    const response = await fetchJson(`${BYBIT}${path}`);
    if (response?.retCode !== 0 || !response.result) {
      const error = new Error(
        `Bybit returned retCode ${response?.retCode ?? 'missing'}: ${response?.retMsg || 'invalid response'}`,
      );
      error.providerCode = response?.retCode;
      throw error;
    }
    return response.result;
  } catch (error) {
    logRequestFailure(`Bybit REST ${path}`, error);
    throw error;
  }
}

function normalizeBybitKlines(result, intervalMinutes) {
  if (!Array.isArray(result?.list) || !result.list.length) {
    throw new Error('Bybit returned an empty kline list.');
  }

  return result.list
    .map((row) => {
      if (!Array.isArray(row) || row.length < 6) {
        throw new Error('Bybit returned a malformed kline row.');
      }
      const openTime = Number(row[0]);
      const values = row.slice(1, 6).map(Number);
      if (!Number.isFinite(openTime) || values.some((value) => !Number.isFinite(value))) {
        throw new Error('Bybit returned non-numeric kline values.');
      }
      return [
        openTime,
        ...row.slice(1, 6),
        openTime + intervalMinutes * 60 * 1000 - 1,
      ];
    })
    .sort((a, b) => a[0] - b[0]);
}

async function fetchBybitSnapshot() {
  const [oneMinuteResult, fiveMinuteResult, orderbook] = await Promise.all([
    fetchBybitResult('/v5/market/kline?category=spot&symbol=BTCUSDT&interval=1&limit=30'),
    fetchBybitResult('/v5/market/kline?category=spot&symbol=BTCUSDT&interval=5&limit=30'),
    fetchBybitResult('/v5/market/orderbook?category=spot&symbol=BTCUSDT&limit=20'),
  ]);
  const oneMinute = normalizeBybitKlines(oneMinuteResult, 1);
  const fiveMinute = normalizeBybitKlines(fiveMinuteResult, 5);
  return createSnapshot(oneMinute, fiveMinute, {
    bids: orderbook.b,
    asks: orderbook.a,
  });
}

export async function fetchBinanceSnapshot() {
  try {
    const snapshot = await fetchBinanceSnapshotPrimary();
    lastBinanceFallbackReason = null;
    return snapshot;
  } catch (binanceError) {
    const reason = binanceError.cooldown
      ? 'cooldown'
      : Number.isInteger(binanceError.status)
        ? `HTTP ${binanceError.status}`
        : failureKind(binanceError);
    const previous = services.get('binance');
    updateBinanceStatus(
      'degraded',
      previous?.latencyMs || 0,
      `Binance ${reason}; using Bybit public market-data fallback`,
      previous?.lastSyncAt || 0,
    );
    if (reason !== lastBinanceFallbackReason) {
      console.warn(
        `[market-data] Binance snapshot unavailable (${reason}); switching to Bybit public fallback`,
      );
      lastBinanceFallbackReason = reason;
    }

    try {
      return await fetchBybitSnapshot();
    } catch (bybitError) {
      console.error(
        `[market-data] Binance and Bybit snapshots unavailable: ${binanceError.message}; ${bybitError.message}`,
      );
      throw new Error(
        `Binance failed (${binanceError.message}); Bybit fallback failed (${bybitError.message})`,
        { cause: bybitError },
      );
    }
  }
}

export async function fetchActiveMarket() {
  const roundStartSeconds = Math.floor(Date.now() / (5 * 60 * 1000)) * 300;
  const currentRoundSlug = `btc-updown-5m-${roundStartSeconds}`;
  let targetedLookupError = null;
  let market = null;

  try {
    const targetedMarkets = await trackedRequest(
      'gamma',
      `${GAMMA}/markets?slug=${encodeURIComponent(currentRoundSlug)}&active=true&closed=false&limit=5`,
    );
    market = selectFiveMinuteMarket(targetedMarkets).market;
  } catch (error) {
    targetedLookupError = error;
  }
  if (market) {
    lastGammaSelectionFailure = null;
    return market;
  }

  const markets = await trackedRequest(
    'gamma',
    `${GAMMA}/markets?active=true&closed=false&limit=200`,
  );
  const { market: scannedMarket, diagnostics } = selectFiveMinuteMarket(markets);
  market = scannedMarket;
  if (!market) {
    const message =
      'No usable active BTC Up or Down 5-minute Gamma market was found ' +
      `(currentSlug=${currentRoundSlug}, targetedLookup=${targetedLookupError ? 'failed' : 'no match'}, ` +
      `records=${diagnostics.records}, matching=${diagnostics.matchingFiveMinute}, ` +
      `active=${diagnostics.active}, tokenPairs=${diagnostics.withTokenPair}, ` +
      `futureEnd=${diagnostics.withFutureEnd}` +
      `${targetedLookupError ? `, lookupError=${targetedLookupError.message}` : ''}).`;
    if (message !== lastGammaSelectionFailure) {
      console.error(`[market-data] ${message}`);
      lastGammaSelectionFailure = message;
    }
    throw new Error(message);
  }
  lastGammaSelectionFailure = null;
  return market;
}

async function fetchClobNumber(path, key) {
  const result = await fetchJson(`${CLOB}${path}`);
  const rawValue = result?.[key];
  const value = Number(rawValue);
  if (rawValue === null || rawValue === undefined || rawValue === '' || !Number.isFinite(value)) {
    throw new Error(`CLOB returned an invalid ${key} value.`);
  }
  return value;
}

export async function fetchMarketOdds(market) {
  const up = encodeURIComponent(market.upTokenId);
  const down = encodeURIComponent(market.downTokenId);
  const requests = [
    ['CLOB /price (UP)', () => fetchClobNumber(`/price?token_id=${up}&side=BUY`, 'price')],
    ['CLOB /price (DOWN)', () => fetchClobNumber(`/price?token_id=${down}&side=BUY`, 'price')],
    ['CLOB /midpoint (UP)', () => fetchClobNumber(`/midpoint?token_id=${up}`, 'mid')],
    ['CLOB /midpoint (DOWN)', () => fetchClobNumber(`/midpoint?token_id=${down}`, 'mid')],
    ['CLOB /spread', () => fetchClobNumber(`/spread?token_id=${up}`, 'spread')],
  ];
  const startedAt = Date.now();
  const results = await Promise.allSettled(requests.map(([, request]) => request()));
  const failures = results
    .map((result, index) => ({ result, endpoint: requests[index][0] }))
    .filter(({ result }) => result.status === 'rejected');

  if (failures.length) {
    for (const { endpoint, result } of failures) {
      logRequestFailure(`Polymarket ${endpoint}`, result.reason);
    }
    const error = failures[0].result.reason;
    markServiceFailure('clob', Date.now() - startedAt, error);
    throw new Error(`Polymarket CLOB API: ${error.message}`, { cause: error });
  }

  markServiceHealthy('clob', Date.now() - startedAt);
  const [upPrice, downPrice, upMid, downMid, spread] = results.map(
    (result) => result.value,
  );
  return {
    upCents: Math.round(upPrice * 100),
    downCents: Math.round(downPrice * 100),
    upMidpointCents: Math.round(upMid * 100),
    downMidpointCents: Math.round(downMid * 100),
    spreadCents: Math.round(spread * 100),
  };
}

export function probeClobHealth(force = false) {
  if (clobHealthProbePromise) return clobHealthProbePromise;
  if (!force && Date.now() - lastClobHealthProbeAt < CLOB_HEALTH_INTERVAL_MS) {
    return Promise.resolve();
  }

  lastClobHealthProbeAt = Date.now();
  clobHealthProbePromise = trackedRequest('clob', `${CLOB}/time`)
    .then(() => undefined)
    .finally(() => {
      clobHealthProbePromise = null;
    });
  return clobHealthProbePromise;
}

export async function testPublicConnections() {
  const checks = await Promise.allSettled([
    requestBinance('/api/v3/time'),
    trackedRequest('gamma', `${GAMMA}/markets?limit=1`),
    probeClobHealth(true),
  ]);
  return checks.map((result, index) => ({
    id: ['binance', 'gamma', 'clob'][index],
    ok: result.status === 'fulfilled',
  }));
}

export function getPublicConnectionStates() {
  return ['binance', 'gamma', 'clob'].map((id) => {
    const details = defaultHealthDetails[id];
    const state = services.get(id);
    return {
      id,
      ...details,
      status: state?.status || 'offline',
      latencyMs: state?.latencyMs || 0,
      lastSyncAt: state?.lastSyncAt || 0,
      note: state?.note || details.note,
    };
  });
}
