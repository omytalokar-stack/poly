import {
  CheckCircle2,
  XCircle,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  ShieldAlert,
  Gauge,
} from 'lucide-react';
import { MarketScansPanel } from '../components/MarketScansPanel';
import { formatRelativeTime, formatSpotPrice } from '../utils/format';
import type { CurrencyCode, SignalsPayload, TradingMode } from '../types/trading';

interface SignalsViewProps {
  signals: SignalsPayload | null;
  loading: boolean;
  currency: CurrencyCode;
  mode: TradingMode;
}

export function SignalsView({ signals, loading, currency, mode }: SignalsViewProps) {
  if (loading && !signals) {
    return (
      <div className="flex flex-col gap-4 px-4 pt-5 pb-28 md:gap-6 md:px-8 md:pt-8 md:pb-8">
        <div className="h-7 w-32 animate-pulse rounded-lg bg-slate-200/70" />
        <div className="surface-card h-56 animate-pulse p-5" />
        <div className="surface-card h-40 animate-pulse p-5" />
        <div className="surface-card h-36 animate-pulse p-5" />
      </div>
    );
  }

  if (!signals) return null;

  const isUpConsensus = signals.consensusSide === 'UP';
  const meetsRule = signals.consensusCount >= signals.consensusRule;
  const gate = signals.confirmationGate;

  return (
    <div className="animate-fade-up flex flex-col gap-4 px-4 pt-5 pb-28 md:gap-6 md:px-8 md:pt-8 md:pb-8">
      {/* Compact Header */}
      <header className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight text-slate-900">
            Signals
          </h1>
          <p className="mt-0.5 text-xs font-medium text-slate-500">
            {signals.coin} Spot{' '}
            <span className="font-mono font-semibold tabular-nums text-slate-700">
            {formatSpotPrice(signals.btcPrice)}
            </span>{' '}
            · Beat{' '}
            <span className="font-mono tabular-nums text-slate-600">
              {formatSpotPrice(signals.priceToBeat)}
            </span>
          </p>
        </div>
        <span className="shrink-0 whitespace-nowrap text-[11px] font-medium text-slate-400">
          {formatRelativeTime(signals.updatedAt)}
        </span>
      </header>

      <MarketScansPanel
        scans={signals.scans}
        riskGuard={signals.riskGuard}
        currency={currency}
        mode={mode}
      />

      {/* 1. 5m Consensus Meter */}
      <section className="surface-card flex flex-col gap-4 p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-bold tracking-tight text-slate-900">
              {signals.timeframe} Consensus Meter
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Target rule: {signals.consensusRule}/6 agreeing indicators
            </p>
          </div>

          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold tabular-nums ${
              isUpConsensus
                ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200/80'
                : 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-200/80'
            }`}
          >
            {isUpConsensus ? (
              <ArrowUpRight size={14} strokeWidth={2.5} />
            ) : (
              <ArrowDownRight size={14} strokeWidth={2.5} />
            )}
            {signals.consensusCount}/{signals.consensusTotal} {signals.consensusSide}
          </span>
        </div>

        {/* 6-segment progress bar */}
        <div className="grid grid-cols-6 gap-1.5" aria-label="Consensus progress">
          {Array.from({ length: signals.consensusTotal }).map((_, idx) => {
            const active = idx < signals.consensusCount;
            return (
              <div
                key={idx}
                className={`h-2 rounded-full transition-colors duration-300 ${
                  active
                    ? isUpConsensus
                      ? 'bg-emerald-500'
                      : 'bg-red-500'
                    : 'bg-slate-100'
                }`}
              />
            );
          })}
        </div>

        {/* 6 Indicator Pill Badges */}
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
          {signals.indicators.map((ind) => {
            const isUp = ind.vote === 'UP';
            const isDown = ind.vote === 'DOWN';
            return (
              <div
                key={ind.id}
                className={`flex flex-col gap-1 rounded-[14px] border px-3 py-2.5 transition-colors ${
                  isUp
                    ? 'border-emerald-200/70 bg-emerald-50/45'
                    : isDown
                      ? 'border-red-200/70 bg-red-50/45'
                      : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate text-[12px] font-semibold text-slate-800">
                    {ind.name}
                  </span>
                  <span
                    className={`inline-flex shrink-0 items-center gap-0.5 text-[10px] font-bold ${
                      isUp
                        ? 'text-emerald-700'
                        : isDown
                          ? 'text-red-700'
                          : 'text-slate-500'
                    }`}
                  >
                    {isUp ? (
                      <ArrowUpRight size={11} strokeWidth={2.5} />
                    ) : isDown ? (
                      <ArrowDownRight size={11} strokeWidth={2.5} />
                    ) : (
                      <Minus size={11} />
                    )}
                    {ind.vote}
                  </span>
                </div>
                <span className="font-mono text-[11px] font-medium tabular-nums text-slate-500">
                  {ind.value}
                </span>
              </div>
            );
          })}
        </div>

        <p className="text-[11px] font-medium text-slate-500">
          {meetsRule
            ? `Threshold met (${signals.consensusCount}/6) — waiting on 1m confirmation gate`
            : `Below ${signals.consensusRule}/6 threshold — holding entries`}
        </p>
      </section>

      {/* 2. 1m Confirmation Gate Card */}
      <section className="surface-card flex flex-col gap-3.5 p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-bold tracking-tight text-slate-900">
            1m Confirmation Gate
          </h2>
          <span className="text-[11px] font-semibold text-indigo-600">
            {[
              gate.directionMatch.passed,
              gate.validVolume.passed,
              gate.trapDetector.passed,
            ].filter(Boolean).length}
            /3 passed
          </span>
        </div>

        <div className="flex flex-col gap-2">
          {[gate.directionMatch, gate.validVolume, gate.trapDetector].map(
            (chip) => (
              <div
                key={chip.label}
                className={`flex items-center justify-between gap-3 rounded-[14px] border px-3.5 py-2.5 ${
                  chip.passed
                    ? 'border-emerald-200/75 bg-emerald-50/45'
                    : 'border-red-200/75 bg-red-50/50'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {chip.passed ? (
                      <CheckCircle2
                        size={16}
                        className="shrink-0 text-emerald-600"
                      />
                    ) : (
                      <XCircle size={16} className="shrink-0 text-red-600" />
                    )}
                    <span className="text-[13px] font-semibold text-slate-900">
                      {chip.label}
                    </span>
                  </div>
                  <p className="mt-0.5 pl-6 text-[11px] text-slate-500">
                    {chip.detail}
                  </p>
                </div>

                <span
                  className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    chip.passed
                      ? 'bg-emerald-100/80 text-emerald-700'
                      : 'bg-red-100/80 text-red-700'
                  }`}
                >
                  {chip.passed ? 'Pass' : 'Fail'}
                </span>
              </div>
            ),
          )}
        </div>
      </section>

      {/* 3. Current Polymarket Odds Card */}
      <section className="surface-card flex flex-col gap-3.5 p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gauge size={16} className="text-indigo-500" />
            <h2 className="text-[15px] font-bold tracking-tight text-slate-900">
              Current Polymarket Odds
            </h2>
          </div>
          <span className="whitespace-nowrap font-mono text-[11px] font-semibold tabular-nums text-slate-500">
            Spread {signals.odds.spreadCents}¢
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-[16px] bg-emerald-50/70 px-4 py-3.5">
            <span className="text-[11px] font-semibold text-emerald-700">
              Up Shares
            </span>
            <p className="mt-1 font-mono text-[24px] font-extrabold leading-none tabular-nums text-emerald-700">
              {signals.odds.upCents}¢
            </p>
          </div>
          <div className="rounded-[16px] bg-red-50/70 px-4 py-3.5">
            <span className="text-[11px] font-semibold text-red-700">
              Down Shares
            </span>
            <p className="mt-1 font-mono text-[24px] font-extrabold leading-none tabular-nums text-red-700">
              {signals.odds.downCents}¢
            </p>
          </div>
        </div>

        {/* Visual split bar */}
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full bg-emerald-500 transition-all duration-300"
            style={{ width: `${signals.odds.upCents}%` }}
          />
          <div
            className="h-full bg-red-500 transition-all duration-300"
            style={{ width: `${signals.odds.downCents}%` }}
          />
        </div>
      </section>

      {/* 4. Last Skip Reason Badge */}
      <section className="surface-card flex items-start justify-between gap-3 p-4">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            <ShieldAlert size={16} />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-slate-400">
              Last Skip Reason
            </p>
            {signals.lastSkip ? (
              <>
                <span className="mt-1 inline-flex rounded-full bg-amber-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200/80">
                  {signals.lastSkip.code}
                </span>
                <p className="mt-1 text-xs text-slate-500">
                  {signals.lastSkip.message}
                </p>
              </>
            ) : (
              <p className="mt-0.5 text-xs font-medium text-slate-600">
                No skip logs recorded
              </p>
            )}
          </div>
        </div>
        {signals.lastSkip && (
          <span className="shrink-0 whitespace-nowrap text-[11px] text-slate-400">
            {formatRelativeTime(signals.lastSkip.at)}
          </span>
        )}
      </section>
    </div>
  );
}
