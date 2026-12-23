import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ArrowUpRight,
  ArrowDownRight,
  Clock3,
  Inbox,
} from 'lucide-react';
import { fetchHistory } from '../services/api';
import { formatMoney } from '../utils/format';
import type {
  CurrencyCode,
  HistoryRange,
  HistoryResponse,
  HistorySide,
} from '../types/trading';

interface HistoryViewProps {
  currency: CurrencyCode;
  onBack: () => void;
}

const TIME_RANGES: Array<{ id: HistoryRange; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'year', label: 'Year' },
];

export function HistoryView({ currency, onBack }: HistoryViewProps) {
  const [side, setSide] = useState<HistorySide>('profit');
  const [range, setRange] = useState<HistoryRange>('today');
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    fetchHistory({ side, range })
      .then((res) => {
        if (!active) return;
        setData(res);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load history');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [side, range]);

  const isProfitTab = side === 'profit';

  return (
    <div className="animate-fade-up flex flex-col gap-4 px-4 pt-5 pb-28 md:gap-6 md:px-8 md:pt-8 md:pb-8">
      {/* Header with Back Button */}
      <header className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Orders"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white text-slate-700 shadow-sm ring-1 ring-slate-200/80 transition-all hover:bg-slate-50 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <ChevronLeft size={20} />
        </button>
        <div>
          <h1 className="text-[20px] font-extrabold leading-tight tracking-tight text-slate-900">
            Trade History
          </h1>
          <p className="text-[11px] font-medium text-slate-500">
            Closed Polymarket BTC 5m positions
          </p>
        </div>
      </header>

      {/* Two Separate Top Tabs: Profit Orders & Loss Orders */}
      <div className="grid grid-cols-2 gap-1.5 rounded-[18px] bg-slate-200/65 p-1">
        <button
          type="button"
          onClick={() => setSide('profit')}
          className={`min-h-[42px] whitespace-nowrap rounded-[14px] px-3 text-[13px] font-bold transition-all ${
            isProfitTab
              ? 'bg-white text-emerald-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Profit Orders
        </button>
        <button
          type="button"
          onClick={() => setSide('loss')}
          className={`min-h-[42px] whitespace-nowrap rounded-[14px] px-3 text-[13px] font-bold transition-all ${
            !isProfitTab
              ? 'bg-white text-red-600 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Loss Orders
        </button>
      </div>

      {/* Time Filter Pills */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
        {TIME_RANGES.map((item) => {
          const active = range === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setRange(item.id)}
              className={`min-h-[38px] flex-1 whitespace-nowrap rounded-full px-3.5 text-xs font-semibold transition-all ${
                active
                  ? 'bg-indigo-500 text-white shadow-sm shadow-indigo-500/25'
                  : 'bg-white text-slate-600 ring-1 ring-slate-200/80 hover:bg-slate-50'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Summary Banner */}
      <section
        className={`rounded-[20px] px-5 py-4 border ${
          isProfitTab
            ? 'border-emerald-200/80 bg-emerald-50/80'
            : 'border-red-200/80 bg-red-50/80'
        }`}
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <p
              className={`text-xs font-semibold ${
                isProfitTab ? 'text-emerald-800' : 'text-red-800'
              }`}
            >
              Total {isProfitTab ? 'Profit' : 'Loss'} ·{' '}
              {TIME_RANGES.find((r) => r.id === range)?.label}
            </p>
            <p
              className={`mt-1 font-mono text-[26px] font-extrabold leading-none tracking-tight tabular-nums ${
                isProfitTab ? 'text-emerald-700' : 'text-red-600'
              }`}
            >
              {data
                ? formatMoney(
                    isProfitTab ? data.totalUsd : -data.totalUsd,
                    currency,
                    { signed: true },
                  )
                : '—'}
            </p>
          </div>
          <span
            className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-bold tabular-nums ${
              isProfitTab
                ? 'bg-white/80 text-emerald-700'
                : 'bg-white/80 text-red-600'
            }`}
          >
            {data ? `${data.tradeCount} orders` : '…'}
          </span>
        </div>
      </section>

      {/* Closed Trades List */}
      <section className="flex flex-col gap-3" aria-label="Closed orders list">
        {loading ? (
          Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="surface-card h-28 animate-pulse p-4" />
          ))
        ) : error ? (
          <div className="surface-card p-6 text-center text-xs font-medium text-red-600">
            {error}
          </div>
        ) : !data || data.trades.length === 0 ? (
          <div className="surface-card flex flex-col items-center justify-center px-6 py-12 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
              <Inbox size={22} />
            </div>
            <p className="text-sm font-semibold text-slate-700">
              No {isProfitTab ? 'profit' : 'loss'} orders in this period
            </p>
          </div>
        ) : (
          data.trades.map((trade) => {
            const isUp = trade.side === 'UP';
            const isWin = trade.outcome === 'profit';

            return (
              <article
                key={trade.id}
                className="surface-card flex flex-col gap-3 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                        isUp
                          ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200/80'
                          : 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-200/80'
                      }`}
                    >
                      {isUp ? (
                        <ArrowUpRight size={13} strokeWidth={2.5} />
                      ) : (
                        <ArrowDownRight size={13} strokeWidth={2.5} />
                      )}
                      {trade.side}
                    </span>

                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-bold text-slate-900">
                        {trade.market}
                      </p>
                      <p className="flex items-center gap-1 text-[11px] text-slate-500">
                        <Clock3 size={11} />
                        {trade.dateLabel} · {trade.timeLabel}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`shrink-0 font-mono text-[16px] font-extrabold tabular-nums ${
                      isWin ? 'text-emerald-600' : 'text-red-600'
                    }`}
                  >
                    {formatMoney(trade.netPnlUsd, currency, { signed: true })}
                  </span>
                </div>

                {/* Entry & Payout stats row */}
                <div className="flex items-center gap-5 border-t border-slate-100 pt-2.5 text-xs">
                  <div>
                    <span className="text-[11px] text-slate-400">Entry</span>
                    <span className="ml-1.5 font-mono font-semibold tabular-nums text-slate-700">
                      {trade.entryCents}¢
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-400">Payout</span>
                    <span className="ml-1.5 font-mono font-semibold tabular-nums text-slate-700">
                      {trade.payoutCents}¢
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-400">Stake</span>
                    <span className="ml-1.5 font-mono font-semibold tabular-nums text-slate-700">
                      {formatMoney(trade.stakeUsd, currency)}
                    </span>
                  </div>
                </div>

                {/* Exact Basis / Reason */}
                <div className="rounded-[12px] bg-slate-50 px-3 py-2 text-[11px] font-medium text-slate-600">
                  <span className="font-mono">{trade.basis}</span>
                </div>
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
