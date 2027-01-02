import { NotFoundError, PolymarketUS } from 'polymarket-us';
import { config } from '../src/config.js';
import { fetchActiveMarkets } from '../src/services/marketData.js';
import { calculateStakeUsd } from '../src/services/paperEngine.js';

const reports = [];
let client;
let availableBalanceUsd = null;
let matchedOpenMarkets = [];
let hasCredentials = false;

function money(value) {
  return `$${Number(value).toFixed(2)}`;
}

function safeErrorMessage(error) {
  let message = error instanceof Error ? error.message : String(error);
  for (const secret of [config.polymarketKeyId, config.polymarketSecretKey]) {
    if (secret) message = message.replaceAll(secret, '[redacted]');
  }
  return message.replace(/\s+/g, ' ').slice(0, 240);
}

async function check(name, action) {
  try {
    const detail = await action();
    reports.push({ name, passed: true });
    console.log(`[PASS] ${name}: ${detail}`);
    return { passed: true };
  } catch (error) {
    const message = safeErrorMessage(error);
    reports.push({ name, passed: false });
    console.error(`[FAIL] ${name}: ${message}`);
    return { passed: false };
  }
}

async function readAllOpenPositions() {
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
      throw new Error('Invalid Polymarket US positions response');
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

async function lookupScannerMarkets() {
  const scannerMarkets = await fetchActiveMarkets(true);
  const marketsBySlug = new Map(
    scannerMarkets.filter((market) => market.slug).map((market) => [market.slug, market]),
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

  for (const result of results) {
    if (result.kind === 'match') {
      console.log(
        `  MATCH ${result.slug}${result.open ? ' (active/open)' : ' (found, but not active/open)'}`,
      );
    } else if (result.kind === 'mismatch') {
      console.log(
        `  MISMATCH ${result.slug} (Polymarket US returned ${result.returnedSlug || 'no slug'})`,
      );
    } else if (result.kind === 'missing') {
      console.log(`  MISSING ${result.slug} (not found on Polymarket US)`);
    } else {
      console.log(`  LOOKUP ERROR ${result.slug}: ${safeErrorMessage(result.error)}`);
    }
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
    throw new Error(
      `${incompatibleCount} of ${results.length} scanner slugs are missing, mismatched, or not active/open`,
    );
  }

  return `${results.length} active scanner slugs matched active/open Polymarket US markets`;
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

async function validateDryRunSizing() {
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
    config.minStakeUsd / config.riskPctPerTrade;
  const usingHypotheticalBalance =
    !Number.isFinite(availableBalanceUsd) ||
    availableBalanceUsd < config.minStakeUsd;
  const sizingBalanceUsd = usingHypotheticalBalance
    ? Math.max(config.minStakeUsd, requiredBalanceForMinimumStake)
    : availableBalanceUsd;
  const stakeUsd = calculateStakeUsd(sizingBalanceUsd);
  if (stakeUsd === null) {
    throw new Error('Sizing helper did not produce a valid stake');
  }

  const simulations = [
    {
      side: 'UP',
      yesPrice: roundDownToTick(config.maxEntryOdds, priceTick),
    },
    {
      side: 'DOWN',
      yesPrice: roundUpToTick(1 - config.maxEntryOdds, priceTick),
    },
  ];

  for (const simulation of simulations) {
    const selectedOutcomePrice =
      simulation.side === 'UP'
        ? simulation.yesPrice
        : 1 - simulation.yesPrice;
    if (
      simulation.yesPrice <= 0 ||
      simulation.yesPrice >= 1 ||
      selectedOutcomePrice <= 0 ||
      selectedOutcomePrice > config.maxEntryOdds + 1e-8 ||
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

    console.log(
      `  DRY RUN ${simulation.side}: stake ${money(stakeUsd)}, selected odds ${simulation.side === 'UP' ? simulation.yesPrice : selectedOutcomePrice}, YES limit ${simulation.yesPrice}, quantity ${quantity}`,
    );
  }

  const balanceNote = usingHypotheticalBalance
    ? `hypothetical sizing balance ${money(sizingBalanceUsd)} (actual buying power ${Number.isFinite(availableBalanceUsd) ? money(availableBalanceUsd) : 'unavailable'})`
    : `actual buying power ${money(availableBalanceUsd)}`;
  return `${market.slug}: ${balanceNote}; ${money(stakeUsd)} stake; minimum quantity ${minimumTradeQty}; price tick ${priceTick}; max odds ${config.maxEntryOdds}`;
}

async function main() {
  hasCredentials =
    config.polymarketKeyId.trim().length > 0 &&
    config.polymarketSecretKey.trim().length > 0;
  client = new PolymarketUS(
    hasCredentials
      ? {
          keyId: config.polymarketKeyId,
          secretKey: config.polymarketSecretKey,
        }
      : undefined,
  );

  await check('Auth & Balance', async () => {
    const missing = [];
    if (!config.polymarketKeyId.trim()) missing.push('POLYMARKET_KEY_ID');
    if (!config.polymarketSecretKey.trim()) missing.push('POLYMARKET_SECRET_KEY');
    if (missing.length) {
      throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
    }

    const response = await client.account.balances();
    const usdBalance = response?.balances?.find(
      (balance) => balance.currency === 'USD',
    );
    availableBalanceUsd = Number(usdBalance?.buyingPower);
    if (!Number.isFinite(availableBalanceUsd) || availableBalanceUsd < 0) {
      throw new Error('Polymarket US returned invalid USD buying power');
    }
    console.log(`  Available USD buying power: ${money(availableBalanceUsd)}`);
    return 'authenticated balance read succeeded';
  });

  await check('Open Positions & Orders', async () => {
    if (!hasCredentials) {
      throw new Error('Authenticated positions and order reads require both API credentials');
    }
    const positions = await readAllOpenPositions();
    const orderResponse = await client.orders.list();
    if (!Array.isArray(orderResponse?.orders)) {
      throw new Error('Polymarket US returned an invalid open orders response');
    }
    if (orderResponse.orders.some((order) => !order?.marketSlug)) {
      throw new Error('An open order response omitted its market slug');
    }

    console.log(`  Open positions: ${positions.length}`);
    for (const position of positions) {
      console.log(`    ${position.marketSlug}: net position ${position.quantity}`);
    }
    console.log(`  Open orders: ${orderResponse.orders.length}`);
    for (const order of orderResponse.orders) {
      console.log(
        `    ${order.marketSlug}: ${order.state || 'state unavailable'}${order.id ? ` (id ${order.id})` : ''}`,
      );
    }
    return 'positions pagination and open-order schemas validated';
  });

  await check('Scanner Slug Compatibility', lookupScannerMarkets);
  await check('Dry-Run Order Sizing', validateDryRunSizing);

  const passed = reports.filter((report) => report.passed).length;
  console.log('\nPreflight summary');
  for (const report of reports) {
    console.log(`[${report.passed ? 'PASS' : 'FAIL'}] ${report.name}`);
  }
  console.log(`Overall: ${passed === reports.length ? 'PASS' : 'FAIL'} (${passed}/${reports.length})`);
  if (passed !== reports.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`[FAIL] Preflight aborted: ${safeErrorMessage(error)}`);
  process.exitCode = 1;
});
