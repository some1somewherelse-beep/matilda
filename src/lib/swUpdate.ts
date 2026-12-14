/**
 * New versions of Matilda wait in the background until the reader chooses Reload, so a page that is
 * open keeps every file of the version it started with (lazy parts like PDF import and AI included).
 */
let reg: ServiceWorkerRegistration | null = null;
let applying = false;

const announce = () => window.dispatchEvent(new Event('matilda:updated'));

/** Show the update bar whenever a new version is installed and waiting. */
export function watchForUpdates(r: ServiceWorkerRegistration) {
  reg = r;
  if (r.waiting && navigator.serviceWorker.controller) announce();
  r.addEventListener('updatefound', () => {
    const w = r.installing;
    w?.addEventListener('statechange', () => {
      if (w.state === 'installed' && navigator.serviceWorker.controller) announce();
    });
  });
}

/** True while this tab is switching itself to the new version. */
export const isApplyingUpdate = () => applying;

/** Switch to the waiting version and reload. */
export function applyUpdate() {
  sessionStorage.setItem('matilda:updated', '1');
  const w = reg?.waiting;
  if (!w) return location.reload();
  applying = true;
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  w.postMessage('skip-waiting');
  // If the switch is slow, reload anyway: the waiting version takes over once this page goes.
  window.setTimeout(() => location.reload(), 4000);
}
