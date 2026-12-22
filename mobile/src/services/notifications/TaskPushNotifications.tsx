import { useEffect } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';

import { useSession } from '../../state/session';
import { canRegisterPush, registerPushDevice, taskAlertNotification } from './push-device';

export function TaskPushNotifications() {
  const { state } = useSession();
  const router = useRouter();
  const sessionToken = state.kind === 'active' ? state.grant.sessionToken : null;
  const expiresAt = state.kind === 'active' ? state.grant.expiresAt : 0;

  useEffect(() => {
    if (!canRegisterPush || !sessionToken) return;
    const grant = { sessionToken, expiresAt };
    const controller = new AbortController();
    const register = (deviceToken?: Notifications.DevicePushToken) => {
      void registerPushDevice(grant, controller.signal, deviceToken).catch(() => {});
    };
    const respond = (response: Notifications.NotificationResponse | null) => {
      if (controller.signal.aborted || response?.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER
        || response.notification.request.content.data?.type !== taskAlertNotification) return;
      Notifications.clearLastNotificationResponse();
      router.navigate('/task-alerts');
    };
    const foreground = AppState.addEventListener('change', (status) => {
      if (status === 'active') register();
    });
    const device = Notifications.addPushTokenListener(register);
    const interaction = Notifications.addNotificationResponseReceivedListener(respond);
    respond(Notifications.getLastNotificationResponse());
    if (!AppState.currentState || AppState.currentState === 'active') register();

    return () => {
      controller.abort();
      foreground.remove();
      device.remove();
      interaction.remove();
    };
  }, [expiresAt, router, sessionToken]);

  return null;
}
