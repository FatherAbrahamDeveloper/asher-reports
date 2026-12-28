import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { isIos, isStandalone } from './install';

export type Notice = { id: string; kind: 'info' | 'success' | 'alert' | 'reminder'; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string };

/** Unread count for the bell. Checks every minute and whenever the app comes back to the front. */
export function useUnread(enabled = true) {
  return useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => api<{ unread: number }>('/notifications/unread'),
    refetchInterval: 60_000,
    enabled,
  });
}

// ---------- Phone alerts (Web Push) ----------

export type PushState = 'unsupported' | 'needs-install' | 'server-off' | 'denied' | 'off' | 'on' | 'loading';

const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function keyBytes(base64: string) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function currentSubscription() {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

export function usePush() {
  const [state, setState] = useState<PushState>('loading');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    // iPhones only allow alerts for apps added to the Home Screen.
    if (isIos() && !isStandalone()) return setState('needs-install');
    if (!supported()) return setState('unsupported');
    const { enabled } = await api<{ enabled: boolean }>('/notifications/push/key');
    if (!enabled) return setState('server-off');
    if (Notification.permission === 'denied') return setState('denied');
    setState((await currentSubscription()) ? 'on' : 'off');
  }, []);

  useEffect(() => { refresh().catch(() => setState('unsupported')); }, [refresh]);

  const turnOn = async () => {
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return void (await refresh());
      const { publicKey } = await api<{ publicKey: string }>('/notifications/push/key');
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      await api('/notifications/push/subscribe', { method: 'POST', json: sub.toJSON() });
      await api('/notifications/push/test', { method: 'POST' });
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    setBusy(true);
    try {
      await stopPushOnThisPhone();
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  return { state, busy, turnOn, turnOff };
}

/** Used on sign-out too, so the next person on a shared phone doesn't get someone else's alerts. */
export async function stopPushOnThisPhone() {
  if (!supported()) return;
  const sub = await currentSubscription().catch(() => null);
  if (!sub) return;
  await api('/notifications/push/unsubscribe', { method: 'POST', json: { endpoint: sub.endpoint } }).catch(() => undefined);
  await sub.unsubscribe().catch(() => undefined);
}
