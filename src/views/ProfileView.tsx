import { useEffect, useState } from 'react';
import {
  Power,
  Wifi,
  Database,
  Server,
  BrainCircuit,
  SlidersHorizontal,
  Download,
  Trash2,
  RefreshCw,
  Clock,
  ShieldCheck,
  Camera,
  Bot,
} from 'lucide-react';
import { InstallAppCard } from '../components/InstallAppCard';
import {
  formatMoney,
  formatRelativeTime,
  formatSnapshotCountdown,
  formatUsdBalance,
} from '../utils/format';
import type {
  BotSettings,
  ConsensusRule,
  CurrencyCode,
  HealthStatus,
  PollingIntervalSec,
  ProfileState,
  TradingMode,
} from '../types/trading';

interface ProfileViewProps {
  profile: ProfileState | null;
  currency: CurrencyCode;
  loading: boolean;
  onToggleBot: (running: boolean) => Promise<void>;
  onToggleMode: (mode: TradingMode) => Promise<void>;
  onUpdateSettings: (partial: Partial<BotSettings>) => Promise<void>;
  onRunSnapshot: () => Promise<void>;
  onTestConnections: () => Promise<void>;
  onExportCsv: () => Promise<void>;
  onClearSkipLogs: () => Promise<void>;
}

const AVATAR_SRC = '/src/assets/images/money_bot_avatar_1797761028608.jpg';

function statusDotColor(status: HealthStatus): string {
  if (status === 'healthy') return 'bg-emerald-500';
  if (status === 'degraded') return 'bg-amber-500';
  return 'bg-red-500';
}

function statusPingColor(status: HealthStatus): string {
  if (status === 'healthy') return 'bg-emerald-400';
  if (status === 'degraded') return 'bg-amber-400';
  return 'bg-red-400';
}

