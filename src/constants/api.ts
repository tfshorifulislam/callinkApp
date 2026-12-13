import Constants from 'expo-constants';
import { Platform } from 'react-native';

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
}

function resolveDefaultApiBaseUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_API_URL;
  if (envUrl && envUrl.trim().length > 0) {
    return normalizeBaseUrl(envUrl);
  }

  const hostUri = Constants.expoConfig?.hostUri;
  if (hostUri) {
    const host = hostUri.split(':')[0]?.trim();
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      return `http://${host}:8000/api`;
    }
  }

  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:8000/api';
  }

  return 'http://localhost:8000/api';
}

export const API_BASE_URL = resolveDefaultApiBaseUrl();

/**
 * Base URL for starting the Google OAuth browser flow.
 *
 * The backend stores the OAuth `state` in a host-only cookie on
 * whichever host serves /auth/google, but Google redirects back to
 * the backend's configured callback URL, which is hosted on the web
 * origin (qbchat.vercel.app), not on the onrender API host. If the
 * mobile app initiates OAuth against the onrender host, the state
 * cookie is scoped to onrender and never reaches the callback host,
 * so state validation fails with INVALID_OAUTH_STATE. Initiation
 * must therefore happen on the same host that receives Google's
 * callback. All other REST/socket traffic keeps using API_BASE_URL.
 * Override with EXPO_PUBLIC_OAUTH_BASE_URL when the deployment's
 * web/callback origin differs.
 */
function resolveOAuthBaseUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_OAUTH_BASE_URL;
  if (envUrl && envUrl.trim().length > 0) {
    return normalizeBaseUrl(envUrl);
  }
  if (API_BASE_URL.includes('onrender.com')) {
    return 'https://qbchat.vercel.app/api';
  }
  return API_BASE_URL;
}

export const OAUTH_BASE_URL = resolveOAuthBaseUrl();

function resolveSocketUrl(): string {
  const envSocket = process.env.EXPO_PUBLIC_SOCKET_URL;
  if (envSocket && envSocket.trim().length > 0) {
    return envSocket.trim().replace(/\/+$/, '');
  }
  const normalizedApi = API_BASE_URL.replace(/\/api$/i, '');
  if (normalizedApi.includes('qbchat.vercel.app')) {
    return 'https://message-webapp-server.onrender.com';
  }
  return normalizedApi;
}

export const SOCKET_URL = resolveSocketUrl();
