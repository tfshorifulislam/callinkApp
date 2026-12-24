import Constants from 'expo-constants';
import { Platform } from 'react-native';

function validateHttpUrl(raw: string, envName: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`[CallinkConfig] Invalid URL for ${envName}: "${raw}"`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `[CallinkConfig] Invalid protocol for ${envName}: "${parsed.protocol}". Expected http: or https:.`
    );
  }

  return trimmed;
}

function resolveDevHostOrigin(): string {
  const hostUri = Constants.expoConfig?.hostUri;
  if (hostUri) {
    const host = hostUri.split(':')[0]?.trim();
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      return `http://${host}:8000`;
    }
  }

  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:8000';
  }

  return 'http://localhost:8000';
}

function resolveBackendOrigin(): string {
  const envBackendUrl = process.env.EXPO_PUBLIC_BACKEND_URL;
  if (envBackendUrl && envBackendUrl.trim().length > 0) {
    return validateHttpUrl(envBackendUrl, 'EXPO_PUBLIC_BACKEND_URL').replace(/\/api$/i, '');
  }

  const envApiUrl = process.env.EXPO_PUBLIC_API_URL;
  if (envApiUrl && envApiUrl.trim().length > 0) {
    return validateHttpUrl(envApiUrl, 'EXPO_PUBLIC_API_URL').replace(/\/api$/i, '');
  }

  return resolveDevHostOrigin();
}

function resolveApiBaseUrl(backendOrigin: string): string {
  const envApiUrl = process.env.EXPO_PUBLIC_API_URL;
  if (
    !process.env.EXPO_PUBLIC_BACKEND_URL?.trim() &&
    envApiUrl &&
    envApiUrl.trim().length > 0
  ) {
    const normalized = validateHttpUrl(envApiUrl, 'EXPO_PUBLIC_API_URL');
    return normalized.endsWith('/api') ? normalized : `${normalized}/api`;
  }

  return `${backendOrigin}/api`;
}

function resolveSocketUrl(backendOrigin: string): string {
  const envSocket = process.env.EXPO_PUBLIC_SOCKET_URL;
  if (envSocket && envSocket.trim().length > 0) {
    return validateHttpUrl(envSocket, 'EXPO_PUBLIC_SOCKET_URL');
  }
  return backendOrigin;
}

export const BACKEND_URL = resolveBackendOrigin();
export const API_BASE_URL = resolveApiBaseUrl(BACKEND_URL);
export const SOCKET_URL = resolveSocketUrl(BACKEND_URL);
