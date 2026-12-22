import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import { Platform } from 'react-native';

import { apiClient } from '../api/client';
import type { Grant } from '../../domain/auth/auth.contract';

const platform = Platform.OS === 'ios' ? 'IOS' : Platform.OS === 'android' ? 'ANDROID' : null;
const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
export const taskAlertNotification = 'pms-task-alert';
const channel = 'task-alerts';

type Registration = { token: string; session: string };
let registered: Registration | null = null;
let queue = Promise.resolve();
let requestedPermission = false;
let suspendedSession: string | null = null;

export const canRegisterPush = Boolean(
  platform && apiClient && typeof projectId === 'string' && projectId.trim(),
);

if (canRegisterPush) {
  Notifications.setNotificationHandler({
    handleNotification: async ({ request }) => {
      const show = request.content.data?.type === taskAlertNotification
        && registered !== null && registered.session !== suspendedSession;
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
    },
  });
}

function enqueue(work: () => Promise<void>): Promise<void> {
  const next = queue.then(work);
  queue = next.catch(() => {});
  return next;
}

function allowsPush(permissions: Notifications.NotificationPermissionsStatus) {
  return permissions.granted || permissions.ios?.status === IosAuthorizationStatus.PROVISIONAL;
}

export async function registerPushDevice(
  grant: Grant,
  signal: AbortSignal,
  rotatedToken?: Notifications.DevicePushToken,
): Promise<void> {
  const stopped = () => signal.aborted || suspendedSession === grant.sessionToken || grant.expiresAt <= Date.now();
  if (!canRegisterPush || !platform || !apiClient || stopped()) return;
  const client = apiClient;
  const devicePlatform = platform;
  if (platform === 'ANDROID') {
    await Notifications.setNotificationChannelAsync(channel, {
      name: 'Task alerts', importance: AndroidImportance.HIGH,
    });
  }
  let permissions = await Notifications.getPermissionsAsync();
  if (!allowsPush(permissions) && permissions.canAskAgain && !requestedPermission && !stopped()) {
    requestedPermission = true;
    permissions = await Notifications.requestPermissionsAsync();
  }
  if (stopped()) return;
  if (!allowsPush(permissions)) {
    await unregisterPushDevice(grant);
    return;
  }
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId, devicePushToken: rotatedToken });
  await enqueue(async () => {
    if (stopped()) return;
    if (registered?.session === grant.sessionToken && registered.token !== token) {
      await client.setPushDevice(grant, registered.token, devicePlatform, false);
      registered = null;
    }
    if (stopped() || (registered?.session === grant.sessionToken && registered.token === token)) return;
    await client.setPushDevice(grant, token, devicePlatform, true);
    registered = { token, session: grant.sessionToken };
  });
}

export function unregisterPushDevice(grant: Grant): Promise<void> {
  if (!platform || !apiClient) return Promise.resolve();
  const client = apiClient;
  const devicePlatform = platform;
  return enqueue(async () => {
    if (registered?.session !== grant.sessionToken) return;
    await client.setPushDevice(grant, registered.token, devicePlatform, false);
    registered = null;
  });
}

export function silencePushDevice(grant: Grant): void {
  suspendedSession = grant.sessionToken;
  if (registered?.session === grant.sessionToken) registered = null;
}

export function suspendPushDevice(grant: Grant): Promise<void> {
  suspendedSession = grant.sessionToken;
  return unregisterPushDevice(grant);
}

export function resumePushDevice(grant: Grant): void {
  if (suspendedSession !== grant.sessionToken) return;
  suspendedSession = null;
  void registerPushDevice(grant, new AbortController().signal).catch(() => {});
}