export function ProfileView({
  profile,
  currency,
  loading,
  onToggleBot,
  onToggleMode,
  onUpdateSettings,
  onRunSnapshot,
  onTestConnections,
  onExportCsv,
  onClearSkipLogs,
}: ProfileViewProps) {
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [testingConns, setTestingConns] = useState(false);
  const [runningSnapshot, setRunningSnapshot] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    }, 1000);
    return () => clearInterval(id);
  }, []);

  if (loading && !profile) {
    return (
      <div className="flex flex-col gap-4 px-4 pt-5 pb-28 md:gap-6 md:px-8 md:pt-8 md:pb-8">
        <div className="surface-card h-36 animate-pulse p-5" />
        <div className="surface-card h-64 animate-pulse p-5" />
        <div className="surface-card h-56 animate-pulse p-5" />
      </div>
    );
  }

  if (!profile) return null;

  const { settings, brain, connections, botRunning, mode } = profile;
  const isLive = mode === 'live';

  const handleTestConnections = async () => {
    setTestingConns(true);
    try {
      await onTestConnections();
    } finally {
      setTestingConns(false);
    }
  };

  const handleRunSnapshot = async () => {
    setRunningSnapshot(true);
    try {
      await onRunSnapshot();
    } finally {
      setRunningSnapshot(false);
    }
  };

  const handleExport = async () => {
    setExportingCsv(true);
    try {
      await onExportCsv();
    } finally {
      setExportingCsv(false);
    }
  };

  const handleClearLogs = async () => {
    setClearingLogs(true);
    try {
      await onClearSkipLogs();
    } finally {
      setClearingLogs(false);
    }
  };

  const handleToggleMode = async (nextMode: TradingMode) => {
    if (nextMode === mode || switchingMode) return;
    if (
      nextMode === 'live' &&
      !window.confirm(
        'Enable Live Mode? The bot can place real Polymarket US orders using available USD buying power. This cannot withdraw or transfer funds.',
      )
    ) {
      return;
    }
    setSwitchingMode(true);
    try {
      await onToggleMode(nextMode);
    } finally {
      setSwitchingMode(false);
    }
  };

  return (
    <div className="animate-fade-up flex flex-col gap-4 px-4 pt-5 pb-28 md:grid md:grid-cols-2 md:items-start md:gap-6 md:px-8 md:pt-8 md:pb-8">
      {/* Page Title */}
      <header className="flex items-end justify-between md:col-span-2">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight text-slate-900">
            Profile
          </h1>
          <p className="mt-0.5 text-xs font-medium text-slate-500">
            Settings, connections &amp; brain health
          </p>
        </div>
      </header>

      {/* 1. Identity Header Card */}
      <section className="surface-card flex flex-col gap-4 p-5 md:col-span-2">
        <div className="flex items-center gap-3.5">
          {/* Cute Avatar with fallback */}
          <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-[20px] bg-gradient-to-br from-emerald-50 via-white to-indigo-50 ring-2 ring-indigo-100">
            {!avatarFailed ? (
              <img
                src={AVATAR_SRC}
                alt="money bot avatar"
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-indigo-500">
                <Bot size={28} />
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="text-[20px] font-extrabold tracking-tight text-slate-900">
                money
              </h2>
              <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-600">
                BTC 5m
              </span>
            </div>

            <div className="mt-2">
              <div className="inline-flex rounded-xl bg-slate-100 p-1">
                {(['paper', 'live'] as TradingMode[]).map((nextMode) => (
                  <button
                    key={nextMode}
                    type="button"
                    aria-pressed={mode === nextMode}
                    disabled={switchingMode}
                    onClick={() => void handleToggleMode(nextMode)}
                    className={`min-h-[34px] rounded-lg px-3 text-xs font-bold transition-all disabled:cursor-wait disabled:opacity-60 ${
                      mode === nextMode
                        ? nextMode === 'live'
                          ? 'bg-emerald-500 text-white shadow-sm'
                          : 'bg-amber-500 text-white shadow-sm'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {nextMode === 'live' ? 'Live Mode' : 'Paper Mode'}
                  </button>
                ))}
              </div>
              <p className="mt-1 text-[10px] font-medium text-slate-500">
                {isLive
                  ? `Real orders enabled · Live USD buying power: ${
                      profile.liveBalanceUsd === null
                        ? 'not checked'
                        : formatUsdBalance(profile.liveBalanceUsd)
                    }`
                  : 'Simulated orders only'}
              </p>
            </div>
          </div>
        </div>

        {/* Master Bot Switch */}
        <div className="flex items-center justify-between gap-3 rounded-[16px] bg-slate-50 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                botRunning
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-slate-200 text-slate-500'
              }`}
            >
              <Power size={17} />
            </div>
            <div>
              <p className="text-[13px] font-bold text-slate-900">
                Master Bot Switch
              </p>
              <p className="text-[11px] font-medium text-slate-500">
                {botRunning
                  ? 'Running — scanning every 5m round'
                  : 'Paused — no new orders placed'}
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={botRunning}
            aria-label="Toggle master bot switch"
            onClick={() => onToggleBot(!botRunning)}
            className={`relative inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 ${
              botRunning ? 'bg-emerald-500' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${
                botRunning ? 'translate-x-7' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </section>

      {/* 2. Live Connections & APIs Health Card */}
      <section className="surface-card flex flex-col gap-3.5 p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wifi size={16} className="text-indigo-500" />
            <h2 className="text-[15px] font-bold tracking-tight text-slate-900">
              Live Connections &amp; APIs
            </h2>
          </div>
          <span className="text-[11px] font-semibold text-emerald-600">
            {connections.filter((c) => c.status === 'healthy').length}/
            {connections.length} online
          </span>
        </div>

        <div className="flex flex-col divide-y divide-slate-100">
          {connections.map((conn) => {
            const Icon =
              conn.id === 'mongo'
                ? Database
                : conn.id === 'render'
                  ? Server
                  : Wifi;

            return (
              <div
                key={conn.id}
                className="flex flex-col gap-2 py-3 first:pt-1 last:pb-0"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="relative flex h-2.5 w-2.5 shrink-0">
                      <span
                        className={`animate-ping-slow absolute inline-flex h-full w-full rounded-full opacity-60 ${statusPingColor(
                          conn.status,
                        )}`}
                      />
                      <span
                        className={`relative inline-flex h-2.5 w-2.5 rounded-full ${statusDotColor(
                          conn.status,
                        )}`}
                      />
                    </span>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Icon size={13} className="shrink-0 text-slate-400" />
                        <p className="truncate text-[13px] font-semibold text-slate-900">
                          {conn.name}
                        </p>
                      </div>
                      <p className="truncate text-[11px] text-slate-500">
                        {conn.endpoint}
                        {conn.uptime ? ` · Up ${conn.uptime}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0 text-right tabular-nums">
                    <p className="font-mono text-[12px] font-bold text-slate-800">
                      {conn.latencyMs} ms
                    </p>
                    <p className="text-[10px] font-medium text-slate-400">
                      {conn.lastSyncAt > 0
                        ? formatRelativeTime(conn.lastSyncAt, nowMs)
                        : 'Never synced'}
                    </p>
                  </div>
                </div>

                {/* MongoDB Atlas sleek storage bar */}
                {conn.storage && (
                  <div className="ml-5 rounded-[12px] bg-slate-50 px-3 py-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-slate-600">
                        Storage usage
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-slate-700">
                        {conn.storage.usedMb} MB / {conn.storage.totalMb} MB ·{' '}
                        {conn.storage.percent}% used
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-indigo-500 transition-all duration-300"
                        style={{
                          width: `${Math.max(2, conn.storage.percent)}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Brain & Strategy Health Card */}
      <section className="surface-card flex flex-col gap-4 p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BrainCircuit size={16} className="text-indigo-500" />
            <h2 className="text-[15px] font-bold tracking-tight text-slate-900">
              Brain &amp; Strategy Health
            </h2>
          </div>
          <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[10px] font-bold text-indigo-600">
            5m + 1m Gate
          </span>
        </div>

        {/* Consensus Rule Selector */}
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[13px] font-semibold text-slate-800">
              Consensus Rule
            </p>
            <p className="text-[11px] text-slate-500">
              Minimum agreeing 5m indicators
            </p>
          </div>
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            {([5, 6] as ConsensusRule[]).map((rule) => (
              <button
                key={rule}
                type="button"
                onClick={() => onUpdateSettings({ consensusRule: rule })}
                className={`min-h-[34px] min-w-[46px] rounded-lg px-2.5 font-mono text-xs font-bold tabular-nums transition-all ${
                  settings.consensusRule === rule
                    ? 'bg-white text-indigo-600 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {rule}/6
              </button>
            ))}
          </div>
        </div>

        {/* Multi-Timeframe Gate Badge */}
        <div className="flex items-center justify-between rounded-[14px] bg-emerald-50/60 px-3.5 py-2.5">
          <span className="text-xs font-semibold text-emerald-800">
            Multi-Timeframe Gate
          </span>
          <span className="text-xs font-bold text-emerald-700">
            5m Direction + 1m Confirm
          </span>
        </div>

        {/* Valid Volume Multiplier */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs">
            <label
              htmlFor="vol-multiplier"
              className="font-semibold text-slate-800"
            >
              Valid Volume Multiplier
            </label>
            <span className="font-mono font-bold tabular-nums text-indigo-600">
              {settings.volumeMultiplier.toFixed(2)}x avgVol20
            </span>
          </div>
          <input
            id="vol-multiplier"
            type="range"
            min="1.0"
            max="2.5"
            step="0.05"
            value={settings.volumeMultiplier}
            onChange={(e) =>
              onUpdateSettings({ volumeMultiplier: parseFloat(e.target.value) })
            }
            className="money-slider w-full"
          />
        </div>

        {/* Trap Detector Wick % */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs">
            <label
              htmlFor="trap-wick"
              className="font-semibold text-slate-800"
            >
              Trap Detector Wick %
            </label>
            <span className="font-mono font-bold tabular-nums text-indigo-600">
              ≤ {settings.trapWickPct}%
            </span>
          </div>
          <input
            id="trap-wick"
            type="range"
            min="20"
            max="75"
            step="1"
            value={settings.trapWickPct}
            onChange={(e) =>
              onUpdateSettings({ trapWickPct: parseInt(e.target.value, 10) })
            }
            className="money-slider w-full"
          />
        </div>

        {/* Metrics Row */}
        <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3.5">
          <div className="rounded-[14px] bg-slate-50 px-3 py-2.5">
            <span className="block text-[10px] font-semibold text-slate-400">
              Last Analysis Tick
            </span>
            <span className="mt-0.5 block font-mono text-[13px] font-bold tabular-nums text-slate-800">
              {formatRelativeTime(brain.lastAnalysisTickAt, nowMs)}
            </span>
          </div>
          <div className="rounded-[14px] bg-slate-50 px-3 py-2.5">
            <span className="block text-[10px] font-semibold text-slate-400">
              Signals Evaluated
            </span>
            <span className="mt-0.5 block font-mono text-[13px] font-bold tabular-nums text-slate-800">
              {brain.signalsEvaluatedToday} today
            </span>
          </div>
          <div className="rounded-[14px] bg-slate-50 px-3 py-2.5">
            <span className="block text-[10px] font-semibold text-slate-400">
              Traps Blocked
            </span>
            <span className="mt-0.5 block font-mono text-[13px] font-bold tabular-nums text-slate-800">
              {brain.trapsBlockedToday} today
            </span>
          </div>
          <div className="rounded-[14px] bg-emerald-50/70 px-3 py-2.5">
            <span className="block text-[10px] font-semibold text-emerald-700/80">
              Circuit Breaker
            </span>
            <span className="mt-0.5 inline-flex items-center gap-1 text-[13px] font-bold text-emerald-700">
              <ShieldCheck size={14} />
              {brain.circuitBreaker}
            </span>
          </div>
        </div>
      </section>

      {/* 4. Settings & Preferences Card */}
      <section className="surface-card flex flex-col gap-4 p-5">
        <div className="flex items-center gap-2">
          <SlidersHorizontal size={16} className="text-indigo-500" />
          <h2 className="text-[15px] font-bold tracking-tight text-slate-900">
            Settings &amp; Preferences
          </h2>
        </div>

        {/* Currency Toggle */}
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[13px] font-semibold text-slate-800">
              Display Currency
            </p>
            <p className="text-[11px] text-slate-500">
              Rate: ₹92.42 per $1 USD
            </p>
          </div>
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            {(['INR', 'USD'] as CurrencyCode[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => onUpdateSettings({ currency: code })}
                className={`min-h-[34px] rounded-lg px-3 text-xs font-bold transition-all ${
                  settings.currency === code
                    ? 'bg-white text-indigo-600 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {code === 'INR' ? 'INR (₹)' : 'USD ($)'}
              </button>
            ))}
          </div>
        </div>

        {/* Entry Odds Range */}
        <div className="flex flex-col gap-2 border-t border-slate-100 pt-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800">
              Entry Odds Range
            </span>
            <span className="font-mono font-bold tabular-nums text-indigo-600">
              {settings.entryMinCents}¢ – {settings.entryMaxCents}¢
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-500">Min (¢)</span>
              <input
                type="number"
                min={20}
                max={settings.entryMaxCents - 2}
                value={settings.entryMinCents}
                onChange={(e) => {
                  const val = Math.min(
                    settings.entryMaxCents - 2,
                    Math.max(20, Number(e.target.value) || 45),
                  );
                  void onUpdateSettings({ entryMinCents: val });
                }}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm font-semibold tabular-nums text-slate-800 focus:border-indigo-400 focus:bg-white focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-500">Max (¢)</span>
              <input
                type="number"
                min={settings.entryMinCents + 2}
                max={85}
                value={settings.entryMaxCents}
                onChange={(e) => {
                  const val = Math.max(
                    settings.entryMinCents + 2,
                    Math.min(85, Number(e.target.value) || 65),
                  );
                  void onUpdateSettings({ entryMaxCents: val });
                }}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm font-semibold tabular-nums text-slate-800 focus:border-indigo-400 focus:bg-white focus:outline-none"
              />
            </label>
          </div>
        </div>

        {/* Round Cutoff Timer */}
        <div className="flex flex-col gap-1.5 border-t border-slate-100 pt-3.5">
          <div className="flex items-center justify-between text-xs">
            <label
              htmlFor="round-cutoff"
              className="font-semibold text-slate-800"
            >
              Round Cutoff Timer
            </label>
            <span className="font-mono font-bold tabular-nums text-indigo-600">
              {settings.roundCutoffSec}s before close
            </span>
          </div>
          <input
            id="round-cutoff"
            type="range"
            min="15"
            max="120"
            step="5"
            value={settings.roundCutoffSec}
            onChange={(e) =>
              onUpdateSettings({ roundCutoffSec: parseInt(e.target.value, 10) })
            }
            className="money-slider w-full"
          />
        </div>

        {/* Polling Interval Selector */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3.5">
          <div>
            <p className="text-[13px] font-semibold text-slate-800">
              Polling Interval
            </p>
            <p className="text-[11px] text-slate-500">
              Pauses when tab is hidden
            </p>
          </div>
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            {([3, 5, 10] as PollingIntervalSec[]).map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => onUpdateSettings({ pollingIntervalSec: sec })}
                className={`min-h-[34px] min-w-[40px] rounded-lg px-2 font-mono text-xs font-bold tabular-nums transition-all ${
                  settings.pollingIntervalSec === sec
                    ? 'bg-white text-indigo-600 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {sec}s
              </button>
            ))}
          </div>
        </div>

        {/* 10:00 PM IST Snapshot Next Run + Run Snapshot Now */}
        <div className="flex flex-col gap-3 rounded-[16px] bg-indigo-50/70 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-bold text-indigo-900">
                <Clock size={13} className="text-indigo-600" />
                10:00 PM IST Snapshot
              </p>
              <p className="mt-0.5 text-[11px] text-indigo-700/80">
                Saved fund:{' '}
                <span className="font-mono font-bold tabular-nums">
                  {formatMoney(profile.snapshotBalanceUsd, currency)}
                </span>{' '}
                · {profile.lastSnapshotAt}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-bold tabular-nums text-indigo-700">
              Next: {formatSnapshotCountdown(profile.nextSnapshotIso, nowMs)}
            </span>

            <button
              type="button"
              disabled={runningSnapshot}
              onClick={handleRunSnapshot}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-indigo-500 px-3 text-xs font-bold text-white shadow-sm shadow-indigo-500/20 transition-all hover:bg-indigo-600 active:scale-95 disabled:opacity-60"
            >
              <Camera size={13} className={runningSnapshot ? 'animate-pulse' : ''} />
              {runningSnapshot ? 'Saving…' : 'Run Snapshot Now'}
            </button>
          </div>
        </div>
      </section>

      <InstallAppCard />

      {/* 5. Data & Maintenance Actions */}
      <section className="surface-card flex flex-col gap-2.5 p-5">
        <h2 className="mb-1 text-[15px] font-bold tracking-tight text-slate-900">
          Data &amp; Maintenance
        </h2>

        <button
          type="button"
          disabled={testingConns}
          onClick={handleTestConnections}
          className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[14px] bg-slate-900 px-4 text-xs font-bold text-white transition-all hover:bg-slate-800 active:scale-[0.98] disabled:opacity-70"
        >
          <RefreshCw size={15} className={testingConns ? 'animate-spin' : ''} />
          {testingConns ? 'Pinging all APIs…' : 'Test All Connections'}
        </button>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={exportingCsv}
            onClick={handleExport}
            className="flex min-h-[46px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[14px] border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 transition-all hover:bg-slate-50 active:scale-[0.98] disabled:opacity-60"
          >
            <Download size={14} className="shrink-0 text-indigo-500" />
            Export History (CSV)
          </button>

          <button
            type="button"
            disabled={clearingLogs}
            onClick={handleClearLogs}
            className="flex min-h-[46px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[14px] border border-red-200/80 bg-red-50/50 px-3 text-xs font-bold text-red-600 transition-all hover:bg-red-50 active:scale-[0.98] disabled:opacity-60"
          >
            <Trash2 size={14} className="shrink-0" />
            Clear Old Skip Logs
          </button>
        </div>
      </section>
    </div>
  );
}
