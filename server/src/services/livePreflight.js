import { NotFoundError, PolymarketUS } from 'polymarket-us';
import { config } from '../config.js';
import { fetchActiveMarkets } from './marketData.js';
import { calculateStakeUsd } from './paperEngine.js';

const checkNames = [
  'Auth & Balance',
  'Open Positions & Orders',
  'Scanner Slug Compatibility',
  'Dry-Run Order Sizing',
];

const money = (value) => `$${Number(value).toFixed(2)}`;

export function sanitizeLivePreflightError(error, settings = config) {
  let message = error instanceof Error ? error.message : String(error);
  for (const secret of [settings.polymarketKeyId, settings.polymarketSecretKey]) {
    if (secret) message = message.replaceAll(secret, '[redacted]');
  }
  return message.replace(/\s+/g, ' ').slice(0, 240);
}

function roundDownToTick(value, tick) {
  return Number((Math.floor(value / tick + 1e-10) * tick).toFixed(8));
}

function roundUpToTick(value, tick) {
  return Number((Math.ceil(value / tick - 1e-10) * tick).toFixed(8));
}

function isOnIncrement(value, increment) {
  const units = value / increment;
  return Math.abs(units - Math.round(units)) < 1e-8;
}

async function readAllOpenPositions(client) {
  const positions = [];
  const cursors = new Set();
  let cursor;

  do {
    const response = await client.portfolio.positions({
      ...(cursor ? { cursor } : {}),
    });
    if (
      !response ||
      !response.positions ||
      typeof response.positions !== 'object' ||
      (response.eof !== undefined && typeof response.eof !== 'boolean')
    ) {
      throw new Error('Polymarket US returned an invalid positions response');
    }

    for (const [marketSlug, position] of Object.entries(response.positions)) {
      const quantity = Number(position?.netPosition);
      if (!Number.isFinite(quantity)) {
        throw new Error(`Invalid net position for ${marketSlug}`);
      }
      if (quantity !== 0) positions.push({ marketSlug, quantity });
    }

    cursor = response.eof === true ? undefined : response.nextCursor;
    if (response.eof === false && !cursor) {
      throw new Error('Positions response omitted its next cursor');
    }
    if (cursor && cursors.has(cursor)) {
      throw new Error('Positions pagination repeated a cursor');
    }
    if (cursor) cursors.add(cursor);
  } while (cursor);

  return positions;
}

