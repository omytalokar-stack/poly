import mongoose from 'mongoose';

const orderSchema = new mongoose.Schema(
  {
    market: { type: String, required: true, maxlength: 120 },
    marketSlug: { type: String, required: true, maxlength: 180 },
    coin: { type: String, uppercase: true, maxlength: 12, default: 'BTC' },
    timeframe: { type: String, enum: ['5m', '15m', '1h'], default: '5m' },
    roundStartAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    priceToBeat: { type: Number, required: true },
    side: { type: String, enum: ['UP', 'DOWN'], required: true },
    mode: { type: String, enum: ['paper', 'live'], default: 'paper', required: true },
    tokenId: { type: String, default: '' },
    clobOrderId: { type: String, default: '' },
    entryCents: { type: Number, required: true, min: 1, max: 99 },
    currentCents: { type: Number, required: true, min: 0, max: 100 },
    stakeUsd: { type: Number, required: true, min: 0 },
    sharesQty: { type: Number, required: true, min: 0 },
    payoutCents: { type: Number, default: 0, min: 0, max: 100 },
    netPnlUsd: { type: Number, default: 0 },
    status: { type: String, enum: ['open', 'closed'], default: 'open', required: true },
    outcome: { type: String, enum: ['profit', 'loss', null], default: null },
    basis: { type: String, required: true, maxlength: 180 },
    openedAt: { type: Date, required: true },
    closedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: 'throw' },
);

orderSchema.index({ status: 1, endsAt: 1 });
orderSchema.index({ outcome: 1, closedAt: -1 });
orderSchema.index({ coin: 1, outcome: 1, closedAt: -1 });
orderSchema.index({ marketSlug: 1 }, { unique: true });

export const Order = mongoose.model('Order', orderSchema);
