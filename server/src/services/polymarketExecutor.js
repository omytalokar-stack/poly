import { NotFoundError, PolymarketUS } from 'polymarket-us';
import { config } from '../config.js';

const ORDER_INTENT_BUY_LONG = 'ORDER_INTENT_BUY_LONG';
const ORDER_INTENT_BUY_SHORT = 'ORDER_INTENT_BUY_SHORT';
const ORDER_TYPE_LIMIT = 'ORDER_TYPE_LIMIT';
const TIME_IN_FORCE_IMMEDIATE_OR_CANCEL = 'TIME_IN_FORCE_IMMEDIATE_OR_CANCEL';
const MANUAL_ORDER_INDICATOR_AUTOMATIC =
  'MANUAL_ORDER_INDICATOR_AUTOMATIC';

const decimalPlaces = (value) => {
  const text = String(value);
  return text.includes('.') ? text.length - text.indexOf('.') - 1 : 0;
};

const formatDecimal = (value) => {
  const rounded = Number(value.toFixed(8));
  return String(rounded);
};

const roundDownToTick = (value, tick) =>
  Number((Math.floor(value / tick + 1e-10) * tick).toFixed(8));

const roundUpToTick = (value, tick) =>
  Number((Math.ceil(value / tick - 1e-10) * tick).toFixed(8));

const createDefaultClient = () =>
  new PolymarketUS({
    keyId: config.polymarketKeyId,
    secretKey: config.polymarketSecretKey,
  });

