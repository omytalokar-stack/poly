import { useCallback, useEffect, useRef, useState } from 'react';
import { BottomNav, DesktopNav } from './components/BottomNav';
import { Toast, type ToastMessage, type ToastTone } from './components/Toast';
import { useVisibilityPolling } from './hooks/useVisibilityPolling';
import {
  clearOldSkipLogs,
  exportHistoryCsv,
  fetchOpenTrades,
  fetchOrdersSummary,
  fetchProfileState,
  fetchSignals,
  runSnapshotNow,
  testAllConnections,
  toggleBotMaster,
  toggleTradingMode,
  updateSettings,
} from './services/api';
import { HomeView } from './views/HomeView';
import { SignalsView } from './views/SignalsView';
import { OrdersView } from './views/OrdersView';
import { HistoryView } from './views/HistoryView';
import { ProfileView } from './views/ProfileView';
import type {
  BotSettings,
  NavTab,
  OpenTrade,
  OrdersSummary,
  ProfileState,
  ServiceConnection,
  SignalsPayload,
  TradingMode,
} from './types/trading';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [showHistory, setShowHistory] = useState(false);

  const [openTrades, setOpenTrades] = useState<OpenTrade[]>([]);
  const [signals, setSignals] = useState<SignalsPayload | null>(null);
  const [ordersSummary, setOrdersSummary] = useState<OrdersSummary | null>(null);
  const [profile, setProfile] = useState<ProfileState | null>(null);

  const [initialLoading, setInitialLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const errorMessage = (error: unknown) =>
    error instanceof Error ? error.message : 'Please try again.';

  const showToast = useCallback((text: string, tone: ToastTone = 'success') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), text, tone });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const refreshProfile = useCallback(async () => {
    try {
      const next = await fetchProfileState();
      setProfile(next);
      setApiError(null);
    } catch (error) {
      setApiError(`Unable to refresh profile: ${errorMessage(error)}`);
    }
  }, []);

  const refreshLiveSlice = useCallback(async () => {
    try {
      if (activeTab === 'home') {
        const [trades, nextSignals] = await Promise.all([
          fetchOpenTrades(),
          fetchSignals(),
        ]);
        setOpenTrades(trades);
        setSignals(nextSignals);
      } else if (activeTab === 'signals') {
        const nextSignals = await fetchSignals();
        setSignals(nextSignals);
      } else if (activeTab === 'orders' && !showHistory) {
        const nextSummary = await fetchOrdersSummary();
        setOrdersSummary(nextSummary);
      } else if (activeTab === 'profile') {
        const nextProfile = await fetchProfileState();
        setProfile(nextProfile);
      }
      setApiError(null);
    } catch (error) {
      setApiError(`Live refresh failed: ${errorMessage(error)}`);
    }
  }, [activeTab, showHistory]);

  // Initial parallel bootstrap
  useEffect(() => {
    let mounted = true;
    Promise.all([
      fetchOpenTrades(),
      fetchSignals(),
      fetchOrdersSummary(),
      fetchProfileState(),
    ])
      .then(([trades, sigs, summary, prof]) => {
        if (!mounted) return;
        setOpenTrades(trades);
        setSignals(sigs);
        setOrdersSummary(summary);
        setProfile(prof);
      })
      .catch((error: unknown) => {
        if (mounted) {
          setApiError(`Unable to load dashboard data: ${errorMessage(error)}`);
        }
      })
      .finally(() => {
        if (mounted) setInitialLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  const pollingIntervalMs = (profile?.settings.pollingIntervalSec ?? 3) * 1000;

  // Visibility-aware polling stops automatically when tab is hidden
  useVisibilityPolling(refreshLiveSlice, pollingIntervalMs, !initialLoading);

  const currency = profile?.settings.currency ?? 'INR';
  const mode: TradingMode = profile?.mode ?? 'paper';
  const botRunning = profile?.botRunning ?? true;

  const handleSelectTab = (tab: NavTab) => {
    setActiveTab(tab);
    if (tab !== 'orders') {
      setShowHistory(false);
    }
  };

  const handleToggleBot = async (running: boolean) => {
    try {
      const res = await toggleBotMaster(running);
      setProfile((prev) => (prev ? { ...prev, botRunning: res.botRunning } : prev));
      showToast(running ? 'Bot resumed' : 'Bot paused', running ? 'success' : 'info');
    } catch (error) {
      showToast(`Could not update bot: ${errorMessage(error)}`, 'error');
    }
  };

  const handleToggleMode = async (tradingMode: TradingMode) => {
    try {
      const result = await toggleTradingMode(tradingMode);
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              mode: result.tradingMode,
              liveBalanceUsd:
                result.tradingMode === 'live' ? result.balanceUsd : null,
            }
          : prev,
      );
      showToast(
        tradingMode === 'live' ? 'Live Mode enabled' : 'Paper Mode enabled',
        'success',
      );
      void Promise.all([
        fetchOpenTrades(),
        fetchOrdersSummary(),
        fetchSignals(),
        fetchProfileState(),
      ])
        .then(([trades, summary, nextSignals, nextProfile]) => {
          setOpenTrades(trades);
          setOrdersSummary(summary);
          setSignals(nextSignals);
          setProfile(nextProfile);
        })
        .catch((error: unknown) => {
          setApiError(`Unable to refresh after mode change: ${errorMessage(error)}`);
        });
    } catch (error) {
      showToast(errorMessage(error), 'error');
    }
  };

  const handleUpdateSettings = async (partial: Partial<BotSettings>) => {
    try {
      const nextSettings = await updateSettings(partial);
      setProfile((prev) =>
        prev ? { ...prev, settings: nextSettings } : prev,
      );
      if (partial.currency) {
        showToast(`Currency set to ${partial.currency}`, 'info');
      } else if (partial.pollingIntervalSec) {
        showToast(`Polling every ${partial.pollingIntervalSec}s`, 'info');
      } else if (partial.consensusRule) {
        showToast(`Consensus rule set to ${partial.consensusRule}/6`, 'info');
      }
      // Keep Signals thresholds immediately synced
      void fetchSignals().then(setSignals).catch((error: unknown) => {
        setApiError(`Unable to refresh signals: ${errorMessage(error)}`);
      });
    } catch (error) {
      showToast(`Could not save settings: ${errorMessage(error)}`, 'error');
    }
  };

  const handleRunSnapshot = async () => {
    try {
      const res = await runSnapshotNow();
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              snapshotBalanceUsd: res.snapshotBalanceUsd,
              lastSnapshotAt: res.lastSnapshotAt,
            }
          : prev,
      );
      setOrdersSummary((prev) =>
        prev
          ? {
              ...prev,
              snapshot10PmUsd: res.snapshotBalanceUsd,
              snapshot10PmTakenAt: res.lastSnapshotAt,
            }
          : prev,
      );
      showToast('10 PM fund snapshot saved', 'success');
    } catch (error) {
      showToast(`Could not save snapshot: ${errorMessage(error)}`, 'error');
    }
  };

  const handleTestConnections = async () => {
    try {
      const nextConnections: ServiceConnection[] = await testAllConnections();
      setProfile((prev) =>
        prev ? { ...prev, connections: nextConnections } : prev,
      );
      const healthyCount = nextConnections.filter((c) => c.status === 'healthy').length;
      showToast(
        `${healthyCount}/${nextConnections.length} APIs healthy`,
        healthyCount === nextConnections.length ? 'success' : 'error',
      );
    } catch (error) {
      showToast(`Connection test failed: ${errorMessage(error)}`, 'error');
    }
  };

  const handleExportCsv = async () => {
    try {
      const res = await exportHistoryCsv(currency);
      showToast(`Exported ${res.count} trades to CSV`, 'success');
    } catch (error) {
      showToast(`Export failed: ${errorMessage(error)}`, 'error');
    }
  };

  const handleClearSkipLogs = async () => {
    try {
      const res = await clearOldSkipLogs();
      await refreshProfile();
      setSignals((prev) => (prev ? { ...prev, lastSkip: null } : prev));
      showToast(
        res.removed > 0
          ? `Cleared ${res.removed} old skip logs`
          : 'Skip logs already clean',
        'info',
      );
    } catch (error) {
      showToast(`Could not clear skip logs: ${errorMessage(error)}`, 'error');
    }
  };

  return (
    <div className="min-h-dvh w-full bg-[#EEF2F7] md:flex">
      <DesktopNav activeTab={activeTab} onSelect={handleSelectTab} />
      <div className="relative flex min-h-dvh w-full max-w-md flex-col bg-[#F8FAFC] md:ml-64 md:min-h-dvh md:max-w-none md:flex-1">
        <Toast toast={toast} />
        {apiError && (
          <div
            role="alert"
            className="mx-4 mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 md:mx-auto md:w-full md:max-w-7xl"
          >
            {apiError}
          </div>
        )}

        <main className="flex-1 overflow-y-auto no-scrollbar md:px-6 md:py-6">
          <div className="mx-auto w-full max-w-7xl">
            {activeTab === 'home' && (
              <HomeView
                openTrades={openTrades}
                currency={currency}
                mode={mode}
                botRunning={botRunning}
                loading={initialLoading}
                signals={signals}
              />
            )}

            {activeTab === 'signals' && (
              <SignalsView
                signals={signals}
                loading={initialLoading}
                currency={currency}
                mode={mode}
              />
            )}

            {activeTab === 'orders' && !showHistory && (
              <OrdersView
                summary={ordersSummary}
                currency={currency}
                loading={initialLoading}
                onOpenHistory={() => setShowHistory(true)}
              />
            )}

            {activeTab === 'orders' && showHistory && (
              <HistoryView
                currency={currency}
                onBack={() => setShowHistory(false)}
              />
            )}

            {activeTab === 'profile' && (
              <ProfileView
                profile={profile}
                currency={currency}
                loading={initialLoading}
                onToggleBot={handleToggleBot}
                onToggleMode={handleToggleMode}
                onUpdateSettings={handleUpdateSettings}
                onRunSnapshot={handleRunSnapshot}
                onTestConnections={handleTestConnections}
                onExportCsv={handleExportCsv}
                onClearSkipLogs={handleClearSkipLogs}
              />
            )}
          </div>
        </main>

        <BottomNav activeTab={activeTab} onSelect={handleSelectTab} />
      </div>
    </div>
  );
}
