import { useEffect, useState } from 'react';
import { CheckCircle2, Download, Smartphone } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface NavigatorWithStandalone extends Navigator {
  standalone?: boolean;
}

function getInstallGuide() {
  if (typeof navigator === 'undefined') {
    return {
      title: 'Install money on this device',
      steps: ['Open your browser menu and choose Install app or Add to Home Screen.'],
    };
  }

  const userAgent = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return {
      title: 'Add money to your iPhone or iPad',
      steps: [
        'Tap the Share button in Safari.',
        'Choose Add to Home Screen.',
        'Tap Add to confirm.',
      ],
    };
  }
  if (/Android/i.test(userAgent)) {
    return {
      title: 'Add money to your Android home screen',
      steps: [
        'Open the browser menu (⋮).',
        'Choose Install app or Add to Home screen.',
        'Confirm the installation.',
      ],
    };
  }
  return {
    title: 'Install money on this computer',
    steps: [
      'Look for the install icon in the address bar.',
      'Or open the browser menu and choose Install money.',
    ],
  };
}

export function InstallAppCard() {
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [instructionsOpen, setInstructionsOpen] = useState(false);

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
      if (outcome === 'accepted') {
        setInstalled(true);
        setInstructionsOpen(false);
      }
    } catch {
      setInstallError('Could not open the install prompt. Use your browser menu instead.');
      setInstructionsOpen(true);
    } finally {
      setInstallPrompt(null);
      setInstalling(false);
    }
  };

  const handleInstallClick = () => {
    setInstallError(null);
    if (installPrompt) {
      void handleInstall();
    } else {
      setInstructionsOpen(true);
    }
  };
  const installGuide = getInstallGuide();

  return (
    <>
      <section className="surface-card flex items-center gap-3.5 p-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-indigo-50 text-indigo-600">
          {installed ? <CheckCircle2 size={21} /> : <Smartphone size={21} />}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-[13px] font-bold text-slate-900">
            {installed ? 'money is installed' : 'Install money'}
          </h2>
          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500" aria-live="polite">
            {installError ||
              (installed
                ? 'Open it anytime from your home screen.'
                : 'Add the app to your phone or computer for quick access.')}
          </p>
        </div>
        <button
          type="button"
          disabled={installing || installed}
          onClick={handleInstallClick}
          className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-indigo-500 px-3 text-xs font-bold text-white shadow-sm shadow-indigo-500/20 transition-all hover:bg-indigo-600 active:scale-95 disabled:cursor-default disabled:opacity-70"
        >
          {installed ? <CheckCircle2 size={14} /> : <Download size={14} />}
          {installed ? 'Installed' : installing ? 'Opening…' : 'Install App'}
        </button>
      </section>

      {instructionsOpen && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/35 p-4 sm:items-center">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-guide-title"
            className="surface-card w-full max-w-sm p-5 shadow-xl"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-indigo-50 text-indigo-600">
                <Smartphone size={19} />
              </div>
              <div className="min-w-0 flex-1">
                <h2 id="install-guide-title" className="text-sm font-bold text-slate-900">
                  {installGuide.title}
                </h2>
                <ol className="mt-3 list-decimal space-y-2 pl-4 text-xs leading-relaxed text-slate-600">
                  {installGuide.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setInstructionsOpen(false)}
              className="mt-5 min-h-[42px] w-full rounded-xl bg-indigo-500 text-xs font-bold text-white transition-colors hover:bg-indigo-600"
            >
              Got it
            </button>
          </section>
        </div>
      )}
    </>
  );
}
