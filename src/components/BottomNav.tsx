import { Home, Activity, ReceiptText, UserRound } from 'lucide-react';
import { BrandMark } from './BrandMark';
import type { NavTab } from '../types/trading';

interface BottomNavProps {
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  Icon: typeof Home;
}> = [
  { id: 'home', label: 'Home', Icon: Home },
  { id: 'signals', label: 'Signals', Icon: Activity },
  { id: 'orders', label: 'Orders', Icon: ReceiptText },
  { id: 'profile', label: 'Profile', Icon: UserRound },
];

export function BottomNav({ activeTab, onSelect }: BottomNavProps) {
  return (
    <div className="pointer-events-none fixed bottom-0 left-1/2 z-40 w-full max-w-md -translate-x-1/2 px-4 pb-safe-nav md:hidden">
      <nav
        aria-label="Primary navigation"
        className="surface-glass pointer-events-auto grid grid-cols-4 items-center rounded-[24px] p-1.5"
      >
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelect(id)}
              aria-current={isActive ? 'page' : undefined}
              className={`group relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-[18px] px-2 py-1.5 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                isActive
                  ? 'bg-indigo-500 text-white shadow-sm shadow-indigo-500/30'
                  : 'text-slate-500 hover:bg-slate-100/70 hover:text-slate-800'
              }`}
            >
              <Icon
                size={19}
                strokeWidth={isActive ? 2.3 : 1.9}
                className="transition-transform duration-200 group-active:scale-90"
              />
              <span className="whitespace-nowrap text-[11px] font-semibold tracking-tight leading-tight">
                {label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export function DesktopNav({ activeTab, onSelect }: BottomNavProps) {
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-slate-200/80 bg-white px-4 py-6 md:flex">
      <div className="px-3">
        <BrandMark />
        <p className="mt-1 text-[11px] font-medium text-slate-400">
          BTC prediction dashboard
        </p>
      </div>

      <nav aria-label="Primary navigation" className="mt-10 flex flex-col gap-1.5">
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelect(id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex min-h-[48px] items-center gap-3 rounded-[14px] px-3 text-left text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                isActive
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
              }`}
            >
              <Icon size={19} strokeWidth={isActive ? 2.3 : 1.9} />
              {label}
            </button>
          );
        })}
      </nav>

      <div className="mt-auto flex items-center gap-2 rounded-[14px] bg-emerald-50 px-3 py-3 text-xs font-semibold text-emerald-700">
        <span className="h-2 w-2 rounded-full bg-emerald-500" />
        Paper trading mode
      </div>
    </aside>
  );
}
