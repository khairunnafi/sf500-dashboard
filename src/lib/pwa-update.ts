import { registerSW } from 'virtual:pwa-register';
import { toast } from 'sonner';

const CHECK_INTERVAL_MS = 30 * 60 * 1000;
const TOAST_ID = 'pwa-update';

// A new service worker waits until the user taps Reload, so an open dialog or
// form is never interrupted. Dismissing the toast only hides it: it returns on
// the next update check while the new version is still waiting.
export function registerPwaUpdates() {
  if (!('serviceWorker' in navigator)) return;

  let registration: ServiceWorkerRegistration | undefined;
  let needRefresh = false;

  const showToast = () =>
    toast('New version available', {
      id: TOAST_ID,
      description: 'Reload to get the latest update.',
      duration: Infinity,
      closeButton: true,
      action: { label: 'Reload', onClick: () => updateSW(true) },
      classNames: {
        actionButton: '!bg-primary !text-primary-foreground !font-semibold',
        closeButton: '!bg-background !text-foreground !border-border',
      },
    });

  const updateSW = registerSW({
    onRegisteredSW(_url, r) {
      registration = r;
    },
    onNeedRefresh() {
      needRefresh = true;
      showToast();
    },
  });

  const check = () => {
    if (needRefresh) showToast();
    else registration?.update().catch(() => {});
  };

  setInterval(check, CHECK_INTERVAL_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
}
