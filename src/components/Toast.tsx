import { CheckCircle2, Info, AlertCircle } from 'lucide-react';

export type ToastTone = 'success' | 'info' | 'error';

export interface ToastMessage {
  id: number;
  text: string;
  tone: ToastTone;
}

interface ToastProps {
  toast: ToastMessage | null;
}

export function Toast({ toast }: ToastProps) {
  if (!toast) return null;

  const toneClasses =
    toast.tone === 'success'
      ? 'bg-slate-900 text-white'
      : toast.tone === 'error'
        ? 'bg-red-600 text-white'
        : 'bg-indigo-600 text-white';

  const Icon =
    toast.tone === 'success'
      ? CheckCircle2
      : toast.tone === 'error'
        ? AlertCircle
        : Info;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed left-1/2 top-4 z-50 w-full max-w-[380px] -translate-x-1/2 px-4"
    >
      <div
        className={`animate-fade-up flex items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-semibold shadow-lg shadow-slate-900/15 ${toneClasses}`}
      >
        <Icon size={15} className="shrink-0" />
        <span className="truncate">{toast.text}</span>
      </div>
    </div>
  );
}
