import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  let reloading = false;
  const reload = () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  };
  // v24: Beim allerersten Besuch (noch kein Controller) kein Neuladen, nur bei Updates.
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) reload();
  });
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type === 'KINO_FLOW_UPDATED') reload();
  });

  const bundleOf = (doc: Document) =>
    doc.querySelector('script[type="module"][src]')?.getAttribute('src') || '';
  const currentBundle = bundleOf(document);
  let lastCheck = 0;

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        const activateWaiting = () => reg.waiting?.postMessage({ type: 'SKIP_WAITING' });
        const check = () => {
          const now = Date.now();
          if (now - lastCheck < 5000) return;
          lastCheck = now;
          reg.update().then(activateWaiting).catch(() => {});
          activateWaiting();
          // Auch eine wieder geoeffnete Home-Bildschirm-App holt eine neue Version.
          if (currentBundle.startsWith('/assets/')) {
            fetch('/', { cache: 'no-store' })
              .then((res) => (res.ok ? res.text() : ''))
              .then((html) => {
                if (!html) return;
                const latest = bundleOf(new DOMParser().parseFromString(html, 'text/html'));
                if (latest && latest !== currentBundle) {
                  // Endlosschleife vermeiden, falls der Browser noch die alte Seite ausliefert.
                  try {
                    if (sessionStorage.getItem('kinoflow_reload_for') === latest) return;
                    sessionStorage.setItem('kinoflow_reload_for', latest);
                  } catch {
                    return;
                  }
                  reload();
                }
              })
              .catch(() => {});
          }
        };
        check();
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          installing?.addEventListener('statechange', () => {
            if (installing.state === 'installed') activateWaiting();
          });
        });
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') check();
        });
        window.addEventListener('pageshow', check);
        window.addEventListener('focus', check);
        window.addEventListener('online', check);
        window.setInterval(() => {
          if (document.visibilityState === 'visible') check();
        }, 60000);
      })
      .catch(() => {
        // Service worker registration failed silently
      });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
