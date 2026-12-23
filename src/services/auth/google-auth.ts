import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { AppState } from 'react-native';

import { API_BASE_URL, OAUTH_BASE_URL } from '@/constants/api';
import type { AuthSession, AuthUser } from '@/types/auth';
import { AuthError } from '@/types/auth';

WebBrowser.maybeCompleteAuthSession();

type BackendAuthMeResponse = {
  success?: boolean;
  data?: {
    id: string;
    name: string;
    email?: string | null;
    avatarUrl?: string | null;
  };
  message?: string;
};

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const AUTH_FETCH_TIMEOUT_MS = 15_000;
const ANDROID_DISMISS_GRACE_MS = 700;

const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64Url(input: string): string {
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/');
  if (typeof globalThis.atob === 'function') {
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    return globalThis.atob(padded);
  }
  const clean = base64.replace(/=+$/, '');
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const val = BASE64_CHARS.indexOf(clean[i]);
    if (val < 0) continue;
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buffer >> bits) & 0xff);
    }
  }
  return out;
}

function decodeJwtExpiryMs(token: string): number {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[1]) {
      return Date.now() + SEVEN_DAYS_MS;
    }
    const decoded = decodeBase64Url(parts[1]);
    const payload = JSON.parse(decoded) as { exp?: unknown };
    if (typeof payload.exp === 'number' && Number.isFinite(payload.exp)) {
      return payload.exp * 1000;
    }
  } catch {
    // Fall back to default 7d TTL matching callink-server
  }
  return Date.now() + SEVEN_DAYS_MS;
}