export function createPolymarketExecutor({ clientFactory = createDefaultClient } = {}) {
  let clientPromise;

  const getClient = async () => {
    if (!clientPromise) {
      clientPromise = Promise.resolve().then(clientFactory);
    }

    try {
      return await clientPromise;
    } catch (error) {
      clientPromise = undefined;
      throw error;
    }
  };

  const getMarket = async (marketSlug) => {
    const client = await getClient();
    const response = await client.markets.retrieveBySlug(marketSlug);
    const market = response?.market;

    if (!market || market.slug !== marketSlug) {
      throw new Error(`Polymarket US market not found: ${marketSlug}`);
    }

    return { client, market };
  };

  const getAvailableBalanceUsd = async () => {
    const client = await getClient();
    const response = await client.account.balances();
    const usdBalance = response?.balances?.find(
      (balance) => balance.currency === 'USD',
    );
    const buyingPower = Number(usdBalance?.buyingPower);

    if (!Number.isFinite(buyingPower) || buyingPower < 0) {
      throw new Error('Polymarket US did not return valid USD buying power');
    }

    return buyingPower;
  };

  const getOpenPositions = async () => {
    const client = await getClient();
    const positions = [];
    const seenCursors = new Set();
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

      for (const [marketSlug, position] of Object.entries(response?.positions ?? {})) {
        const quantity = Number(position?.netPosition);
        if (!Number.isFinite(quantity)) {
          throw new Error(
            `Polymarket US returned an invalid position for ${marketSlug}`,
          );
        }
        if (quantity !== 0) {
          positions.push({ ...position, marketSlug, quantity });
        }
      }

      cursor = response?.eof === true ? undefined : response.nextCursor;
      if (response?.eof === false && !cursor) {
        throw new Error('Polymarket US positions response omitted its next cursor');
      }
      if (cursor && seenCursors.has(cursor)) {
        throw new Error('Polymarket US positions pagination repeated a cursor');
      }
      if (cursor) seenCursors.add(cursor);
    } while (cursor);

    return positions;
  };

  const getOpenOrders = async () => {
    const client = await getClient();
    const response = await client.orders.list();
    if (!Array.isArray(response?.orders)) {
      throw new Error('Polymarket US returned an invalid open orders response');
    }
    if (response.orders.some((order) => !order?.marketSlug)) {
      throw new Error('Polymarket US returned an open order without a market slug');
    }
    return response.orders;
  };

  const placeOrder = async ({ marketSlug, side, stakeUsd, price }) => {
    if (!marketSlug || !['UP', 'DOWN'].includes(side)) {
      throw new Error('A valid Polymarket US market slug and side are required');
    }

    if (!Number.isFinite(stakeUsd) || stakeUsd <= 0) {
      throw new Error('Order stake must be a positive USD amount');
    }

    const requestedPrice = Number(price);
    if (
      !Number.isFinite(requestedPrice) ||
      requestedPrice <= 0 ||
      requestedPrice > config.maxEntryOdds
    ) {
      throw new Error(`Entry odds must not exceed ${config.maxEntryOdds}`);
    }

    const { client, market } = await getMarket(marketSlug);
    if (market.active !== true || market.closed !== false) {
      throw new Error(`Polymarket US market is not open: ${marketSlug}`);
    }

    const minimumTradeQty = Number(market.minimumTradeQty ?? 1);
    const priceTick = Number(market.orderPriceMinTickSize ?? 0.01);
    if (
      !Number.isFinite(minimumTradeQty) ||
      minimumTradeQty <= 0 ||
      !Number.isFinite(priceTick) ||
      priceTick <= 0
    ) {
      throw new Error(`Polymarket US market has invalid order rules: ${marketSlug}`);
    }

    const yesPrice =
      side === 'UP'
        ? roundDownToTick(requestedPrice, priceTick)
        : roundUpToTick(1 - requestedPrice, priceTick);
    const selectedOutcomePrice = side === 'UP' ? yesPrice : 1 - yesPrice;

    if (
      selectedOutcomePrice <= 0 ||
      selectedOutcomePrice > config.maxEntryOdds
    ) {
      throw new Error(`Entry odds must not exceed ${config.maxEntryOdds}`);
    }

    const quantityIncrement = minimumTradeQty;
    const incrementPrecision = decimalPlaces(quantityIncrement);
    const quantity = Number(
      (
        Math.floor(stakeUsd / selectedOutcomePrice / quantityIncrement + 1e-10) *
        quantityIncrement
      ).toFixed(incrementPrecision),
    );

    if (quantity < minimumTradeQty) {
      throw new Error(
        `Order stake is below the minimum trade size for ${marketSlug}`,
      );
    }

    const response = await client.orders.create({
      marketSlug,
      intent: side === 'UP' ? ORDER_INTENT_BUY_LONG : ORDER_INTENT_BUY_SHORT,
      type: ORDER_TYPE_LIMIT,
      price: { value: formatDecimal(yesPrice), currency: 'USD' },
      quantity,
      tif: TIME_IN_FORCE_IMMEDIATE_OR_CANCEL,
      manualOrderIndicator: MANUAL_ORDER_INDICATOR_AUTOMATIC,
      synchronousExecution: true,
    });

    const orderId = response?.id;
    if (!orderId) {
      throw new Error('Polymarket US did not return an order ID');
    }
    if (response.executions !== undefined && !Array.isArray(response.executions)) {
      throw new Error('Polymarket US returned invalid order execution data');
    }

    let filledQuantity = 0;
    let fillCostUsd = 0;

    for (const execution of response.executions ?? []) {
      const isFill =
        execution.type === 'EXECUTION_TYPE_FILL' ||
        execution.type === 'EXECUTION_TYPE_PARTIAL_FILL';
      const executionQuantity = Number(execution.lastShares);
      if (!isFill || !Number.isFinite(executionQuantity) || executionQuantity <= 0) {
        continue;
      }

      const executionYesPrice = Number(execution.lastPx?.value);
      const executionSelectedPrice =
        side === 'UP' ? executionYesPrice : 1 - executionYesPrice;
      if (!Number.isFinite(executionSelectedPrice) || executionSelectedPrice <= 0) {
        throw new Error('Polymarket US returned an invalid execution price');
      }

      const commission = Number(
        execution.commissionNotionalCollected?.value ?? 0,
      );
      if (!Number.isFinite(commission) || commission < 0) {
        throw new Error('Polymarket US returned an invalid execution commission');
      }

      filledQuantity += executionQuantity;
      fillCostUsd += executionQuantity * executionSelectedPrice + commission;
    }

    return {
      orderId,
      filled: filledQuantity > 0,
      sharesQty: filledQuantity,
      stakeUsd: fillCostUsd,
      entryCents:
        filledQuantity > 0
          ? Math.round((fillCostUsd / filledQuantity) * 100)
          : null,
    };
  };

  const cancelOrder = async (orderId, marketSlug) => {
    if (!orderId || !marketSlug) {
      throw new Error('Order ID and market slug are required to cancel an order');
    }

    const client = await getClient();
    return client.orders.cancel(orderId, { marketSlug });
  };

  const getResolvedPositions = async (marketSlugs = []) => {
    const resolved = [];

    for (const marketSlug of new Set(marketSlugs.filter(Boolean))) {
      const { client, market } = await getMarket(marketSlug);
      if (market.closed !== true) {
        continue;
      }

      let response;
      try {
        response = await client.markets.settlement(marketSlug);
      } catch (error) {
        if (error instanceof NotFoundError) {
          continue;
        }
        throw error;
      }
      const settlementPrice = Number(response?.settlementPrice?.value);
      if (!Number.isFinite(settlementPrice) || settlementPrice < 0 || settlementPrice > 1) {
        throw new Error(
          `Polymarket US returned invalid settlement data for ${marketSlug}`,
        );
      }

      resolved.push({ marketSlug, settlementPrice });
    }

    return resolved;
  };

  return {
    getAvailableBalanceUsd,
    getOpenPositions,
    getOpenOrders,
    placeOrder,
    cancelOrder,
    getResolvedPositions,
  };
}

const executor = createPolymarketExecutor();

export const getAvailableBalanceUsd = (...args) =>
  executor.getAvailableBalanceUsd(...args);
export const getOpenPositions = (...args) =>
  executor.getOpenPositions(...args);
export const getOpenOrders = (...args) => executor.getOpenOrders(...args);
export const placeOrder = (...args) => executor.placeOrder(...args);
export const cancelOrder = (...args) => executor.cancelOrder(...args);
export const getResolvedPositions = (...args) =>
  executor.getResolvedPositions(...args);
