import { Home, Activity, ReceiptText, UserRound } from 'lucide-react';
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
    <div className="pointer-events-none fixed bottom-0 left-1/2 z-40 w-full max-w-md -translate-x-1/2 px-4 pb-safe-nav md:bottom-6">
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