function mapOAuthErrorMessage(code: string): string {
  switch (code) {
    case 'oauth_denied':
      return 'Google sign-in was cancelled or denied.';
    case 'email_not_verified':
      return 'Your Google email address is not verified.';
    case 'account_inactive':
      return 'Your QMeet account is currently inactive.';
    default:
      return 'Google sign-in failed. Please try again.';
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = AUTH_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchMe(
  accessToken: string,
  path: '/auth/me' | '/users/me',
  endpointLabel: string
): Promise<{ user: AuthUser; status: number }> {
  console.info('[CallinkAuth] Verifying session with ' + endpointLabel, {
    apiBaseUrl: API_BASE_URL,
  });

  let response: Response;
  try {
    response = await fetchWithTimeout(`${API_BASE_URL}${path}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    console.warn('[CallinkAuth] ' + endpointLabel + ' request failed', {
      isTimeout,
      error: err instanceof Error ? err.message : String(err),
    });
    throw new AuthError(
      'network',
      isTimeout
        ? 'QMeet server took too long to respond. Please try again.'
        : `Could not reach QMeet server (${API_BASE_URL}). Check your network connection.`
    );
  }

  let body: BackendAuthMeResponse | null = null;
  try {
    body = (await response.json()) as BackendAuthMeResponse;
  } catch {
    body = null;
  }

  if (!response.ok || !body?.data?.id) {
    console.warn('[CallinkAuth] ' + endpointLabel + ' rejected token', {
      status: response.status,
      message: body?.message ?? null,
    });
    if (response.status === 401 || response.status === 403) {
      throw new AuthError(
        'invalid_session',
        body?.message || 'Your session has expired. Please sign in again.'
      );
    }
    throw new AuthError(
      'unknown',
      body?.message || `Failed to verify QMeet account (${response.status}).`
    );
  }

  console.info('[CallinkAuth] ' + endpointLabel + ' succeeded', {
    userId: body.data.id,
  });

  return {
    status: response.status,
    user: {
      id: body.data.id,
      name: body.data.name,
      email: body.data.email ?? undefined,
      avatarUrl: body.data.avatarUrl ?? undefined,
    },
  };
}

/** Auth/session probe. Used as a fallback when the profile endpoint is unavailable. */
export async function fetchCurrentUser(
  accessToken: string
): Promise<{ user: AuthUser; status: number }> {
  return fetchMe(accessToken, '/auth/me', '/api/auth/me');
}

/**
 * Authoritative profile for the session. /users/me is the endpoint that
 * returns the saved database profile (name/avatar/username), so the mobile
 * must hydrate from it instead of trusting any other source.
 */
export async function fetchUserProfile(
  accessToken: string
): Promise<{ user: AuthUser; status: number }> {
  return fetchMe(accessToken, '/users/me', '/api/users/me');
}

export async function logoutFromServer(accessToken?: string): Promise<void> {
  try {
    await fetchWithTimeout(
      `${API_BASE_URL}/auth/logout`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
      },
      8000
    );
  } catch {
    // Best-effort server logout; local SecureStore session is still cleared
  }
}

export async function fetchSessionUser(
  accessToken: string
): Promise<AuthUser> {
  try {
    return (await fetchUserProfile(accessToken)).user;
  } catch (err) {
    if (err instanceof AuthError && err.code === 'invalid_session') throw err;
    // Profile endpoint unavailable: fall back to the auth probe so a
    // transient /users/me failure doesn't block sign-in.
    return (await fetchCurrentUser(accessToken)).user;
  }
}

export async function completeOAuthFromCallbackUrl(
  callbackUrl: string
): Promise<AuthSession> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(callbackUrl);
  } catch {
    throw new AuthError('invalid_session', 'Received an invalid authentication callback.');
  }

  const oauthError = parsedUrl.searchParams.get('error');
  if (oauthError) {
    console.warn('[CallinkAuth] Callback returned error', { oauthError });
    throw new AuthError(
      oauthError === 'oauth_denied' ? 'cancelled' : 'unknown',
      mapOAuthErrorMessage(oauthError)
    );
  }

  const token = parsedUrl.searchParams.get('token')?.trim();
  console.info('[CallinkAuth] Parsed callback URL', {
    hasToken: Boolean(token),
    tokenLength: token?.length ?? 0,
  });

  if (!token) {
    throw new AuthError(
      'invalid_session',
      'No authentication token was returned by the QMeet server.'
    );
  }

  const user = await fetchSessionUser(token);
  const expiresAt = decodeJwtExpiryMs(token);

  return {
    accessToken: token,
    expiresAt,
    user,
  };
}

export function isAuthCallbackUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  return url.includes('auth/callback') && (url.includes('token=') || url.includes('error='));
}

let activeOAuthCallbackResolver: ((url: string) => void) | null = null;

export function notifyOAuthCallbackUrl(url: string): boolean {
  if (!isAuthCallbackUrl(url)) return false;
  console.info('[CallinkAuth] notifyOAuthCallbackUrl', {
    hasActiveResolver: Boolean(activeOAuthCallbackResolver),
  });
  if (activeOAuthCallbackResolver) {
    const resolve = activeOAuthCallbackResolver;
    activeOAuthCallbackResolver = null;
    resolve(url);
    return true;
  }
  return false;
}

export async function signInWithGoogle(): Promise<AuthSession> {
  const redirectUri = Linking.createURL('auth/callback');
  // Initiate on OAUTH_BASE_URL (the host Google redirects back to),
  // not API_BASE_URL: the backend's host-only OAuth state cookie must
  // be set on the callback host or validation fails with
  // INVALID_OAUTH_STATE. See OAUTH_BASE_URL in constants/api.
  const authUrl = `${OAUTH_BASE_URL}/auth/google?redirectUri=${encodeURIComponent(redirectUri)}`;

  console.info('[CallinkAuth] 1. Starting Google OAuth', {
    apiBaseUrl: API_BASE_URL,
    oauthBaseUrl: OAUTH_BASE_URL,
    redirectUri,
    authUrl,
    executionEnvironment: Constants.executionEnvironment,
    appScheme: Constants.expoConfig?.scheme ?? null,
  });

  // Guard against Android AppState firing 'active' a few milliseconds before
  // Linking delivers the redirect URL to WebBrowser.openAuthSessionAsync,
  // or Expo Router handling the deep link directly via /auth/callback.
  let capturedRedirectUrl: string | null = null;
  let resolveCaptured: ((url: string) => void) | null = null;
  const capturedPromise = new Promise<string>((resolve) => {
    resolveCaptured = (url: string) => {
      capturedRedirectUrl = url;
      resolve(url);
    };
    activeOAuthCallbackResolver = resolveCaptured;
  });

  const urlSub = Linking.addEventListener('url', ({ url }) => {
    console.info('[CallinkAuth] 2. Linking URL event received', { url });
    if (url.startsWith(redirectUri) || isAuthCallbackUrl(url)) {
      resolveCaptured?.(url);
    }
  });

  const appStateSub = AppState.addEventListener('change', (nextState) => {
    console.info('[CallinkAuth] AppState changed during OAuth', { nextState });
  });

  try {
    const result = await Promise.race([
      WebBrowser.openAuthSessionAsync(authUrl, redirectUri),
      capturedPromise.then((url) => ({
        type: 'success' as const,
        url,
      })),
    ]);

    console.info('[CallinkAuth] 3. OAuth browser race resolved', {
      type: result.type,
      hasResultUrl: result.type === 'success' ? Boolean(result.url) : false,
      hasCapturedUrl: Boolean(capturedRedirectUrl),
    });

    if (result.type === 'success' && result.url) {
      return await completeOAuthFromCallbackUrl(result.url);
    }

    if (capturedRedirectUrl) {
      return await completeOAuthFromCallbackUrl(capturedRedirectUrl);
    }

    if (result.type === 'dismiss') {
      const lateUrl = await Promise.race<string | null>([
        capturedPromise,
        new Promise<null>((resolve) =>
          setTimeout(() => resolve(null), ANDROID_DISMISS_GRACE_MS)
        ),
      ]);
      if (lateUrl) {
        return await completeOAuthFromCallbackUrl(lateUrl);
      }
      const initialUrl = await Linking.getInitialURL().catch(() => null);
      console.info('[CallinkAuth] Checked getInitialURL after dismiss', {
        hasInitialUrl: Boolean(initialUrl),
      });
      if (isAuthCallbackUrl(initialUrl)) {
        return await completeOAuthFromCallbackUrl(initialUrl);
      }
    }

    if (result.type === 'cancel' || result.type === 'dismiss') {
      throw new AuthError('cancelled', 'Google sign-in was cancelled.');
    }

    throw new AuthError('unknown', 'Google sign-in did not complete. Please try again.');
  } finally {
    if (activeOAuthCallbackResolver === resolveCaptured) {
      activeOAuthCallbackResolver = null;
    }
    urlSub.remove();
    appStateSub.remove();
  }
}