export async function runLivePreflight({
  settings = config,
  clientFactory = (credentials) => new PolymarketUS(credentials),
  fetchScannerMarkets = () => fetchActiveMarkets(true),
} = {}) {
  const reports = [];
  const hasCredentials =
    settings.polymarketKeyId.trim().length > 0 &&
    settings.polymarketSecretKey.trim().length > 0;
  let client;
  let initializationError;
  let availableBalanceUsd = null;
  let matchedOpenMarkets = [];

  try {
    client = clientFactory(
      hasCredentials
        ? {
            keyId: settings.polymarketKeyId,
            secretKey: settings.polymarketSecretKey,
          }
        : undefined,
    );
  } catch (error) {
    initializationError = error;
  }

  const check = async (name, action) => {
    try {
      const detail = await action();
      reports.push({ name, status: 'PASS', error: null, detail });
    } catch (error) {
      reports.push({
        name,
        status: 'FAIL',
        error: sanitizeLivePreflightError(error, settings),
        detail: error?.detail,
      });
    }
  };

  await check('Auth & Balance', async () => {
    const missingCredentials = [];
    if (!settings.polymarketKeyId.trim()) missingCredentials.push('POLYMARKET_KEY_ID');
    if (!settings.polymarketSecretKey.trim()) {
      missingCredentials.push('POLYMARKET_SECRET_KEY');
    }
    if (missingCredentials.length) {
      throw new Error(`Missing required environment variables: ${missingCredentials.join(', ')}`);
    }
    if (initializationError) throw initializationError;

    const response = await client.account.balances();
    const usdBalance = response?.balances?.find(
      (balance) => balance.currency === 'USD',
    );
    availableBalanceUsd = Number(usdBalance?.buyingPower);
    if (!Number.isFinite(availableBalanceUsd) || availableBalanceUsd < 0) {
      throw new Error('Polymarket US returned invalid USD buying power');
    }
    return { availableBalanceUsd };
  });

  await check('Open Positions & Orders', async () => {
    if (!hasCredentials) {
      throw new Error('Authenticated positions and order reads require both API credentials');
    }
    if (initializationError) throw initializationError;

    const positions = await readAllOpenPositions(client);
    const response = await client.orders.list();
    if (!Array.isArray(response?.orders)) {
      throw new Error('Polymarket US returned an invalid open orders response');
    }
    if (response.orders.some((order) => !order?.marketSlug)) {
      throw new Error('An open order response omitted its market slug');
    }
    return {
      positions,
      orders: response.orders.map((order) => ({
        marketSlug: order.marketSlug,
        state: order.state || 'state unavailable',
        id: order.id,
      })),
    };
  });

  await check('Scanner Slug Compatibility', async () => {
    if (initializationError) throw initializationError;
    const scannerMarkets = await fetchScannerMarkets();
    const marketsBySlug = new Map(
      scannerMarkets
        .filter((market) => market.slug)
        .map((market) => [market.slug, market]),
    );
    const scannerSlugs = [...marketsBySlug.keys()];
    if (!scannerSlugs.length) {
      throw new Error('The scanner returned no active market slugs');
    }

    const results = [];
    for (let offset = 0; offset < scannerSlugs.length; offset += 4) {
      const batch = scannerSlugs.slice(offset, offset + 4);
      const batchResults = await Promise.all(
        batch.map(async (slug) => {
          try {
            const response = await client.markets.retrieveBySlug(slug);
            const market = response?.market;
            if (!market || market.slug !== slug) {
              return { slug, kind: 'mismatch', returnedSlug: market?.slug };
            }
            const open = market.active === true && market.closed === false;
            return { slug, kind: 'match', open, market };
          } catch (error) {
            if (error instanceof NotFoundError) return { slug, kind: 'missing' };
            return { slug, kind: 'error', error };
          }
        }),
      );
      results.push(...batchResults);
    }

    matchedOpenMarkets = results
      .filter((result) => result.kind === 'match' && result.open)
      .map((result) => result.market);
    const allCompatible =
      results.length > 0 &&
      results.every((result) => result.kind === 'match' && result.open);
    if (!allCompatible) {
      const incompatibleCount = results.filter(
        (result) => result.kind !== 'match' || !result.open,
      ).length;
      throw Object.assign(
        new Error(
          `${incompatibleCount} of ${results.length} scanner slugs are missing, mismatched, or not active/open`,
        ),
        { detail: { slugResults: results } },
      );
    }
    return {
      matchedSlugs: scannerSlugs,
      slugResults: results,
    };
  });

  await check('Dry-Run Order Sizing', async () => {
    const market = matchedOpenMarkets.find((candidate) => {
      const minimumTradeQty = Number(candidate.minimumTradeQty);
      const priceTick = Number(candidate.orderPriceMinTickSize);
      return (
        Number.isFinite(minimumTradeQty) &&
        minimumTradeQty > 0 &&
        Number.isFinite(priceTick) &&
        priceTick > 0
      );
    });
    if (!market) {
      throw new Error(
        'No matched active market exposed minimumTradeQty and orderPriceMinTickSize',
      );
    }

    const minimumTradeQty = Number(market.minimumTradeQty);
    const priceTick = Number(market.orderPriceMinTickSize);
    const requiredBalanceForMinimumStake =
      settings.minStakeUsd / settings.riskPctPerTrade;
    const usingHypotheticalBalance =
      !Number.isFinite(availableBalanceUsd) ||
      availableBalanceUsd < settings.minStakeUsd;
    const sizingBalanceUsd = usingHypotheticalBalance
      ? Math.max(settings.minStakeUsd, requiredBalanceForMinimumStake)
      : availableBalanceUsd;
    const stakeUsd = calculateStakeUsd(sizingBalanceUsd);
    if (stakeUsd === null) {
      throw new Error('Sizing helper did not produce a valid stake');
    }

    const simulations = [
      { side: 'UP', yesPrice: roundDownToTick(settings.maxEntryOdds, priceTick) },
      {
        side: 'DOWN',
        yesPrice: roundUpToTick(1 - settings.maxEntryOdds, priceTick),
      },
    ];
    const simulatedOrders = [];

    for (const simulation of simulations) {
      const selectedOutcomePrice =
        simulation.side === 'UP'
          ? simulation.yesPrice
          : 1 - simulation.yesPrice;
      if (
        simulation.yesPrice <= 0 ||
        simulation.yesPrice >= 1 ||
        selectedOutcomePrice <= 0 ||
        selectedOutcomePrice > settings.maxEntryOdds + 1e-8 ||
        !isOnIncrement(simulation.yesPrice, priceTick)
      ) {
        throw new Error(`${simulation.side} price is invalid for the market tick/cap`);
      }

      const quantity = Number(
        (
          Math.floor(stakeUsd / selectedOutcomePrice / minimumTradeQty + 1e-10) *
          minimumTradeQty
        ).toFixed(8),
      );
      if (
        quantity < minimumTradeQty ||
        !isOnIncrement(quantity, minimumTradeQty) ||
        quantity * selectedOutcomePrice > stakeUsd + 1e-8
      ) {
        throw new Error(
          `${simulation.side} quantity does not satisfy the minimum, increment, or stake limit`,
        );
      }

      simulatedOrders.push({
        side: simulation.side,
        stakeUsd,
        selectedOutcomePrice,
        yesPrice: simulation.yesPrice,
        quantity,
      });
    }

    return {
      marketSlug: market.slug,
      stakeUsd,
      minimumTradeQty,
      priceTick,
      maxEntryOdds: settings.maxEntryOdds,
      usingHypotheticalBalance,
      buyingPowerUsd: Number.isFinite(availableBalanceUsd)
        ? availableBalanceUsd
        : null,
      simulatedOrders,
      summary: `${market.slug}: ${usingHypotheticalBalance ? 'hypothetical sizing balance' : `buying power ${money(availableBalanceUsd)}`}; ${money(stakeUsd)} stake; minimum quantity ${minimumTradeQty}; price tick ${priceTick}; max odds ${settings.maxEntryOdds}`,
    };
  });

  const passed = reports.filter((report) => report.status === 'PASS').length;
  return {
    summary: {
      status: passed === checkNames.length ? 'PASS' : 'FAIL',
      passed,
      total: checkNames.length,
    },
    checks: reports,
  };
}
