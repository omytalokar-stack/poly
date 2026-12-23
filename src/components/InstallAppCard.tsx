import { useEffect, useState } from 'react';
import { CheckCircle2, Download, Smartphone } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface NavigatorWithStandalone extends Navigator {
  standalone?: boolean;
}

export function InstallAppCard() {
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);

  useEffect(() => {
    const displayMode = window.matchMedia('(display-mode: standalone)');
    const updateInstalled = () => {
      const appleStandalone = (navigator as NavigatorWithStandalone).standalone;
      setInstalled(displayMode.matches || appleStandalone === true);
    };
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
    };

    updateInstalled();
    displayMode.addEventListener('change', updateInstalled);
    window.addEventListener('beforeinstallprompt', handleInstallPrompt);
    window.addEventListener('appinstalled', handleInstalled);

    return () => {
      displayMode.removeEventListener('change', updateInstalled);
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const handleInstall = async () => {
    if (!installPrompt) return;

    setInstalling(true);
    setInstallError(null);
    try {
      await installPrompt.prompt();
      const { outcome } = await installPrompt.userChoice;
      if (outcome === 'accepted') setInstalled(true);
    } catch {
      setInstallError('Could not open the install prompt. Use your browser menu instead.');
    } finally {
      setInstallPrompt(null);
      setInstalling(false);
    }
  };

  return (
    <section className="surface-card flex items-center gap-3.5 p-4">
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-indigo-50 text-indigo-600">
        {installed ? <CheckCircle2 size={21} /> : <Smartphone size={21} />}
      </div>
      <div className="min-w-0 flex-1">
        <h2 className="text-[13px] font-bold text-slate-900">
          {installed ? 'money is installed' : 'Install money'}
        </h2>
        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
          {installError ||
            (installed
            ? 'Open it anytime from your home screen.'
            : installPrompt
              ? 'Add the app to your home screen for quick access.'
              : 'iPhone/iPad: Share → Add to Home Screen. Android: browser menu → Install app.')}
        </p>
      </div>
      {installPrompt && !installed && (
        <button
          type="button"
          disabled={installing}
          onClick={() => void handleInstall()}
          className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-indigo-500 px-3 text-xs font-bold text-white shadow-sm shadow-indigo-500/20 transition-all hover:bg-indigo-600 active:scale-95 disabled:opacity-60"
        >
          <Download size={14} />
          {installing ? 'Opening…' : 'Install'}
        </button>
      )}
    </section>
  );
}
