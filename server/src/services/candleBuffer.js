const CAPACITY = 30;

function normalizeKline(row) {
  return {
    openTime: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
    closeTime: Number(row[6]),
  };
}

class CandleBuffer {
  #candles = [];

  append(rows) {
    for (const row of rows) {
      const candle = normalizeKline(row);
      const last = this.#candles[this.#candles.length - 1];
      if (last?.openTime === candle.openTime) {
        this.#candles[this.#candles.length - 1] = candle;
      } else if (!last || candle.openTime > last.openTime) {
        this.#candles.push(candle);
      }
    }
    if (this.#candles.length > CAPACITY) {
      this.#candles.splice(0, this.#candles.length - CAPACITY);
    }
    return this.getAll();
  }

  getAll() {
    return this.#candles.map((candle) => ({ ...candle }));
  }
}

const buffers = new Map();

export function getCandleBuffer(symbol, interval) {
  const key = `${symbol}:${interval}`;
  if (!buffers.has(key)) buffers.set(key, new CandleBuffer());
  return buffers.get(key);
}

export const candles1m = getCandleBuffer('BTCUSDT', '1m');
export const candles5m = getCandleBuffer('BTCUSDT', '5m');
