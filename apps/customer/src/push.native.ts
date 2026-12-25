import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { api } from './kit';

/** on = this phone gets notifications; off = the user can turn them on; blocked = only in the phone's settings. */
export type PushState = 'on' | 'off' | 'blocked' | 'unavailable';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldPlaySound: true, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }),
});

let mine: string | null = null; // this phone's address
let registered: string | null = null; // the address the server knows

/** Asks for permission (only when `ask`) and tells the server how to reach this phone. Never throws. */
export async function registerPush({ ask }: { ask: boolean }): Promise<PushState> {
  try {
    // Android 13+ only shows the permission question once a channel exists.
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Bookings and jobs',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
      });
    }
    let p = await Notifications.getPermissionsAsync();
    if (!p.granted && ask && p.canAskAgain) p = await Notifications.requestPermissionsAsync();
    if (!p.granted) return p.canAskAgain ? 'off' : 'blocked';
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    mine = token;
    if (registered !== token) {
      await api.post('/auth/push-token', { token, platform: Platform.OS });
      registered = token;
    }
    return 'on';
  } catch (e) {
    console.warn('[push] not available', e); // built without Firebase, no Play services, or no connection yet
    return 'unavailable';
  }
}

/** Sign-out: stop notifications for this phone only (other phones of the same user keep them). */
export async function forgetPush() {
  const token = mine;
  mine = registered = null;
  if (token) await api.send('DELETE', '/auth/push-token', { token }, `push-off-${Date.now()}`).catch(() => {});
}

/** Opens the right booking when a notification is tapped, also when the tap started the app. */
export function usePushTaps(open: (bookingId: number) => void) {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    let handled: string | null = null;
    const handle = (r: Notifications.NotificationResponse | null) => {
      if (!r || r.notification.request.identifier === handled) return;
      handled = r.notification.request.identifier;
      const id = Number(r.notification.request.content.data?.bookingId);
      Notifications.clearLastNotificationResponseAsync().catch(() => {});
      if (id) latest.current(id);
    };
    const sub = Notifications.addNotificationResponseReceivedListener(handle);
    Notifications.getLastNotificationResponseAsync().then(handle).catch(() => {});
    return () => sub.remove();
  }, []);
}
