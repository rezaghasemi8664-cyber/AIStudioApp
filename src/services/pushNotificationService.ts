import { get, post, put } from './apiClient';

export interface PushState {
  enabled: boolean;
  subscriptionsCount: number;
  configured: boolean;
  publicKey: string | null;
  currentDeviceRegistered: boolean;
}

async function decodeApplicationServerKey(value: string): Promise<Uint8Array> {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

export function supportsPushNotifications(): boolean {
  return typeof window !== 'undefined' &&
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;
}

export function isIosHomeScreenApp(): boolean {
  const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
  const standalone = window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return isIos && !standalone;
}

export const pushNotificationService = {
  getState: async (endpoint?: string): Promise<PushState> => {
    const query = endpoint ? '?endpoint=' + encodeURIComponent(endpoint) : '';
    const response = await get<PushState>('/push/state' + query);
    if (!response.success || !response.data) throw new Error(response.message || 'دریافت وضعیت اعلان موبایل ناموفق بود.');
    return response.data;
  },

  enableOnThisDevice: async (publicKey: string): Promise<PushState> => {
    if (!supportsPushNotifications()) throw new Error('مرورگر یا دستگاه شما از اعلان وب پشتیبانی نمی‌کند.');
    if (isIosHomeScreenApp()) throw new Error('برای دریافت اعلان در آیفون، ابتدا رونیا را با گزینه Add to Home Screen به صفحه اصلی اضافه و از همان آیکون اجرا کنید.');

    let permission = Notification.permission;
    if (permission === 'default') permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('مجوز اعلان در تنظیمات مرورگر یا سیستم‌عامل صادر نشده است.');

    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: await decodeApplicationServerKey(publicKey),
      });
    }

    const saved = await post('/push/subscribe', { subscription: subscription.toJSON() });
    if (!saved.success) throw new Error(saved.message || 'ثبت این دستگاه برای اعلان ناموفق بود.');

    const enabled = await put<PushState>('/push/enabled', { enabled: true });
    if (!enabled.success || !enabled.data) throw new Error(enabled.message || 'فعال‌سازی اعلان موبایل ناموفق بود.');
    return enabled.data;
  },

  disableForAccount: async (): Promise<PushState> => {
    const response = await put<PushState>('/push/enabled', { enabled: false });
    if (!response.success || !response.data) throw new Error(response.message || 'غیرفعال‌سازی اعلان موبایل ناموفق بود.');
    return response.data;
  },

  removeCurrentDevice: async (): Promise<void> => {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return;
    const endpoint = subscription.endpoint;
    const response = await post('/push/unsubscribe', { endpoint });
    if (!response.success) throw new Error(response.message || 'حذف اشتراک این دستگاه ناموفق بود.');
    await subscription.unsubscribe();
  },
};
