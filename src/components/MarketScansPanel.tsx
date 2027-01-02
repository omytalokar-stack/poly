import { Activity, ShieldAlert, ShieldCheck } from 'lucide-react';
import { formatMoney, formatUsdBalance } from '../utils/format';
import type {
  CurrencyCode,
  MarketScan,
  RiskGuardState,
  TradingMode,
} from '../types/trading';

interface MarketScansPanelProps {
  scans: MarketScan[];
  riskGuard: RiskGuardState | null;
  currency: CurrencyCode;
  mode: TradingMode;
}

export function MarketScansPanel({
  scans,
  riskGuard,
  currency,
  mode,
}: MarketScansPanelProps) {
  const lossUsed = riskGuard
    ? Math.min(
        100,
        Math.max(0, (-riskGuard.dailyNetRealizedUsd / riskGuard.dailyMaxLossUsd) * 100),
      )
    : 0;

  return (
    <>
      <section
        className="surface-card flex flex-col gap-3 p-4"
        aria-label={
          mode === 'live'
            ? 'Live trading risk guard'
            : 'Daily paper trading risk guard'
        }
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {riskGuard?.blocked ? (
              <ShieldAlert size={17} className="text-red-500" />
            ) : (
              <ShieldCheck size={17} className="text-emerald-500" />
            )}
            <h2 className="text-sm font-bold text-slate-900">Risk Guard</h2>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
              mode === 'live'
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-amber-50 text-amber-700'
            }`}>
              {mode === 'live' ? 'Live Mode' : 'Paper Mode'}
            </span>
          </div>
          {mode === 'paper' && (
            <span className="whitespace-nowrap text-[11px] font-semibold tabular-nums text-slate-600">
              Open {riskGuard?.openPositions ?? 0} / {riskGuard?.maxOpenPositions ?? 3}
            </span>
          )}
        </div>

        {mode === 'live' ? (
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-500">
              Available live buying power
            </span>
            <span className="font-mono text-sm font-bold tabular-nums text-slate-800">
              {typeof riskGuard?.availableBalanceUsd === 'number'
                ? formatUsdBalance(riskGuard.availableBalanceUsd)
                : 'Balance not checked'}
            </span>
          </div>
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-500">
                Today&apos;s realized P&amp;L
              </span>
              <span
                className={`font-mono text-sm font-bold tabular-nums ${
                  (riskGuard?.dailyNetRealizedUsd ?? 0) < 0
                    ? 'text-red-600'
                    : 'text-emerald-600'
                }`}
              >
                {formatMoney(riskGuard?.dailyNetRealizedUsd ?? 0, currency, {
                  signed: true,
                })}
                <span className="ml-1.5 text-[10px] font-semibold text-slate-400">
                  / −{formatMoney(riskGuard?.dailyMaxLossUsd ?? 15, currency)}
                </span>
              </span>
            </div>

            <div
              className="h-2 overflow-hidden rounded-full bg-slate-100"
              role="progressbar"
              aria-label="Daily loss limit used"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(lossUsed)}
            >
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  riskGuard?.blocked ? 'bg-red-500' : 'bg-emerald-500'
                }`}
                style={{ width: `${lossUsed}%` }}
              />
            </div>
          </>
        )}

        {riskGuard?.blockReason && (
          <p className="text-[11px] font-semibold text-red-600">
            New {mode} entries paused: {riskGuard.blockReason}
          </p>
        )}
      </section>

      <section className="flex flex-col gap-3" aria-label="Active market scans">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2">
            <Activity size={16} className="text-indigo-500" />
            <h2 className="text-sm font-bold text-slate-900">Market Scanner</h2>
          </div>
          <span className="text-[11px] font-medium text-slate-400">
            {scans.length} active
          </span>
        </div>

        {scans.length === 0 ? (
          <div className="surface-card px-4 py-5 text-center text-xs font-medium text-slate-500">
            Waiting for active Polymarket crypto markets…
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {scans.map((scan) => {
              const statusClass =
                scan.status === 'ready'
                  ? 'bg-emerald-50 text-emerald-700'
                  : scan.status === 'blocked'
                    ? 'bg-amber-50 text-amber-700'
                    : 'bg-red-50 text-red-700';
              const sideClass =
                scan.consensusSide === 'UP'
                  ? 'text-emerald-700'
                  : 'text-red-700';

              return (
                <article
                  key={scan.id}
                  className="surface-card flex min-w-0 flex-col gap-2.5 p-3.5"
                  title={scan.statusMessage || scan.marketLabel}
                >
                  <div className="flex items-start justify-between gap-1">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold tracking-tight text-slate-900">
                        {scan.coin}
                      </p>
                      <p className="text-[10px] font-semibold text-slate-400">
                        {scan.timeframe} market
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-bold uppercase ${statusClass}`}
                    >
                      {scan.status}
                    </span>
                  </div>

                  <p className={`font-mono text-sm font-extrabold tabular-nums ${sideClass}`}>
                    {scan.consensusCount}/{scan.consensusTotal} {scan.consensusSide}
                  </p>

                  <div className="flex items-center justify-between gap-1 border-t border-slate-100 pt-2 text-[10px] font-semibold tabular-nums">
                    <span className="text-emerald-700">UP {scan.upCents}¢</span>
                    <span className="text-red-600">DOWN {scan.downCents}¢</span>
                  </div>

                  {scan.lastSkipCode && (
                    <p className="truncate font-mono text-[9px] font-medium text-slate-400">
                      {scan.lastSkipCode}
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
