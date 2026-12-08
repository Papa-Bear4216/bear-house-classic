import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { apiUrl } from './api';
import { getAccessToken } from './householdAuth';

export interface HermesPickupLine {
  kind: 'action' | 'reconnect';
  actionId?: string;
  actionType?: string;
  decision?: 'auto' | 'proposal' | 'approved' | 'rejected' | 'undone';
  visibility?: 'owner' | 'household' | 'parents';
  text: string;
  canShare?: boolean;
  evidence?: {
    quote?: string;
    link?: string | null;
  };
}

export interface HermesPickupDigest {
  id?: string;
  headline: string;
  lines: HermesPickupLine[];
  push_after: string | null;
  pushed_at: string | null;
}

export interface HermesPickupsResponse {
  digest: HermesPickupDigest | null;
  actions: unknown[];
  pushDue: boolean;
}

export async function fetchHermesPickups(deliver = false): Promise<HermesPickupsResponse | null> {
  const token = await getAccessToken().catch(() => null);
  if (!token) return null;
  const path = deliver ? '/api/hermes-actions?deliver=1' : '/api/hermes-actions';
  const res = await fetch(apiUrl(path), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  return (await res.json()) as HermesPickupsResponse;
}

export async function postHermesActionOp(
  op: 'undo' | 'approve' | 'reject' | 'share',
  actionId: string,
): Promise<boolean> {
  const token = await getAccessToken().catch(() => null);
  if (!token) return false;
  const res = await fetch(apiUrl('/api/hermes-actions'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ op, actionId }),
  });
  return res.ok;
}

export async function deliverMorningNotificationIfAllowed(
  headline: string,
  body: string,
): Promise<boolean> {
  try {
    const capPlugins = (
      Capacitor as unknown as {
        Plugins?: {
          LocalNotifications?: {
            schedule?: (opts: {
              notifications: Array<{ id: number; title: string; body: string }>;
            }) => Promise<void>;
          };
        };
      }
    ).Plugins;
    if (Capacitor.isNativePlatform() && capPlugins?.LocalNotifications?.schedule) {
      await capPlugins.LocalNotifications.schedule({
        notifications: [{ id: Date.now() % 100_000, title: headline, body }],
      });
      return true;
    }
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(headline, { body });
      return true;
    }
  } catch {
    // Best-effort only.
  }
  return false;
}

export function subscribeHermesForegroundDelivery(
  onData: (res: HermesPickupsResponse) => void,
): () => void {
  const check = async () => {
    const res = await fetchHermesPickups(true).catch(() => null);
    if (!res) return;
    onData(res);
    if (res.pushDue && res.digest) {
      const summary = res.digest.lines.map((l) => l.text).slice(0, 3).join(' · ');
      await deliverMorningNotificationIfAllowed(res.digest.headline, summary);
    }
  };

  const onVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      void check();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }

  let removeAppListener: (() => void) | undefined;
  if (Capacitor.isNativePlatform()) {
    void App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void check();
    }).then((handle) => {
      removeAppListener = () => void handle.remove();
    });
  }

  return () => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
    removeAppListener?.();
  };
}
