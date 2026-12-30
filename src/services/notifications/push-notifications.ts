import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import {
  AndroidImportance,
  AndroidNotificationVisibility,
} from 'expo-notifications';
import { AppState, Platform } from 'react-native';

import { Colors } from '@/constants/theme';
import { ApiError } from '@/services/api/client';
import { registerPushToken, unregisterPushToken } from '@/services/api/users.api';
import {
  deleteStoredValue,
  getStoredValue,
  setStoredValue,
} from '@/services/auth/session-storage';

const PUSH_TOKEN_KEY = 'callink.push.token.v1';

// Push registration state
let activeConversationId: string | null = null;
let handlerConfigured = false;
let tokenListenerBound = false;

// Single-flight: a registration promise shared by concurrent callers.
let registrationInFlight: Promise<string | null> | null = null;
// Cooldown: timestamp (ms) until which registration is suppressed after a failure.
let registrationCooldownUntil = 0;
// Token most recently upserted to the backend *in this process*. Local
// storage alone is never trusted as proof of registration: after an
// install-over, signing change or FCM rotation the stored value can be
// stale while the server row is gone/dead. Every fresh process therefore
// re-fetches the current token and re-upserts it (the backend upsert is
// idempotent); within a process, repeat calls for the same token are
// skipped via this in-memory marker only.
let lastUpsertedToken: string | null = null;

const REGISTRATION_COOLDOWN_MS = 30_000;

function setRegistrationCooldown(ms: number): void {
  registrationCooldownUntil = Date.now() + ms;
}

function isRegistrationCooledDown(): boolean {
  return Date.now() >= registrationCooldownUntil;
}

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

