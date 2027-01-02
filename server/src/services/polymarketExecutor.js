import {
  AssetType,
  OrderSide,
  OrderType,
  createSecureClient,
  forkEnvironmentConfig,
} from '@polymarket/client';
import { privateKey } from '@polymarket/client/viem';
import { config } from '../config.js';

let clientPromise;

async function buildClient() {
  return createSecureClient({
    environment: forkEnvironmentConfig({
      name: 'production',
      chainId: config.polymarketChainId,
    }),
    signer: privateKey(config.polymarketPrivateKey),
    wallet: config.polymarketFunderAddress,
    credentials: {
      key: config.polymarketApiKey,
      secret: config.polymarketApiSecret,
      passphrase: config.polymarketApiPassphrase,
    },
  });
}

async function getClient() {
  if (!clientPromise) clientPromise = buildClient();
  try {
    return await clientPromise;
  } catch (error) {
    clientPromise = null;
    throw error;
  }
}

export async function getAvailableBalanceUsd() {
  const client = await getClient();
  const balance = await client.fetchBalanceAllowance({
    assetType: AssetType.COLLATERAL,
  });
  const amount = Number(balance.balance) / 1_000_000;
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error('Polymarket returned an invalid USDC collateral balance.');
  }
  return amount;
}

export async function getOpenPositions() {
  const client = await getClient();
  const [positions, orders] = await Promise.all([
    (async () => {
      const result = [];
      for await (const page of client.listPositions({ pageSize: 500 })) {
        result.push(...page.items);
      }
      return result;
    })(),
    (async () => {
      const result = [];
      for await (const page of client.listOpenOrders()) {
        result.push(...page.items);
      }
      return result;
    })(),
  ]);
  const byAsset = new Map();
  for (const position of positions) {
    const assetId = String(position.assetId || position.tokenId || '');
    const size = Number(position.currentSize);
    if (assetId && size > 0 && !position.redeemable) {
      byAsset.set(assetId, {
        assetId,
        kind: 'position',
        size,
        status: position.status,
        redeemable: position.redeemable,
      });
    }
  }
  for (const order of orders) {
    const assetId = String(order.assetId || order.tokenId || '');
    if (assetId) {
      byAsset.set(assetId, { assetId, kind: 'order', orderId: order.id });
    }
  }
  return [...byAsset.values()];
}

export async function getResolvedPositions() {
  const client = await getClient();
  const resolved = [];
  for (const status of ['REDEEMABLE', 'REDEEMABLE_LOST']) {
    for await (const page of client.listPositions({ status, pageSize: 500 })) {
      resolved.push(...page.items);
    }
  }
  return resolved;
}

export async function placeOrder({ tokenId, side, stakeUsd, price }) {
  if (!tokenId) throw new Error('A Polymarket outcome token ID is required.');
  if (side !== 'UP' && side !== 'DOWN') {
    throw new Error('Polymarket order side must be UP or DOWN.');
  }
  if (
    !Number.isFinite(price) ||
    price <= 0 ||
    price > config.maxEntryOdds
  ) {
    throw new Error(
      `Polymarket order price must be greater than 0 and at most ${(config.maxEntryOdds * 100).toFixed(0)}¢.`,
    );
  }
  if (!Number.isFinite(stakeUsd) || stakeUsd <= 0) {
    throw new Error('Polymarket order stake must be a positive USD amount.');
  }

  const client = await getClient();
  const response = await client.placeMarketOrder({
    assetId: tokenId,
    amount: stakeUsd,
    maxSpend: stakeUsd,
    maxPrice: price.toFixed(2),
    orderType: OrderType.FAK,
    side: OrderSide.BUY,
  });
  if (!response.ok) {
    throw new Error(`Polymarket rejected the order: ${response.message || response.code || 'unknown response'}`);
  }
  const orderId = response.orderId || response.orderID || response.id;
  if (!orderId) {
    throw new Error('Polymarket accepted an order without returning its order ID.');
  }
  const filledStakeUsd = Number(response.makingAmount);
  const sharesQty = Number(response.takingAmount);
  return {
    ...response,
    orderId: String(orderId),
    filled: response.status === 'matched' && filledStakeUsd > 0 && sharesQty > 0,
    stakeUsd: filledStakeUsd,
    sharesQty,
    entryCents: sharesQty > 0
      ? Number(((filledStakeUsd / sharesQty) * 100).toFixed(2))
      : undefined,
  };
}

export async function cancelOrder(orderId) {
  if (!orderId) throw new Error('A Polymarket order ID is required for cancellation.');
  const client = await getClient();
  return client.cancelOrder({ orderId });
}
