import { BotConfig, getBotConfig } from '../models/BotConfig.js';
import { createUnavailableSignals, evaluateSignals } from './analyzer.js';
import {
  fetchActiveMarket,
  fetchBinanceSnapshot,
  fetchMarketOdds,
  probeClobHealth,
} from './marketData.js';
import {
  getLatestSkip,
  openPaperTrade,
  recordSkip,
  resetDailyCounters,
  settleDueTrades,
  updateOpenTradePrices,
} from './paperEngine.js';
import { Order } from '../models/Order.js';
import { config } from '../config.js';

let latestPayload = null;
let interval = null;
let tickRunning = false;
let lastTickAt = 0;

function skipSummary(record) {
  if (!record) return null;
  return {
    code: record.code,
    message: record.message,
    at: new Date(record.createdAt).getTime(),
  };
}

export async function getLatestAnalysis() {
  const botConfig = await getBotConfig();
  const latestSkip = await getLatestSkip();
  if (!latestPayload) {
    latestPayload = createUnavailableSignals(
      Date.now(),
      botConfig.minConsensusVotes,
      skipSummary(latestSkip),
    );
  }
  return { ...latestPayload, lastSkip: skipSummary(latestSkip) };
}

export async function runAnalysisTick() {
  if (tickRunning) return;
  tickRunning = true;
  lastTickAt = Date.now();
  void probeClobHealth().catch((error) => {
    console.error('[analysis] CLOB health probe failed:', error);
  });
  try {
    const botConfig = await resetDailyCounters();
    const [binanceResult, marketResult] = await Promise.allSettled([
      fetchBinanceSnapshot(),
      fetchActiveMarket(),
    ]);

    const binance = binanceResult.status === 'fulfilled' ? binanceResult.value : null;
    const market = marketResult.status === 'fulfilled' ? marketResult.value : null;
    if (binance) {
      const currentPrice = binance.candles1m[binance.candles1m.length - 1]?.close;
      if (currentPrice) await settleDueTrades(currentPrice);
    }

    if (!binance || !market) {
      const failures = [];
      if (!binance) failures.push(`Binance: ${binanceResult.reason.message}`);
      if (!market) failures.push(`Gamma: ${marketResult.reason.message}`);
      const code = !binance ? 'MARKET_DATA_UNAVAILABLE' : 'MARKET_NOT_FOUND';
      await recordSkip(code, failures.join(' · '));
      latestPayload = {
        ...createUnavailableSignals(Date.now(), botConfig.minConsensusVotes),
        lastSkip: null,
      };
      return;
    }

    const odds = await fetchMarketOdds(market);
    await updateOpenTradePrices(market.slug, odds.upCents, odds.downCents);
    const result = evaluateSignals(
      {
        market,
        odds,
        candles1m: binance.candles1m,
        candles5m: binance.candles5m,
        bids: binance.bids,
        asks: binance.asks,
      },
      botConfig,
    );

    await BotConfig.updateOne({ _id: 'singleton' }, { $inc: { signalsEvaluatedToday: 1 } });
    latestPayload = result.payload;

    if (result.skip) {
      await recordSkip(result.skip.code, result.skip.message, market.slug);
      if (result.skip.code === 'TRAP_DETECTED') {
        await BotConfig.updateOne({ _id: 'singleton' }, { $inc: { trapsBlockedToday: 1 } });
      }
      return;
    }

    if (!botConfig.running) return;
    const existing = await Order.exists({ marketSlug: market.slug });
    if (existing) return;

    const opened = await openPaperTrade(result.context, botConfig);
    if (!opened.opened && opened.reason) {
      await recordSkip(opened.reason, opened.message, market.slug);
    }
  } catch (error) {
    console.error('[analysis] Tick failed:', error);
    try {
      await recordSkip(
        'ANALYSIS_ERROR',
        error instanceof Error ? error.message : 'Unexpected analysis error',
      );
    } catch (storageError) {
      console.error('[analysis] Could not persist the skip record:', storageError);
    }
  } finally {
    tickRunning = false;
  }
}

export function getLastAnalysisTickAt() {
  return lastTickAt;
}

export function startAnalysisLoop() {
  if (interval) return;
  void runAnalysisTick();
  interval = setInterval(() => {
    void runAnalysisTick();
  }, config.analysisIntervalMs);
  interval.unref?.();
}

export function stopAnalysisLoop() {
  if (interval) clearInterval(interval);
  interval = null;
}
