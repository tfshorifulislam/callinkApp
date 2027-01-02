import {
  GoogleSignin,
  isCancelledResponse,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from '@react-native-google-signin/google-signin';

import { API_BASE_URL } from '@/constants/api';
import {
  exchangeGoogleIdToken,
  mapBackendUser,
  MobileAuthExchangeError,
  type BackendAuthUser,
} from '@/services/auth/google-mobile-exchange';
import type { AuthSession, AuthUser } from '@/types/auth';
import { AuthError } from '@/types/auth';

const DEFAULT_GOOGLE_WEB_CLIENT_ID =
  "234323105958-5h32apllgt0lh4vgon7bu1ujtid8t9g5.apps.googleusercontent.com";

const GOOGLE_WEB_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() ||
  DEFAULT_GOOGLE_WEB_CLIENT_ID;

type BackendAuthMeResponse = {
  success?: boolean;
  data?: BackendAuthUser;
  message?: string;
};

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const AUTH_FETCH_TIMEOUT_MS = 15_000;

const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

let isGoogleSignInConfigured = false;
let signInInFlight: Promise<AuthSession> | null = null;

function ensureGoogleSignInConfigured(): void {
  if (isGoogleSignInConfigured) return;
  GoogleSignin.configure({
    webClientId: GOOGLE_WEB_CLIENT_ID,
    offlineAccess: false,
  });
  isGoogleSignInConfigured = true;
}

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
        ? 'beeSky server took too long to respond. Please try again.'
        : `Could not reach beeSky server (${API_BASE_URL}). Check your network connection.`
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
      body?.message || `Failed to verify beeSky account (${response.status}).`
    );
  }

  console.info('[CallinkAuth] ' + endpointLabel + ' succeeded', {
    userId: body.data.id,
  });

  return {
    status: response.status,
    user: mapBackendUser(body.data),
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

export async function signOutFromGoogle(): Promise<void> {
  try {
    ensureGoogleSignInConfigured();
    await GoogleSignin.signOut();
  } catch {
    // Best-effort native Google sign-out so account selection is offered next time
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

function mapNativeGoogleSignInError(err: unknown): AuthError {
  if (err instanceof AuthError) {
    return err;
  }

  if (isErrorWithCode(err)) {
    switch (err.code) {
      case statusCodes.SIGN_IN_CANCELLED:
        return new AuthError('cancelled', 'Google sign-in was cancelled.');
      case statusCodes.IN_PROGRESS:
        return new AuthError('unknown', 'Google sign-in is already in progress.');
      case statusCodes.PLAY_SERVICES_NOT_AVAILABLE:
        return new AuthError(
          'not_configured',
          'Google Play Services is unavailable or needs to be updated on this device.'
        );
      case '7':
      case 'NETWORK_ERROR':
        return new AuthError(
          'network',
          'Network error during Google sign-in. Check your connection and try again.'
        );
      case '10':
      case 'DEVELOPER_ERROR':
        return new AuthError(
          'not_configured',
          'Google Sign-In is not configured for this app signature.'
        );
      default:
        break;
    }
  }

  const message = err instanceof Error ? err.message : String(err);
  if (message.toLowerCase().includes('network')) {
    return new AuthError(
      'network',
      'Network error during Google sign-in. Check your connection and try again.'
    );
  }

  return new AuthError('unknown', 'Google sign-in failed. Please try again.');
}

export async function signInWithGoogle(): Promise<AuthSession> {
  if (signInInFlight) {
    return signInInFlight;
  }

  signInInFlight = (async (): Promise<AuthSession> => {
    ensureGoogleSignInConfigured();

    let idToken: string | null = null;

    try {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const signInResponse = await GoogleSignin.signIn();

      if (isCancelledResponse(signInResponse)) {
        throw new AuthError('cancelled', 'Google sign-in was cancelled.');
      }

      if (!isSuccessResponse(signInResponse)) {
        throw new AuthError('unknown', 'Google sign-in did not complete. Please try again.');
      }

      idToken = signInResponse.data.idToken;
      if (!idToken) {
        const tokens = await GoogleSignin.getTokens().catch(() => null);
        idToken = tokens?.idToken ?? null;
      }
    } catch (err) {
      const mapped = mapNativeGoogleSignInError(err);
      if (mapped.code !== 'cancelled') {
        console.warn('[CallinkAuth] Native Google Sign-In failed', {
          code: mapped.code,
          rawCode: isErrorWithCode(err) ? err.code : null,
        });
      }
      throw mapped;
    }

    if (!idToken) {
      throw new AuthError(
        'not_configured',
        'Google did not return an ID token. Check the Web OAuth Client ID configuration.'
      );
    }

    let exchanged: { accessToken: string; user?: AuthUser };
    try {
      exchanged = await exchangeGoogleIdToken({
        apiBaseUrl: API_BASE_URL,
        idToken,
      });
    } catch (err) {
      if (err instanceof MobileAuthExchangeError) {
        throw new AuthError(err.code, err.message);
      }
      throw err;
    }

    const { accessToken, user: exchangedUser } = exchanged;

    // /api/auth/google/mobile already returns the authoritative user record
    // from PostgreSQL, avoiding a redundant sequential /users/me round-trip.
    const user = exchangedUser ?? (await fetchSessionUser(accessToken));
    const expiresAt = decodeJwtExpiryMs(accessToken);

    return {
      accessToken,
      expiresAt,
      user,
    };
  })();

  try {
    return await signInInFlight;
  } finally {
    signInInFlight = null;
  }
}
