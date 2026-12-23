function ema(values, period) {
  if (values.length < period) return [];
  const smoothing = 2 / (period + 1);
  const seed = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  const output = Array(period - 1).fill(null);
  output.push(seed);
  for (let index = period; index < values.length; index += 1) {
    output.push(values[index] * smoothing + output[index - 1] * (1 - smoothing));
  }
  return output;
}

function calculateRsi(closes, period = 14) {
  if (closes.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let index = closes.length - period; index < closes.length; index += 1) {
    const change = closes[index] - closes[index - 1];
    if (change > 0) gains += change;
    else losses -= change;
  }
  const averageGain = gains / period;
  const averageLoss = losses / period;
  if (averageLoss === 0) return averageGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + averageGain / averageLoss);
}

function macdHistogram(closes) {
  const fast = ema(closes, 6);
  const slow = ema(closes, 13);
  const macd = closes.map((_, index) =>
    fast[index] === null || slow[index] === null || fast[index] === undefined || slow[index] === undefined
      ? null
      : fast[index] - slow[index],
  );
  const validMacd = macd.filter((value) => value !== null);
  const signal = ema(validMacd, 4);
  if (signal.length === 0) return null;
  return validMacd[validMacd.length - 1] - signal[signal.length - 1];
}

function weightedOrderBookPressure(bids, asks) {
  const bidValue = bids.reduce((total, [price, quantity]) => total + price * quantity, 0);
  const askValue = asks.reduce((total, [price, quantity]) => total + price * quantity, 0);
  const total = bidValue + askValue;
  return total > 0 ? (bidValue / total) * 100 : null;
}

function candleDirection(candle) {
  if (!candle || candle.close === candle.open) return null;
  return candle.close > candle.open ? 'UP' : 'DOWN';
}

function rejectionWickPercent(candle, direction) {
  const range = candle.high - candle.low;
  if (range <= 0) return 100;
  const rejectionWick =
    direction === 'UP'
      ? candle.high - Math.max(candle.open, candle.close)
      : Math.min(candle.open, candle.close) - candle.low;
  return (Math.max(0, rejectionWick) / range) * 100;
}

function makeIndicator(id, name, vote, value) {
  return { id, name, vote: vote || 'NEUTRAL', value: value || 'Waiting for candles' };
}

export function createUnavailableSignals(now = Date.now(), consensusRule = 5, lastSkip = null) {
  return {
    updatedAt: now,
    coin: 'BTC',
    symbol: 'BTCUSDT',
    timeframe: '5m',
    btcPrice: 0,
    priceToBeat: 0,
    consensusSide: 'UP',
    consensusCount: 0,
    consensusTotal: 6,
    consensusRule,
    indicators: [
      makeIndicator('ema', 'EMA 9/21', 'NEUTRAL', 'Waiting for data'),
      makeIndicator('vwap', 'VWAP', 'NEUTRAL', 'Waiting for data'),
      makeIndicator('rsi', 'RSI (14)', 'NEUTRAL', 'Waiting for data'),
      makeIndicator('gap', 'Price-to-Beat Gap', 'NEUTRAL', 'Waiting for data'),
      makeIndicator('orderbook', 'Order Book Pressure', 'NEUTRAL', 'Waiting for data'),
      makeIndicator('macd', 'MACD (6,13,4)', 'NEUTRAL', 'Waiting for data'),
    ],
    confirmationGate: {
      directionMatch: { passed: false, label: 'Direction Match', detail: 'Waiting for a closed 1m candle' },
      validVolume: { passed: false, label: 'Valid Volume', detail: 'Waiting for 20 completed volume samples', ratio: 0, threshold: 1.25 },
      trapDetector: { passed: false, label: 'Trap Detector', detail: 'Waiting for a closed 1m candle', wickPct: 100, maxWickPct: 45 },
    },
    odds: { upCents: 0, downCents: 0, spreadCents: 0, marketLabel: 'BTC Up or Down 5m' },
    lastSkip,
    scans: [],
    riskGuard: null,
  };
}

