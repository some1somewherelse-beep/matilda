/**
 * Glue for the Android and iOS apps (mobile/), which run this same web code inside Capacitor.
 * The native side injects window.Capacitor with its plugins, so nothing here adds to the web bundle,
 * and every function is a no-op in a browser.
 */

interface Listener {
  remove: () => Promise<void>;
}
interface CapacitorPlugins {
  App?: {
    addListener(e: 'backButton', cb: () => void): Promise<Listener>;
    addListener(e: 'appUrlOpen', cb: (d: { url: string }) => void): Promise<Listener>;
    getLaunchUrl(): Promise<{ url: string } | undefined>;
    minimizeApp(): Promise<void>;
  };
  Filesystem?: {
    writeFile(o: { path: string; data: string; directory: string; recursive?: boolean }): Promise<{ uri: string }>;
  };
  Share?: {
    share(o: { title?: string; files?: string[]; dialogTitle?: string }): Promise<unknown>;
  };
}
interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: CapacitorPlugins;
}

function cap(): CapacitorGlobal | undefined {
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

/** True inside the Android or iOS app. */
export function isNativeApp(): boolean {
  return !!cap()?.isNativePlatform?.();
}

function plugins(): CapacitorPlugins {
  return cap()?.Plugins ?? {};
}

/** The custom link scheme the apps register, for sign-in emails. Add it to Supabase's redirect URLs. */
export const APP_LINK = 'app.matilda.reader://auth';

/** Where a sync sign-in email should send the reader back to. */
export function authRedirect(): string {
  return isNativeApp() ? APP_LINK : location.origin + location.pathname;
}

function base64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Saves a file in the app (a web view can't download): writes it to the app's cache, then opens the
 * share sheet so it can go to Files, Drive, email and so on. Returns false outside the apps.
 */
export async function nativeSave(blob: Blob, name: string): Promise<boolean> {
  const { Filesystem, Share } = plugins();
  if (!isNativeApp() || !Filesystem || !Share) return false;
  const safe = name.replace(/[\\/:*?"<>|]/g, '-');
  const { uri } = await Filesystem.writeFile({ path: `exports/${safe}`, data: base64(await blob.arrayBuffer()), directory: 'CACHE', recursive: true });
  try {
    await Share.share({ title: safe, files: [uri], dialogTitle: `Save ${safe}` });
  } catch (e) {
    // Closing the share sheet without picking anything is not an error.
    if (!/cancel/i.test(String((e as Error)?.message ?? e))) throw e;
  }
  return true;
}

/** Android's back button: close what's open, then leave a book, then put the app away. */
function onBack() {
  const open = document.querySelector('.modal, .drawer.is-open, .drawer--settings.is-open');
  const studyBack = document.querySelector<HTMLButtonElement>('.study > .reader__bar button');
  if (!open && studyBack) {
    studyBack.click();
    return;
  }
  if (!open && document.querySelector('.library__top')) {
    void plugins().App?.minimizeApp();
    return;
  }
  const target = (document.activeElement as HTMLElement | null) ?? document.body;
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
}

/** A sign-in link opened the app: hand its tokens to the page, where Supabase picks them up on load. */
function onLink(url: string) {
  if (!url.startsWith(APP_LINK)) return;
  const hash = url.split('#')[1];
  const query = url.split('?')[1]?.split('#')[0];
  const tokens = hash || query;
  // The launch link is reported again after the reload below, so each link is used once.
  if (!tokens || sessionStorage.getItem('matilda:link') === url) return;
  sessionStorage.setItem('matilda:link', url);
  history.replaceState(null, '', `${location.pathname}#${tokens}`);
  location.reload();
}

/** Wires up the native back button and sign-in links. Call once at start-up. */
export function initNative() {
  const app = plugins().App;
  if (!isNativeApp() || !app) return;
  document.documentElement.classList.add('is-native', `is-${cap()?.getPlatform?.() ?? 'native'}`);
  void app.addListener('backButton', onBack);
  void app.addListener('appUrlOpen', ({ url }) => onLink(url));
  void app.getLaunchUrl().then((d) => d?.url && onLink(d.url));
}