// Called on app foreground: (re)register the *current* device token with
// the backend. Safe to call often — a token already upserted in this
// process is skipped, but a fresh process always re-upserts so stale
// local storage can never mask a missing/dead server-side token.
export async function ensurePushRegistration(): Promise<void> {
  if (Platform.OS === 'web' || !Device.isDevice) return;
  try {
    const existing = await Notifications.getPermissionsAsync();
    if (existing.status !== 'granted') {
      console.log('[CallinkPush] Registration skipped: notification permission not granted');
      return;
    }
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

      // App in foreground: never present OS notifications. Messages are
      // surfaced by the in-app toast (ForegroundMessageToast), calls by
      // the call overlay, and everything else updates in-app badges.
      // Presenting here too would duplicate the in-app UI.
      if (AppState.currentState === 'active') {
        return {
          shouldShowBanner: false,
          shouldShowList: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
        };
      }

      // Incoming calls are rendered by CallOverlay via Socket.IO when
      // the app is active (handled above); backgrounded calls fall
      // through to the OS presentation below.
      if (data?.type === 'incoming_call') {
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

  // Token rotation listener — bound here, independently of any
  // registration attempt, so a rotated FCM token is re-upserted even if
  // registration previously succeeded in this process.
  if (!tokenListenerBound) {
    tokenListenerBound = true;
    Notifications.addPushTokenListener((event) => {
      const rotated = event.data?.trim();
      if (!rotated || rotated === lastUpsertedToken) return;
      const platform: 'android' | 'ios' =
        event.type === 'ios' || Platform.OS === 'ios' ? 'ios' : 'android';
      void upsertPushToken(rotated, platform);
    });
  }
}

export async function setupAndroidNotificationChannel(): Promise<void> {
  if (Platform.OS === 'web') return;

  if (Platform.OS === 'android') {
    try {
      // v2 channels: the original 'messages'/'calls' channels were
      // created without a sound option, and Android channels are
      // immutable after creation — they can never gain sound. The v2
      // IDs start fresh with sound configured at creation time. The
      // backend payloads target these IDs (see push.service.ts).
      // 'messages_v2_silent' honors the per-user soundsEnabled
      // preference: channel sound wins over the payload sound field,
      // so preference-off recipients must land on a silent channel.
      await Notifications.setNotificationChannelAsync('messages_v2', {
        name: 'Messages',
        description: 'Notifications for new messages',
        importance: AndroidImportance.HIGH,
        sound: 'message_tone',
        vibrationPattern: [0, 200, 150, 200],
        lightColor: Colors.light.primary,
      });
      await Notifications.setNotificationChannelAsync('messages_v2_silent', {
        name: 'Messages (silent)',
        description: 'Message notifications with sound turned off in app settings',
        importance: AndroidImportance.HIGH,
        sound: null,
        vibrationPattern: [0, 200, 150, 200],
        lightColor: Colors.light.primary,
      });
      await Notifications.setNotificationChannelAsync('calls_v2', {
        name: 'Incoming Calls',
        description: 'Incoming call notifications',
        importance: AndroidImportance.MAX,
        sound: 'incoming_call_tone',
        vibrationPattern: [0, 500, 300, 500],
        lightColor: Colors.light.primary,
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

  try {
    // Message pushes carry categoryId 'message' (see backend
    // sendMessagePushNotification). The Reply action opens the app at
    // the conversation (handled by the response listener routing on
    // conversationId). Inline text reply inside the notification is
    // not supported for OS-displayed Expo notifications on Android.
    await Notifications.setNotificationCategoryAsync('message', [
      {
        identifier: 'reply',
        buttonTitle: 'Reply',
        options: { opensAppToForeground: true },
      },
    ]);
  } catch {
    // Ignore category registration errors
  }
}

// Upsert one token with the backend (idempotent server-side). Used by
// registration and by the rotation listener. Token values are never
// logged. Returns true only when the backend accepted the token.
async function upsertPushToken(
  token: string,
  platform: 'android' | 'ios'
): Promise<boolean> {
  try {
    await registerPushToken(token, platform);
  } catch (err) {
    if (err instanceof ApiError && err.status === 429) {
      const cooldownMs = err.retryAfterSeconds
        ? err.retryAfterSeconds * 1000
        : REGISTRATION_COOLDOWN_MS;
      console.log(
        `[CallinkPush] Registration rate limited (429), retry cooldown: ${cooldownMs / 1000}s`
      );
      setRegistrationCooldown(cooldownMs);
    } else {
      console.warn('[CallinkPush] Token registration failed');
      setRegistrationCooldown(REGISTRATION_COOLDOWN_MS);
    }
    return false;
  }
  lastUpsertedToken = token;
  await setStoredValue(PUSH_TOKEN_KEY, token).catch(() => {});
  console.log('[CallinkPush] Push token registered successfully');
  return true;
}

export async function registerDevicePushToken(): Promise<string | null> {
  if (Platform.OS === 'web' || !Device.isDevice) {
    return null;
  }

  // Single-flight: coalesce concurrent registration calls onto one in-flight promise.
  if (registrationInFlight) {
    console.log('[CallinkPush] Registration already in flight, coalescing caller');
    return registrationInFlight;
  }

  // Cooldown: don't hammer the server after a recent failure.
  if (!isRegistrationCooledDown()) {
    const remainingMs = registrationCooldownUntil - Date.now();
    console.log(
      `[CallinkPush] Registration skipped: cooldown active (~${Math.ceil(remainingMs / 1000)}s remaining)`
    );
    return null;
  }

  const run = async (): Promise<string | null> => {
    try {
      configurePushNotificationHandler();
      await setupAndroidNotificationChannel();

      const existing = await Notifications.getPermissionsAsync();
      let finalStatus = existing.status;
      if (finalStatus !== 'granted') {
        const requested = await Notifications.requestPermissionsAsync();
        finalStatus = requested.status;
      }
      if (finalStatus !== 'granted') {
        console.log('[CallinkPush] Registration skipped: notification permission not granted');
        return null;
      }

      // Always fetch the *current* token — never trust local storage,
      // which can hold a token the server has since discarded.
      const projectId =
        Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
      const tokenRes = await Notifications.getExpoPushTokenAsync(
        projectId ? { projectId } : undefined
      );
      const token = tokenRes.data?.trim();
      if (!token) {
        console.log('[CallinkPush] Registration skipped: no push token received');
        return null;
      }

      // Already upserted this exact token in this process: nothing to do.
      if (token === lastUpsertedToken) {
        return token;
      }

      const platform: 'android' | 'ios' = Platform.OS === 'ios' ? 'ios' : 'android';
      const ok = await upsertPushToken(token, platform);
      return ok ? token : null;
    } catch {
      console.warn('[CallinkPush] Token registration failed');
      setRegistrationCooldown(REGISTRATION_COOLDOWN_MS);
      return null;
    } finally {
      registrationInFlight = null;
    }
  };

  registrationInFlight = run();
  return registrationInFlight;
}

export async function unregisterDevicePushToken(): Promise<void> {
  if (Platform.OS === 'web') return;
  lastUpsertedToken = null;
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

/**
 * Dismiss OS-presented notifications for one conversation (message and
 * missed-call pushes). Called when the conversation is opened so the
 * shade stays in sync with what the user has already read in-app.
 */
export async function dismissPresentedNotificationsForConversation(
  conversationId: string
): Promise<void> {
  if (Platform.OS === 'web' || !conversationId) return;
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    await Promise.all(
      presented
        .filter((n) => {
          const data = n.request.content.data as
            | { type?: unknown; conversationId?: unknown }
            | undefined;
          return (
            (data?.type === 'message' || data?.type === 'missed_call') &&
            data.conversationId === conversationId
          );
        })
        .map((n) => Notifications.dismissNotificationAsync(n.request.identifier))
    );
  } catch {
    // Presented-notification listing is unsupported in some runtimes
  }
}

/**
 * Dismiss OS-presented Expo incoming-call notifications. Used to avoid
 * duplicate call alerts (the Expo push and the Notifee full-screen
 * notification can both appear while the app is backgrounded but
 * alive) and to clear stale call alerts when a call ends.
 */
export async function dismissPresentedCallNotifications(
  callId?: string | null
): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    await Promise.all(
      presented
        .filter((n) => {
          const data = n.request.content.data as
            | { type?: unknown; callId?: unknown }
            | undefined;
          return (
            data?.type === 'incoming_call' &&
            (!callId || data.callId === callId)
          );
        })
        .map((n) => Notifications.dismissNotificationAsync(n.request.identifier))
    );
  } catch {
    // Presented-notification listing is unsupported in some runtimes
  }
}

const COMMENT_NOTIFICATION_TYPES = new Set([
  'post_comment',
  'comment_reply',
  'comment_mention',
  'post_mention',
  'post_repost',
  'post_quote_repost',
]);

/**
 * Deep-link payload for comment pushes: the backend sends
 * { type, postId, commentId, actorId } so a tap can open the exact
 * post's comments and highlight the comment.
 */
export function extractPostDeepLinkFromResponse(
  response: Notifications.NotificationResponse | null | undefined
): { postId: string; commentId: string | null } | null {
  if (!response) return null;
  const data = response.notification.request.content.data as
    | { type?: unknown; postId?: unknown; statusId?: unknown; commentId?: unknown }
    | undefined;
  if (typeof data?.type !== 'string' || !COMMENT_NOTIFICATION_TYPES.has(data.type)) {
    return null;
  }
  const postId =
    typeof data.postId === 'string'
      ? data.postId
      : typeof data.statusId === 'string'
        ? data.statusId
        : null;
  if (!postId) return null;
  return {
    postId,
    commentId: typeof data.commentId === 'string' && data.commentId ? data.commentId : null,
  };
}