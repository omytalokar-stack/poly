import {
  TrendingUp,
  TrendingDown,
  WalletCards,
  History,
  ChevronRight,
  Clock,
} from 'lucide-react';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { formatMoney, formatRelativeTime } from '../utils/format';
import type { CurrencyCode, OrdersSummary } from '../types/trading';

interface OrdersViewProps {
  summary: OrdersSummary | null;
  currency: CurrencyCode;
  loading: boolean;
  onOpenHistory: () => void;
}

export function OrdersView({
  summary,
  currency,
  loading,
  onOpenHistory,
}: OrdersViewProps) {
  if (loading && !summary) {
    return (
      <div className="flex flex-col gap-4 px-4 pt-5 pb-28 md:gap-6 md:px-8 md:pt-8 md:pb-8">
        <div className="h-7 w-32 animate-pulse rounded-lg bg-slate-200/70" />
        <div className="grid grid-cols-2 gap-3">
          <div className="surface-card h-28 animate-pulse p-5" />
          <div className="surface-card h-28 animate-pulse p-5" />
        </div>
        <div className="surface-card h-44 animate-pulse p-5" />
        <div className="surface-card h-28 animate-pulse p-5" />
      </div>
    );
  }

  if (!summary) return null;

  const totalTrades = summary.todayWins + summary.todayLosses;
  const winRate =
    totalTrades > 0 ? Math.round((summary.todayWins / totalTrades) * 100) : 0;

  return (
    <div className="animate-fade-up flex flex-col gap-4 px-4 pt-5 pb-28 md:gap-6 md:px-8 md:pt-8 md:pb-8">
      {/* Header */}
      <header className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight text-slate-900">
            Orders
          </h1>
          <p className="mt-0.5 text-xs font-medium text-slate-500">
            Today&apos;s scoreboard · {winRate}% win rate
          </p>
        </div>
        <span className="shrink-0 whitespace-nowrap text-[11px] font-medium text-slate-400">
          {formatRelativeTime(summary.updatedAt)}
        </span>
      </header>

      {/* Top Summary Cards: Win Count & Loss Count */}
      <section className="grid grid-cols-2 gap-3" aria-label="Today trade counts">
        <div className="surface-card flex flex-col justify-between p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">
              Profitable
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <TrendingUp size={15} />
            </span>
          </div>
          <div className="mt-3 flex items-baseline gap-1.5">
            <span className="font-mono text-[32px] font-extrabold leading-none tabular-nums text-emerald-600">
              {summary.todayWins}
            </span>
            <span className="text-xs font-semibold text-slate-400">wins</span>
          </div>
        </div>

        <div className="surface-card flex flex-col justify-between p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">
              Loss Trades
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-red-50 text-red-600">
              <TrendingDown size={15} />
            </span>
          </div>
          <div className="mt-3 flex items-baseline gap-1.5">
            <span className="font-mono text-[32px] font-extrabold leading-none tabular-nums text-red-500">
              {summary.todayLosses}
            </span>
            <span className="text-xs font-semibold text-slate-400">losses</span>
          </div>
        </div>
      </section>

      {/* Live PnL Ticker Card (TOP = Live Available Profit, BOTTOM = Live Loss) */}
      <section
        className="surface-card overflow-hidden p-2"
        aria-label="Live PnL ticker"
      >
        {/* TOP ROW: Live Available Profit */}
        <div className="flex items-center justify-between gap-3 rounded-[16px] bg-emerald-50/75 px-4 py-4">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="animate-ping-slow absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              <span className="text-xs font-semibold text-emerald-800">
                Live Available Profit
              </span>
            </div>
            <span className="pl-4 text-[11px] font-medium text-emerald-700/75">
              Realized + active upside
            </span>
          </div>

          <AnimatedNumber
            value={summary.liveAvailableProfitUsd}
            formatter={(val) =>
              formatMoney(val, currency, { signed: true, decimals: 2 })
            }
            className="font-mono text-[22px] font-extrabold tracking-tight text-emerald-600"
          />
        </div>

        <div className="h-2" />

        {/* BOTTOM ROW: Live Loss */}
        <div className="flex items-center justify-between gap-3 rounded-[16px] bg-red-50/75 px-4 py-4">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="animate-ping-slow absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
              </span>
              <span className="text-xs font-semibold text-red-800">
                Live Loss
              </span>
            </div>
            <span className="pl-4 text-[11px] font-medium text-red-700/75">
              Settled + active drawdown
            </span>
          </div>

          <AnimatedNumber
            value={-Math.abs(summary.liveLossUsd)}
            formatter={(val) =>
              formatMoney(val, currency, { signed: true, decimals: 2 })
            }
            className="font-mono text-[22px] font-extrabold tracking-tight text-red-600"
          />
        </div>
      </section>

      {/* Daily 10:00 PM IST Fund Snapshot Card */}
      <section className="surface-card flex flex-col gap-3 p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <WalletCards size={18} />
            </div>
            <div>
              <h2 className="text-[14px] font-bold tracking-tight text-slate-900">
                {summary.snapshot10PmLabel}
              </h2>
              <p className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-slate-500">
                <Clock size={11} />
                {summary.snapshot10PmTakenAt}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-baseline justify-between border-t border-slate-100 pt-3">
          <span className="font-mono text-[26px] font-extrabold tracking-tight tabular-nums text-slate-900">
            {formatMoney(summary.snapshot10PmUsd, currency)}
          </span>
          <span className="text-[11px] font-semibold text-indigo-600">
            Daily 10:00 PM IST
          </span>
        </div>
      </section>

      {/* Prominent History Navigation Button */}
      <button
        type="button"
        onClick={onOpenHistory}
        className="flex min-h-[56px] w-full items-center justify-between rounded-[20px] bg-indigo-500 px-5 py-3.5 text-left text-white shadow-lg shadow-indigo-500/25 transition-all duration-150 hover:bg-indigo-600 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15">
            <History size={18} />
          </div>
          <div>
            <span className="block text-[15px] font-bold leading-tight">
              History
            </span>
            <span className="block text-[11px] font-medium text-indigo-100">
              Profit &amp; Loss trade logs with entry basis
            </span>
          </div>
        </div>
        <ChevronRight size={20} className="shrink-0 text-indigo-100" />
      </button>
    </div>
  );
}