export function evaluateSignals(
  { market, odds, candles1m, candles5m, candlesByTimeframe, bids, asks },
  botConfig,
  now = Date.now(),
) {
  const timeframe = market?.timeframe || '5m';
  const consensusCandles =
    candlesByTimeframe?.[timeframe] || candles5m || [];
  const closed1m = candles1m.filter((candle) => candle.closeTime < now);
  const closes5m = consensusCandles.map((candle) => candle.close);
  const current1m = closed1m[closed1m.length - 1];
  const current5m = consensusCandles.find(
    (candle) => candle.openTime <= now && candle.closeTime >= now,
  ) || consensusCandles[consensusCandles.length - 1];
  const roundCandle = market
    ? consensusCandles.find((candle) => Math.abs(candle.openTime - market.startsAt) < 60_000)
    : null;

  if (closes5m.length < 21 || closed1m.length < 21 || !current5m || !market || !odds) {
    return {
      payload: {
        ...createUnavailableSignals(now, botConfig.minConsensusVotes),
        coin: market?.coin || 'BTC',
        symbol: market?.symbol || 'BTCUSDT',
        timeframe,
      },
      context: null,
      skip: { code: 'INSUFFICIENT_MARKET_DATA', message: 'Waiting for 21 completed candles and live market odds' },
    };
  }

  const ema9 = ema(closes5m, 9);
  const ema21 = ema(closes5m, 21);
  const currentEma9 = ema9[ema9.length - 1];
  const currentEma21 = ema21[ema21.length - 1];
  const rsi = calculateRsi(closes5m, 14);
  const priceToBeat = (roundCandle || current5m).open;
  const spotPrice = candles1m[candles1m.length - 1]?.close || current1m.close;
  const gap = spotPrice - priceToBeat;
  const gapThreshold = Math.max(Math.abs(priceToBeat) * 0.00025, 0.000001);
  const gapPrecision = priceToBeat < 1 ? 6 : priceToBeat < 100 ? 3 : 2;
  const totalVolume = candles1m.reduce((sum, candle) => sum + candle.volume, 0);
  const vwap = totalVolume > 0
    ? candles1m.reduce(
        (sum, candle) => sum + ((candle.high + candle.low + candle.close) / 3) * candle.volume,
        0,
      ) / totalVolume
    : null;
  const pressure = weightedOrderBookPressure(bids, asks);
  const histogram = macdHistogram(closes5m);

  const indicators = [
    makeIndicator(
      'ema',
      'EMA 9/21',
      currentEma9 > currentEma21 ? 'UP' : currentEma9 < currentEma21 ? 'DOWN' : 'NEUTRAL',
      `${currentEma9 > currentEma21 ? '+' : ''}${(((currentEma9 - currentEma21) / currentEma21) * 100).toFixed(2)}%`,
    ),
    makeIndicator(
      'vwap',
      'VWAP',
      vwap === null ? 'NEUTRAL' : spotPrice > vwap ? 'UP' : spotPrice < vwap ? 'DOWN' : 'NEUTRAL',
      vwap === null ? 'Unavailable' : spotPrice >= vwap ? 'Above' : 'Below',
    ),
    makeIndicator(
      'rsi',
      'RSI (14)',
      rsi >= 52 && rsi <= 72 ? 'UP' : rsi >= 28 && rsi <= 48 ? 'DOWN' : 'NEUTRAL',
      rsi === null ? 'Unavailable' : rsi.toFixed(1),
    ),
    makeIndicator(
      'gap',
      'Price-to-Beat Gap',
      gap >= gapThreshold ? 'UP' : gap <= -gapThreshold ? 'DOWN' : 'NEUTRAL',
      `${gap >= 0 ? '+' : ''}$${gap.toFixed(gapPrecision)}`,
    ),
    makeIndicator(
      'orderbook',
      'Order Book Pressure',
      pressure >= 54 ? 'UP' : pressure <= 46 ? 'DOWN' : 'NEUTRAL',
      pressure === null ? 'Unavailable' : `${pressure.toFixed(0)}% bids`,
    ),
    makeIndicator(
      'macd',
      'MACD (6,13,4)',
      histogram > 0 ? 'UP' : histogram < 0 ? 'DOWN' : 'NEUTRAL',
      histogram === null ? 'Unavailable' : `${histogram > 0 ? '+' : ''}${histogram.toFixed(2)} hist`,
    ),
  ];

  const upVotes = indicators.filter((indicator) => indicator.vote === 'UP').length;
  const downVotes = indicators.filter((indicator) => indicator.vote === 'DOWN').length;
  const consensusSide = upVotes > downVotes ? 'UP' : 'DOWN';
  const consensusCount = Math.max(upVotes, downVotes);
  const averageVolume = closed1m
    .slice(-21, -1)
    .reduce((sum, candle) => sum + candle.volume, 0) / 20;
  const volumeRatio = averageVolume > 0 ? current1m.volume / averageVolume : 0;
  const wickPct = rejectionWickPercent(current1m, consensusSide);
  const lastDirection = candleDirection(current1m);
  const directionMatch =
    consensusCount >= botConfig.minConsensusVotes && lastDirection === consensusSide;
  const validVolume = volumeRatio >= botConfig.volumeMultiplier;
  const trapPassed = wickPct <= botConfig.maxWickPercent;
  const activeCents = consensusSide === 'UP' ? odds.upCents : odds.downCents;
  const secondsLeft = Math.max(0, Math.ceil((market.endsAt - now) / 1000));

  let skip = null;
  if (consensusCount < botConfig.minConsensusVotes) {
    skip = { code: 'LOW_CONSENSUS', message: `${consensusCount}/6 indicators agree; ${botConfig.minConsensusVotes}/6 required` };
  } else if (!directionMatch) {
    skip = { code: 'DIRECTION_MISMATCH', message: `Last closed 1m candle is ${lastDirection || 'neutral'}, consensus is ${consensusSide}` };
  } else if (!validVolume) {
    skip = { code: 'LOW_VOLUME_FAKEOUT', message: `1m candle volume ${volumeRatio.toFixed(2)}x below ${botConfig.volumeMultiplier.toFixed(2)}x threshold` };
  } else if (!trapPassed) {
    skip = { code: 'TRAP_DETECTED', message: `Rejection wick ${wickPct.toFixed(0)}% exceeds ${botConfig.maxWickPercent}% limit` };
  } else if (activeCents < botConfig.minEntryCents || activeCents > botConfig.maxEntryCents) {
    skip = { code: 'ODDS_OUT_OF_RANGE', message: `${consensusSide} share at ${activeCents}¢ is outside ${botConfig.minEntryCents}–${botConfig.maxEntryCents}¢` };
  } else if (secondsLeft <= botConfig.cutoffSeconds) {
    skip = { code: 'ROUND_CUTOFF', message: `Only ${secondsLeft}s remain; entries stop at ${botConfig.cutoffSeconds}s` };
  }

  return {
    payload: {
      updatedAt: now,
      coin: market.coin || 'BTC',
      symbol: market.symbol || 'BTCUSDT',
      timeframe,
      btcPrice: spotPrice,
      priceToBeat,
      consensusSide,
      consensusCount,
      consensusTotal: 6,
      consensusRule: botConfig.minConsensusVotes,
      indicators,
      confirmationGate: {
        directionMatch: {
          passed: directionMatch,
          label: 'Direction Match',
          detail: `${lastDirection || 'Neutral'} 1m candle vs ${consensusCount}/6 ${consensusSide} consensus`,
        },
        validVolume: {
          passed: validVolume,
          label: 'Valid Volume',
          detail: `${volumeRatio.toFixed(2)}x avgVol20 (min ${botConfig.volumeMultiplier.toFixed(2)}x)`,
          ratio: Number(volumeRatio.toFixed(2)),
          threshold: botConfig.volumeMultiplier,
        },
        trapDetector: {
          passed: trapPassed,
          label: 'Trap Detector',
          detail: `Wick ${wickPct.toFixed(0)}% (max ${botConfig.maxWickPercent}%)`,
          wickPct: Number(wickPct.toFixed(1)),
          maxWickPct: botConfig.maxWickPercent,
        },
      },
      odds: {
        upCents: odds.upCents,
        downCents: odds.downCents,
        spreadCents: odds.spreadCents,
        marketLabel: market.question,
      },
      lastSkip: null,
      scans: [],
      riskGuard: null,
    },
    context: {
      market,
      odds,
      side: consensusSide,
      consensusCount,
      activeCents,
      priceToBeat,
      secondsLeft,
      volumeRatio,
      wickPct,
      indicators,
    },
    skip,
  };
}
