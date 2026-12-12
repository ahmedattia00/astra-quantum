import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

interface EarlyBeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __astralDeferredInstallPrompt?: EarlyBeforeInstallPromptEvent | null;
  }
}

// Capture Chrome's Native WebAPK install event BEFORE React mounts so we never miss it
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    window.__astralDeferredInstallPrompt = e as EarlyBeforeInstallPromptEvent;
    window.dispatchEvent(new CustomEvent('astral-pwa-installable'));
  });

  window.addEventListener('appinstalled', () => {
    window.__astralDeferredInstallPrompt = null;
  });

  if ('serviceWorker' in navigator) {
    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (registration) {
          setInterval(() => {
            registration.update().catch(() => {});
          }, 30 * 60_000);
        }
      },
      onRegisterError() {
        // Ignore registration errors in restricted iframe sandboxes
      },
    });
  }
}

createRoot(document.getElementById('root')!).render(<App />);
