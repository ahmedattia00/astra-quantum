import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Register native standalone PWA Service Worker with automatic background updates
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        // Check for fresh deployments every 30 minutes when app stays open 24/7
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

createRoot(document.getElementById('root')!).render(<App />);
