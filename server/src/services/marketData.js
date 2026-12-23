import { getCandleBuffer } from './candleBuffer.js';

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
const BYBIT_UNSUPPORTED_SYMBOL_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const CLOB_HEALTH_INTERVAL_MS = 60 * 1000;
const ACTIVE_MARKETS_CACHE_MS = 15 * 1000;
const MARKET_PAGE_SIZE = 100;
const MAX_MARKET_PAGES = 5;
const MAX_SCANNED_MARKETS = 24;
const TIMEFRAMES = {
  '5m': { binance: '5m', bybit: '5', minutes: 5 },
  '15m': { binance: '15m', bybit: '15', minutes: 15 },
  '1h': { binance: '1h', bybit: '60', minutes: 60 },
};
const COINS = [
  { coin: 'BTC', aliases: ['btc', 'bitcoin'], symbol: 'BTCUSDT' },
  { coin: 'ETH', aliases: ['eth', 'ethereum'], symbol: 'ETHUSDT' },
  { coin: 'SOL', aliases: ['sol', 'solana'], symbol: 'SOLUSDT' },
  { coin: 'XRP', aliases: ['xrp', 'ripple'], symbol: 'XRPUSDT' },
  { coin: 'DOGE', aliases: ['doge', 'dogecoin'], symbol: 'DOGEUSDT' },
  { coin: 'BNB', aliases: ['bnb', 'binance coin'], symbol: 'BNBUSDT' },
  { coin: 'ZEC', aliases: ['zec', 'zcash'], symbol: 'ZECUSDT' },
  { coin: 'HYPE', aliases: ['hype', 'hyperliquid'], symbol: 'HYPEUSDT' },
];
let binanceCooldownUntil = 0;
let lastClobHealthProbeAt = 0;
let clobHealthProbePromise = null;
let lastGammaSelectionFailure = null;
let lastBinanceFallbackReason = null;
let activeMarketsCache = null;
const bybitUnsupportedSymbols = new Map();

const services = new Map([
  ['binance', { status: 'offline', latencyMs: 0, lastSyncAt: 0 }],
  ['gamma', { status: 'offline', latencyMs: 0, lastSyncAt: 0 }],
  ['clob', { status: 'offline', latencyMs: 0, lastSyncAt: 0 }],
]);

