import test from 'node:test';
import assert from 'node:assert/strict';
import { candles1m } from '../src/services/candleBuffer.js';
import {
  createUnavailableSignals,
  evaluateSignals,
} from '../src/services/analyzer.js';

function makeAnalysisInput(now, { volume = 2500, rejectionWick = 0.1 } = {}) {
  const candles5m = Array.from({ length: 30 }, (_, index) => {
    const close = 30200 + index * 10 + (index === 29 ? 80 : 0);
    const active = index === 29;
    return {
      openTime: now - (30 - index) * 5 * 60_000,
      open: active ? 30500 : close - 2,
      high: close + 0.2,
      low: close - 0.2,
      close,
      volume: 1000,
      closeTime: active ? now + 60_000 : now - 1,
    };
  });
  const candles1m = Array.from({ length: 30 }, (_, index) => {
    const open = 30500 + index * 2.7;
    const close = open + 0.5;
    const last = index === 29;
    return {
      openTime: now - (30 - index) * 60_000,
      open,
      high: close + (last ? rejectionWick : 0.1),
      low: open - 0.1,
      close,
      volume: last ? volume : 1000,
      closeTime: now - 1,
    };
  });

  return {
    market: {
      slug: 'btc-updown-5m-test',
      question: 'BTC Up or Down 5m',
      startsAt: now - 60_000,
      endsAt: now + 120_000,
    },
    odds: { upCents: 55, downCents: 45, spreadCents: 1 },
    candles1m,
    candles5m,
    bids: [[100, 54]],
    asks: [[100, 46]],
  };
}

const settings = {
  minConsensusVotes: 5,
  volumeMultiplier: 1.25,
  maxWickPercent: 45,
  minEntryCents: 45,
  maxEntryCents: 65,
  cutoffSeconds: 45,
};

test('candle ring buffer retains only the newest 30 and replaces the current candle', () => {
  const rows = Array.from({ length: 40 }, (_, index) => [
    index, '1', '2', '0.5', String(index + 1), '10', index + 59_999,
  ]);
  const first = candles1m.append(rows);
  assert.equal(first.length, 30);
  assert.equal(first[0].openTime, 10);

  const updated = candles1m.append([[39, '1', '3', '0.5', '99', '11', 99_999]]);
  assert.equal(updated.length, 30);
  assert.equal(updated.at(-1).close, 99);
});

test('signals pass only when consensus, direction, volume, trap and odds gates pass', () => {
  const now = Date.now();
  const result = evaluateSignals(makeAnalysisInput(now), settings, now);
  assert.equal(result.payload.indicators.length, 6);
  assert.ok(result.payload.consensusCount >= 5);
  assert.equal(result.payload.confirmationGate.directionMatch.passed, true);
  assert.equal(result.payload.confirmationGate.validVolume.passed, true);
  assert.equal(result.payload.confirmationGate.trapDetector.passed, true);
  assert.equal(result.skip, null);
});

test('signals use the matching timeframe candles while retaining the 1m confirmation gate', () => {
  const now = Date.now();
  const input = makeAnalysisInput(now);
  input.market.coin = 'ETH';
  input.market.symbol = 'ETHUSDT';
  input.market.timeframe = '15m';
  const result = evaluateSignals(
    {
      ...input,
      candlesByTimeframe: { '15m': input.candles5m },
    },
    settings,
    now,
  );
  assert.equal(result.payload.coin, 'ETH');
  assert.equal(result.payload.timeframe, '15m');
  assert.equal(result.payload.indicators.length, 6);
  assert.equal(result.payload.confirmationGate.directionMatch.passed, true);
});

test('low one-minute volume produces the explicit fakeout skip reason', () => {
  const now = Date.now();
  const result = evaluateSignals(makeAnalysisInput(now, { volume: 100 }), settings, now);
  assert.equal(result.skip.code, 'LOW_VOLUME_FAKEOUT');
  assert.equal(result.payload.confirmationGate.validVolume.passed, false);
});

test('an excessive rejection wick blocks an otherwise valid entry', () => {
  const now = Date.now();
  const result = evaluateSignals(
    makeAnalysisInput(now, { rejectionWick: 40 }),
    settings,
    now,
  );
  assert.equal(result.skip.code, 'TRAP_DETECTED');
  assert.equal(result.payload.confirmationGate.trapDetector.passed, false);
});

test('missing candles produce a stable waiting payload instead of invalid signals', () => {
  const result = evaluateSignals(
    { market: null, odds: null, candles1m: [], candles5m: [], bids: [], asks: [] },
    settings,
  );
  assert.equal(result.skip.code, 'INSUFFICIENT_MARKET_DATA');
  assert.equal(result.payload.consensusTotal, 6);
  assert.equal(createUnavailableSignals().indicators.length, 6);
});
