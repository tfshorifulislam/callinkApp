import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import {
  AndroidImportance,
  AndroidNotificationVisibility,
} from 'expo-notifications';
import { AppState, Platform } from 'react-native';

import { registerPushToken, unregisterPushToken } from '@/services/api/users.api';
import {
  deleteStoredValue,
  getStoredValue,
  setStoredValue,
} from '@/services/auth/session-storage';

const PUSH_TOKEN_KEY = 'callink.push.token.v1';

let activeConversationId: string | null = null;
let handlerConfigured = false;
let tokenListenerBound = false;

export function setActivePushConversationId(conversationId: string | null): void {
  activeConversationId = conversationId;
}

export function getActivePushConversationId(): string | null {
  return activeConversationId;
}

// Keeps the OS app-icon badge in sync with total unread (Home unreadTotal).
export async function syncAppBadgeCount(count: number): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await Notifications.setBadgeCountAsync(Math.max(0, Math.floor(count)));
  } catch {
    // Badge unsupported on some Android launchers — non-fatal
  }
}

// Called on app foreground: if permission was granted (e.g. in system
// settings) but no token is registered yet, register it now.
export async function ensurePushRegistration(): Promise<void> {
  if (Platform.OS === 'web' || !Device.isDevice) return;
  try {
    const existing = await Notifications.getPermissionsAsync();
    if (existing.status !== 'granted') return;
    const stored = await getStoredValue(PUSH_TOKEN_KEY);
    if (stored) return;
    await registerDevicePushToken();
  } catch {
    // Non-fatal
  }
}

export function configurePushNotificationHandler(): void {
  if (handlerConfigured || Platform.OS === 'web') return;
  handlerConfigured = true;

  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const data = notification.request.content.data as
        | { type?: unknown; conversationId?: unknown }
        | undefined;
      const targetConvId =
        typeof data?.conversationId === 'string' ? data.conversationId : null;

      // Incoming calls are rendered by CallOverlay via Socket.IO when app is active
      if (data?.type === 'incoming_call' && AppState.currentState === 'active') {
        return {
          shouldShowBanner: false,
          shouldShowList: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
        };
      }

      // Suppress duplicate foreground alert when user is already viewing this chat
      if (targetConvId && activeConversationId === targetConvId) {
        return {
          shouldShowBanner: false,
          shouldShowList: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
        };
      }

      return {
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
      };
    },
  });
}

export async function setupAndroidNotificationChannel(): Promise<void> {
  if (Platform.OS === 'web') return;

  if (Platform.OS === 'android') {
    try {
      await Notifications.setNotificationChannelAsync('messages', {
        name: 'Messages',
        importance: AndroidImportance.HIGH,
        vibrationPattern: [0, 200, 150, 200],
        lightColor: '#BFD535',
      });
      await Notifications.setNotificationChannelAsync('calls', {
        name: 'Incoming Calls',
        importance: AndroidImportance.MAX,
        vibrationPattern: [0, 500, 300, 500],
        lightColor: '#BFD535',
        bypassDnd: true,
        lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
      });
    } catch {
      // Ignore channel setup errors
    }
  }

  try {
    await Notifications.setNotificationCategoryAsync('incoming_call', [
      {
        identifier: 'accept',
        buttonTitle: 'Accept',
        options: { opensAppToForeground: true },
      },
      {
        identifier: 'decline',
        buttonTitle: 'Decline',
        options: { isDestructive: true, opensAppToForeground: false },
      },
    ]);
  } catch {
    // Ignore category registration errors
  }
}

export async function registerDevicePushToken(): Promise<string | null> {
  if (Platform.OS === 'web' || !Device.isDevice) {
    return null;
  }

  configurePushNotificationHandler();
  await setupAndroidNotificationChannel();

  // Re-register with the server if FCM/APNs rotates the device token.
  if (!tokenListenerBound) {
    tokenListenerBound = true;
    Notifications.addPushTokenListener(() => {
      void registerDevicePushToken();
    });
  }

  try {
    const existing = await Notifications.getPermissionsAsync();
    let finalStatus = existing.status;
    if (finalStatus !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      finalStatus = requested.status;
    }
    if (finalStatus !== 'granted') {
      return null;
    }

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const tokenRes = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined
    );
    const token = tokenRes.data?.trim();
    if (!token) return null;

    const platform: 'android' | 'ios' = Platform.OS === 'ios' ? 'ios' : 'android';
    await registerPushToken(token, platform);
    await setStoredValue(PUSH_TOKEN_KEY, token);
    return token;
  } catch (err) {
    console.warn('[CallinkPush] Token registration skipped/failed', err);
    return null;
  }
}

export async function unregisterDevicePushToken(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const token = await getStoredValue(PUSH_TOKEN_KEY);
    if (token) {
      await unregisterPushToken(token).catch(() => {});
      await deleteStoredValue(PUSH_TOKEN_KEY);
    }
  } catch {
    // Non-fatal
  }
  await syncAppBadgeCount(0);
}

export type CallNotificationActionData = {
  type: 'incoming_call' | 'missed_call';
  callId: string;
  conversationId: string | null;
  callType: 'audio' | 'video';
  callerId: string | null;
  callerName: string | null;
  callerUsername: string | null;
  callerAvatarUrl: string | null;
  actionIdentifier: string;
};

export function extractCallNotificationFromResponse(
  response: Notifications.NotificationResponse | null | undefined
): CallNotificationActionData | null {
  if (!response) return null;
  const data = response.notification.request.content.data as
    | Record<string, unknown>
    | undefined;
  const type = data?.type;
  if (type !== 'incoming_call' && type !== 'missed_call') return null;

  const callId = typeof data?.callId === 'string' ? data.callId : '';
  if (!callId) return null;

  return {
    type,
    callId,
    conversationId:
      typeof data?.conversationId === 'string' ? data.conversationId : null,
    callType: data?.callType === 'video' ? 'video' : 'audio',
    callerId: typeof data?.callerId === 'string' ? data.callerId : null,
    callerName: typeof data?.callerName === 'string' ? data.callerName : null,
    callerUsername:
      typeof data?.callerUsername === 'string' ? data.callerUsername : null,
    callerAvatarUrl:
      typeof data?.callerAvatarUrl === 'string' ? data.callerAvatarUrl : null,
    actionIdentifier: response.actionIdentifier,
  };
}

export function extractConversationIdFromResponse(
  response: Notifications.NotificationResponse | null | undefined
): string | null {
  if (!response) return null;
  const data = response.notification.request.content.data as
    | { type?: unknown; conversationId?: unknown }
    | undefined;
  if (
    (data?.type === 'message' || data?.type === 'missed_call') &&
    typeof data.conversationId === 'string' &&
    data.conversationId
  ) {
    return data.conversationId;
  }
  return null;
}