const defaultHealthDetails = {
  binance: {
    name: 'Binance Public API',
    endpoint: 'data-api.binance.vision → api.binance.com',
    note: 'Spot klines and order book',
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

function epochMilliseconds(value) {
  const parsed = typeof value === 'number' ? value : new Date(value).getTime();
  if (!Number.isFinite(parsed)) return 0;
  return parsed > 0 && parsed < 1e12 ? parsed * 1000 : parsed;
}

function coinForMarket(identity) {
  const normalized = identity.toLowerCase();
  return COINS.find(({ aliases }) =>
    aliases.some((alias) => {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`, 'i').test(normalized);
    }),
  );
}

function timeframeForMarket(identity) {
  const normalized = identity.toLowerCase();
  if (/(^|[^a-z0-9])(?:5m|5[- ]?minutes?)([^a-z0-9]|$)/.test(normalized)) return '5m';
  if (/(^|[^a-z0-9])(?:15m|15[- ]?minutes?)([^a-z0-9]|$)/.test(normalized)) return '15m';
  if (/(^|[^a-z0-9])(?:1h|1[- ]?hours?)([^a-z0-9]|$)/.test(normalized)) return '1h';
  return null;
}

function flattenMarkets(payload) {
  const markets = [];
  for (const item of Array.isArray(payload) ? payload : []) {
    if (Array.isArray(item.markets)) markets.push(...item.markets);
    if (item.question || item.slug) markets.push(item);
  }
  return markets;
}

function selectMarkets(payload) {
  const markets = flattenMarkets(payload);
  const now = Date.now();
  const diagnostics = {
    records: markets.length,
    matchingMarkets: 0,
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
      const coin = coinForMarket(identity);
      const timeframe = timeframeForMarket(identity);
      const upDownMarket =
        /up\s*(?:or|\/)\s*down|updown/i.test(identity) &&
        Boolean(coin && timeframe);
      if (!upDownMarket) return null;
      diagnostics.matchingMarkets += 1;
      if (coin.coin === 'BTC' && timeframe === '5m') {
        diagnostics.matchingFiveMinute += 1;
      }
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
      const endAt = epochMilliseconds(market.endDate || market.endDateIso || 0);
      const roundStartAt = epochMilliseconds(market.startDate || market.startDateIso || 0);
      if (!Number.isFinite(endAt) || endAt <= now) return null;
      diagnostics.withFutureEnd += 1;
      const durationMs = TIMEFRAMES[timeframe].minutes * 60 * 1000;
      const startsAt = Number.isFinite(roundStartAt) && roundStartAt > 0
        ? roundStartAt
        : endAt - durationMs;

      return {
        slug: slug || `${coin.coin.toLowerCase()}-updown-${timeframe}-${Math.floor(startsAt / 1000)}`,
        question: question || `${coin.coin} Up or Down ${timeframe}`,
        coin: coin.coin,
        symbol: coin.symbol,
        timeframe,
        upTokenId,
        downTokenId,
        startsAt,
        endsAt: endAt,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.endsAt - b.endsAt || a.coin.localeCompare(b.coin));

  const unique = new Map();
  for (const market of candidates) {
    if (!unique.has(market.slug)) unique.set(market.slug, market);
  }

  return { markets: [...unique.values()], diagnostics };
}

function selectFiveMinuteMarket(payload) {
  const { markets, diagnostics } = selectMarkets(payload);
  return {
    market: markets.find((market) => market.coin === 'BTC' && market.timeframe === '5m') || null,
    diagnostics,
  };
}

function createSnapshot(symbol, candleRowsByInterval, depth) {
  if (!Array.isArray(candleRowsByInterval['1m'])) {
    throw new Error('Market data provider returned an invalid kline response.');
  }

  const bids = Array.isArray(depth.bids) ? depth.bids.slice(0, 20) : [];
  const asks = Array.isArray(depth.asks) ? depth.asks.slice(0, 20) : [];
  if (!bids.length || !asks.length) {
    throw new Error('Market data provider returned an empty order book.');
  }
  const candlesByInterval = Object.fromEntries(
    Object.entries(candleRowsByInterval).map(([interval, rows]) => {
      if (!Array.isArray(rows)) {
        throw new Error(`Market data provider returned invalid ${interval} candles.`);
      }
      return [interval, getCandleBuffer(symbol, interval).append(rows)];
    }),
  );
  return {
    symbol,
    candles1m: candlesByInterval['1m'],
    candlesByTimeframe: {
      '5m': candlesByInterval['5m'] || [],
      '15m': candlesByInterval['15m'] || [],
      '1h': candlesByInterval['1h'] || [],
    },
    candles5m: candlesByInterval['5m'] || [],
    bids: bids.map(([price, quantity]) => [Number(price), Number(quantity)]),
    asks: asks.map(([price, quantity]) => [Number(price), Number(quantity)]),
  };
}

async function fetchBinanceSnapshotPrimary(symbol, timeframes) {
  const intervals = [...new Set(['1m', ...timeframes.map((timeframe) => TIMEFRAMES[timeframe].binance)])];
  const candleRows = {};
  for (const interval of intervals) {
    candleRows[interval] = await requestBinance(
      `/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=30`,
    );
  }
  const depth = await requestBinance(`/api/v3/depth?symbol=${encodeURIComponent(symbol)}&limit=20`);
  return createSnapshot(symbol, candleRows, depth);
}

function getBybitUnsupportedError(symbol) {
  const key = symbol.toUpperCase();
  const expiresAt = bybitUnsupportedSymbols.get(key);
  if (!expiresAt) return null;
  if (expiresAt <= Date.now()) {
    bybitUnsupportedSymbols.delete(key);
    return null;
  }
  const error = new Error(`Bybit does not support ${key} (retCode 10001)`);
  error.unsupportedSymbol = key;
  error.cachedUnsupported = true;
  return error;
}

async function fetchBybitResult(path, symbol) {
  if (symbol) {
    const cachedError = getBybitUnsupportedError(symbol);
    if (cachedError) throw cachedError;
  }

  try {
    const response = await fetchJson(`${BYBIT}${path}`);
    if (response?.retCode !== 0 || !response.result) {
      const error = new Error(
        `Bybit returned retCode ${response?.retCode ?? 'missing'}: ${response?.retMsg || 'invalid response'}`,
      );
      error.providerCode = response?.retCode;
      if (response?.retCode === 10001 && symbol) {
        const key = symbol.toUpperCase();
        const alreadyCached = Boolean(getBybitUnsupportedError(key));
        bybitUnsupportedSymbols.set(
          key,
          Date.now() + BYBIT_UNSUPPORTED_SYMBOL_COOLDOWN_MS,
        );
        error.unsupportedSymbol = key;
        error.cachedUnsupported = alreadyCached;
      }
      throw error;
    }
    return response.result;
  } catch (error) {
    if (!error.unsupportedSymbol || !error.cachedUnsupported) {
      logRequestFailure(`Bybit REST ${path}`, error);
    }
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

async function fetchBybitSnapshot(symbol, timeframes) {
  const cachedError = getBybitUnsupportedError(symbol);
  if (cachedError) throw cachedError;
  const intervals = [...new Set([1, ...timeframes.map((timeframe) => TIMEFRAMES[timeframe].minutes)])];
  const [klineResults, orderbook] = await Promise.all([
    Promise.all(
      intervals.map((minutes) =>
        fetchBybitResult(
          `/v5/market/kline?category=spot&symbol=${encodeURIComponent(symbol)}&interval=${minutes}&limit=30`,
          symbol,
        ),
      ),
    ),
    fetchBybitResult(
      `/v5/market/orderbook?category=spot&symbol=${encodeURIComponent(symbol)}&limit=20`,
      symbol,
    ),
  ]);
  const candleRows = Object.fromEntries(
    intervals.map((minutes, index) => [
      minutes === 60 ? '1h' : `${minutes}m`,
      normalizeBybitKlines(klineResults[index], minutes),
    ]),
  );
  return createSnapshot(symbol, candleRows, {
    bids: orderbook.b,
    asks: orderbook.a,
  });
}

async function fetchMarketDataBundle(symbol, timeframes) {
  try {
    const snapshot = await fetchBinanceSnapshotPrimary(symbol, timeframes);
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
      return await fetchBybitSnapshot(symbol, timeframes);
    } catch (bybitError) {
      if (!bybitError.unsupportedSymbol) {
        console.error(
          `[market-data] Binance and Bybit snapshots unavailable: ${binanceError.message}; ${bybitError.message}`,
        );
      }
      const error = new Error(
        `Binance failed (${binanceError.message}); Bybit fallback failed (${bybitError.message})`,
        { cause: bybitError },
      );
      if (bybitError.unsupportedSymbol) {
        error.unsupportedSymbol = bybitError.unsupportedSymbol;
        error.cachedUnsupported = true;
      }
      throw error;
    }
  }
}

export async function fetchBinanceSnapshot() {
  const snapshot = await fetchMarketDataBundle('BTCUSDT', ['5m']);
  return {
    candles1m: snapshot.candles1m,
    candles5m: snapshot.candlesByTimeframe['5m'],
    bids: snapshot.bids,
    asks: snapshot.asks,
  };
}

export async function fetchMarketSnapshots(markets) {
  const groups = new Map();
  for (const market of markets) {
    if (!market?.symbol || !TIMEFRAMES[market.timeframe]) continue;
    const timeframes = groups.get(market.symbol) || new Set();
    timeframes.add(market.timeframe);
    groups.set(market.symbol, timeframes);
  }

  const snapshots = new Map();
  const results = await Promise.allSettled(
    [...groups].map(async ([symbol, timeframeSet]) => {
      const bundle = await fetchMarketDataBundle(symbol, [...timeframeSet]);
      return { symbol, bundle };
    }),
  );
  for (const result of results) {
    if (result.status !== 'fulfilled') continue;
    const { symbol, bundle } = result.value;
    for (const timeframe of groups.get(symbol)) {
      snapshots.set(`${symbol}:${timeframe}`, bundle);
    }
  }
  return {
    snapshots,
    failures: results
      .filter((result) => result.status === 'rejected')
      .map((result) => result.reason),
  };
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

export async function fetchActiveMarkets(force = false) {
  if (
    !force &&
    activeMarketsCache &&
    Date.now() - activeMarketsCache.fetchedAt < ACTIVE_MARKETS_CACHE_MS
  ) {
    return activeMarketsCache.markets;
  }

  const now = Date.now();
  const targetedMarkets = [];
  const targetedResults = await Promise.allSettled(
    COINS.flatMap((coin) =>
      Object.entries(TIMEFRAMES).map(([timeframe, details]) => {
        const durationMs = details.minutes * 60 * 1000;
        const roundStartSeconds =
          Math.floor(now / durationMs) * (durationMs / 1000);
        const slug = `${coin.coin.toLowerCase()}-updown-${timeframe}-${roundStartSeconds}`;
        return trackedRequest(
          'gamma',
          `${GAMMA}/markets?slug=${encodeURIComponent(slug)}&active=true&closed=false&limit=5`,
        );
      }),
    ),
  );
  targetedMarkets.push(
    ...targetedResults
      .filter((result) => result.status === 'fulfilled')
      .flatMap((result) => result.value),
  );
  let selectedMarkets = selectMarkets(targetedMarkets).markets;
  const allMarketRecords = [...targetedMarkets];

  if (selectedMarkets.length < MAX_SCANNED_MARKETS) {
    const pages = await Promise.allSettled(
      Array.from({ length: MAX_MARKET_PAGES }, (_, page) =>
        trackedRequest(
          'gamma',
          `${GAMMA}/markets?active=true&closed=false&limit=${MARKET_PAGE_SIZE}&offset=${page * MARKET_PAGE_SIZE}`,
        ),
      ),
    );
    const payloads = pages
      .filter((result) => result.status === 'fulfilled')
      .flatMap((result) => result.value);
    if (
      !payloads.length &&
      !selectedMarkets.length &&
      pages.every((result) => result.status === 'rejected')
    ) {
      const failure =
        pages.find((result) => result.status === 'rejected')?.reason ||
        targetedResults.find((result) => result.status === 'rejected')?.reason;
      throw new Error(`Unable to discover active Polymarket markets: ${failure?.message || 'empty response'}`);
    }
    allMarketRecords.push(...payloads);
    selectedMarkets = selectMarkets(allMarketRecords).markets;
  }

  const activeMarkets = selectedMarkets.slice(0, MAX_SCANNED_MARKETS);
  if (!activeMarkets.length) {
    const diagnostics = selectMarkets(allMarketRecords).diagnostics;
    const message =
      `No supported active crypto Up or Down markets found ` +
      `(records=${diagnostics.records}, matching=${diagnostics.matchingMarkets}, ` +
      `active=${diagnostics.active}, tokenPairs=${diagnostics.withTokenPair}, ` +
      `futureEnd=${diagnostics.withFutureEnd}).`;
    if (message !== lastGammaSelectionFailure) {
      console.warn(`[market-data] ${message}`);
      lastGammaSelectionFailure = message;
    }
  } else {
    lastGammaSelectionFailure = null;
  }
  activeMarketsCache = { fetchedAt: Date.now(), markets: activeMarkets };
  return activeMarkets;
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
