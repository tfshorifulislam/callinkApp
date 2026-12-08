import { API_BASE_URL } from '@/constants/api';

const REQUEST_TIMEOUT_MS = 15_000;

let tokenGetter: (() => string | null) | null = null;

export function registerApiTokenGetter(getter: () => string | null): void {
  tokenGetter = getter;
}

export function getApiAccessToken(): string | null {
  return tokenGetter?.() ?? null;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  retryAfterSeconds?: number;

  constructor(message: string, status: number, code?: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

type RequestOptions = Omit<RequestInit, 'body'> & {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
};

function buildUrl(
  path: string,
  query?: Record<string, string | number | boolean | undefined | null>
): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = new URL(`${API_BASE_URL}${normalizedPath}`);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    }
  }

  return url.toString();
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { body, query, headers: customHeaders, method = 'GET', ...rest } = options;
  const headers = new Headers(customHeaders);
  headers.set('Accept', 'application/json');

  const token = tokenGetter?.();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let requestBody: BodyInit | undefined;
  if (body !== undefined) {
    if (body instanceof FormData) {
      requestBody = body;
    } else {
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      requestBody = JSON.stringify(body);
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(buildUrl(path, query), {
      ...rest,
      method: method.toUpperCase(),
      headers,
      body: requestBody,
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const payload = isJson
      ? ((await response.json()) as {
          message?: string;
          code?: string;
        })
      : null;

    if (!response.ok) {
      let retryAfterSeconds: number | undefined;
      const retryAfter = response.headers.get('retry-after');
      if (retryAfter) {
        const parsedSeconds = parseInt(retryAfter, 10);
        if (!Number.isNaN(parsedSeconds)) {
          retryAfterSeconds = parsedSeconds;
        } else {
          // Retry-After can be an HTTP-date; fall back to parsing it as a date.
          const retryDate = new Date(retryAfter);
          if (!isNaN(retryDate.getTime())) {
            retryAfterSeconds = Math.max(0, Math.floor((retryDate.getTime() - Date.now()) / 1000));
          }
        }
      }
      throw new ApiError(
        payload?.message || `Request failed (${response.status})`,
        response.status,
        payload?.code,
        retryAfterSeconds
      );
    }

    return payload as T;
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ApiError('Request timed out. Please check your connection.', 408, 'TIMEOUT');
    }
    throw new ApiError(
      err instanceof Error ? err.message : 'Network error',
      0,
      'NETWORK_ERROR'
    );
  } finally {
    clearTimeout(timeout);
  }
}
