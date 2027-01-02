import { useEffect, useState } from 'react';
import { ArrowUpRight, ArrowDownRight, Clock3, Hourglass } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { MarketScansPanel } from '../components/MarketScansPanel';
import { formatCountdown, formatDualStake, formatMoney } from '../utils/format';
import type {
  CurrencyCode,
  OpenTrade,
  SignalsPayload,
  TradingMode,
} from '../types/trading';

interface HomeViewProps {
  openTrades: OpenTrade[];
  currency: CurrencyCode;
  mode: TradingMode;
  botRunning: boolean;
  loading: boolean;
  signals: SignalsPayload | null;
}

export function HomeView({
  openTrades,
  currency,
  mode,
  botRunning,
  loading,
  signals,
}: HomeViewProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Tick local countdown smoothly every second between backend polls
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const isLive = mode === 'live';
  const modeLabel = isLive ? 'Live Mode' : 'Paper Mode';

  const visibleTrades = botRunning ? openTrades : [];

  return (
    <div className="animate-fade-up flex flex-col gap-5 px-4 pt-5 pb-28 md:gap-6 md:px-8 md:pt-8 md:pb-8">
      {/* Minimal Header: Brand badge + pulsing mode dot */}
      <header className="flex items-center justify-between gap-3">
        <BrandMark />

        <div
          className={`inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold shadow-sm border ${
            !botRunning
              ? 'bg-slate-100 text-slate-600 border-slate-200'
              : isLive
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                : 'bg-amber-50 text-amber-700 border-amber-200/80'
          }`}
        >
          <span className="relative flex h-2 w-2 shrink-0">
            {botRunning && (
              <span
                className={`animate-ping-slow absolute inline-flex h-full w-full rounded-full opacity-75 ${
                  isLive ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
            )}
            <span
              className={`relative inline-flex h-2 w-2 rounded-full ${
                !botRunning
                  ? 'bg-slate-400'
                  : isLive
                    ? 'bg-emerald-500'
                    : 'bg-amber-500'
              }`}
            />
          </span>
          <span className="whitespace-nowrap">
            {botRunning ? modeLabel : 'Paused'}
          </span>
        </div>
      </header>

      <MarketScansPanel
        scans={signals?.scans ?? []}
        riskGuard={signals?.riskGuard ?? null}
        currency={currency}
        mode={mode}
      />

      {/* Main Content: ONLY Current Openings */}
      <section aria-label="Current open trades" className="flex flex-col gap-4 pt-1">
        {loading && visibleTrades.length === 0 ? (
          <div className="surface-card flex flex-col gap-4 p-5">
            <div className="h-5 w-40 animate-pulse rounded-lg bg-slate-100" />
            <div className="h-14 w-full animate-pulse rounded-2xl bg-slate-100" />
            <div className="h-4 w-28 animate-pulse rounded-lg bg-slate-100" />
          </div>
        ) : visibleTrades.length === 0 ? (
          <div className="surface-card flex flex-col items-center justify-center px-6 py-14 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-[18px] bg-indigo-50 text-indigo-500">
              <Hourglass
                size={24}
                className={botRunning ? 'animate-soft-pulse' : ''}
              />
            </div>
            <p className="text-[15px] font-semibold tracking-tight text-slate-800">
              {botRunning
                ? 'Waiting for 5/6 + 1m confirmation...'
                : 'Bot paused — resume in Profile'}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">
              Scanning active coins and timeframes
            </p>
          </div>
        ) : (
          visibleTrades.map((trade) => {
            const isUp = trade.side === 'UP';
            const isProfit = trade.unrealizedPnlUsd >= 0;
            const liveSecondsLeft = Math.max(
              0,
              Math.floor((trade.endsAt - nowMs) / 1000),
            );

            return (
              <article
                key={trade.id}
                className="surface-card flex flex-col gap-4 p-5 transition-transform duration-200 hover:-translate-y-0.5"
              >
                {/* Row 1: Market Name + Direction Pill */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-[16px] font-bold tracking-tight text-slate-900">
                      {trade.market}
                    </h2>
                    <p className="mt-0.5 text-xs font-medium text-slate-500">
                      {trade.windowLabel}
                    </p>
                  </div>

                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-xs font-bold tracking-tight ${
                      isUp
                        ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200/80'
                        : 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-200/80'
                    }`}
                  >
                    {isUp ? (
                      <ArrowUpRight size={14} strokeWidth={2.5} />
                    ) : (
                      <ArrowDownRight size={14} strokeWidth={2.5} />
                    )}
                    {trade.side}
                  </span>
                </div>

                {/* Row 2: Live Unrealized PnL Pulse */}
                <div
                  className={`flex items-center justify-between rounded-[16px] px-4 py-3.5 ${
                    isProfit ? 'bg-emerald-50/70' : 'bg-red-50/70'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="relative flex h-2 w-2 shrink-0">
                      <span
                        className={`animate-ping-slow absolute inline-flex h-full w-full rounded-full opacity-75 ${
                          isProfit ? 'bg-emerald-400' : 'bg-red-400'
                        }`}
                      />
                      <span
                        className={`relative inline-flex h-2 w-2 rounded-full ${
                          isProfit ? 'bg-emerald-500' : 'bg-red-500'
                        }`}
                      />
                    </span>
                    <span className="text-xs font-semibold text-slate-600">
                      Unrealized PnL
                    </span>
                  </div>

                  <div className="flex items-baseline gap-2 tabular-nums">
                    <span
                      className={`text-[18px] font-extrabold tracking-tight ${
                        isProfit ? 'text-emerald-600' : 'text-red-600'
                      }`}
                    >
                      {formatMoney(trade.unrealizedPnlUsd, currency, {
                        signed: true,
                      })}
                    </span>
                    <span
                      className={`text-xs font-bold ${
                        isProfit ? 'text-emerald-600/80' : 'text-red-600/80'
                      }`}
                    >
                      {trade.unrealizedPnlPct >= 0 ? '+' : ''}
                      {trade.unrealizedPnlPct.toFixed(1)}%
                    </span>
                  </div>
                </div>

                {/* Row 3: Entry, Stake & Countdown */}
                <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
                  <div className="flex items-center gap-4">
                    <div>
                      <span className="block text-[11px] font-medium text-slate-400">
                        Entry
                      </span>
                      <span className="font-mono text-[13px] font-semibold tabular-nums text-slate-800">
                        {trade.entryCents}¢
                      </span>
                    </div>
                    <div className="h-6 w-px bg-slate-100" aria-hidden="true" />
                    <div>
                      <span className="block text-[11px] font-medium text-slate-400">
                        Stake
                      </span>
                      <span className="font-mono text-[13px] font-semibold tabular-nums text-slate-800">
                        {formatDualStake(trade.stakeUsd)}
                      </span>
                    </div>
                  </div>

                  <div className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1.5 font-mono text-[12px] font-semibold tabular-nums text-slate-700">
                    <Clock3 size={13} className="text-indigo-500" />
                    <span className="whitespace-nowrap">
                      {formatCountdown(liveSecondsLeft)} left
                    </span>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
