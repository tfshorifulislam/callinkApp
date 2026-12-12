import { API_BASE_URL } from '@/constants/api';

const REQUEST_TIMEOUT_MS = 15_000;

let tokenGetter: (() => string | null) | null = null;

export function registerApiTokenGetter(getter: () => string | null): void {
  tokenGetter = getter;
}

export function getApiAccessToken(): string | null {
  return tokenGetter?.() ?? null;
}

export type RateLimitWindowInfo = {
  limit?: number;
  remaining?: number;
  resetSeconds?: number;
};

/**
 * Rate-limit headers observed on a response. `hourly`/`weekly` are only
 * set when the server sends dedicated per-window header sets; otherwise
 * the standard single set lands in the top-level fields.
 */
export type ResponseRateLimitInfo = RateLimitWindowInfo & {
  hourly?: RateLimitWindowInfo;
  weekly?: RateLimitWindowInfo;
};

function parseHeaderInt(value: string | null): number | undefined {
  if (value === null) return undefined;
  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseWindowHeaders(
  headers: Headers,
  prefixes: string[]
): RateLimitWindowInfo | undefined {
  let limit: number | undefined;
  let remaining: number | undefined;
  let resetSeconds: number | undefined;
  for (const prefix of prefixes) {
    limit ??= parseHeaderInt(headers.get(`${prefix}limit`));
    remaining ??= parseHeaderInt(headers.get(`${prefix}remaining`));
    if (resetSeconds === undefined) {
      const rawReset = parseHeaderInt(headers.get(`${prefix}reset`));
      if (rawReset !== undefined) {
        // Draft-standard resets are seconds-until-reset; some servers
        // send an epoch timestamp instead.
        resetSeconds =
          rawReset > 1_000_000_000
            ? Math.max(0, Math.round(rawReset - Date.now() / 1000))
            : rawReset;
      }
    }
  }
  return limit === undefined && remaining === undefined && resetSeconds === undefined
    ? undefined
    : { limit, remaining, resetSeconds };
}

export function parseResponseRateLimitHeaders(
  headers: Headers
): ResponseRateLimitInfo {
  const primary = parseWindowHeaders(headers, ['ratelimit-', 'x-ratelimit-']);
  const hourly = parseWindowHeaders(headers, [
    'x-mutual-hourly-ratelimit-',
    'x-mutual-request-hourly-ratelimit-',
    'x-hourly-ratelimit-',
    'ratelimit-hourly-',
    'x-ratelimit-hourly-',
  ]);
  const weekly = parseWindowHeaders(headers, [
    'x-mutual-weekly-ratelimit-',
    'x-mutual-request-weekly-ratelimit-',
    'x-weekly-ratelimit-',
    'ratelimit-weekly-',
    'x-ratelimit-weekly-',
  ]);
  return {
    limit: primary?.limit,
    remaining: primary?.remaining,
    resetSeconds: primary?.resetSeconds,
    hourly,
    weekly,
  };
}

export class ApiError extends Error {
  status: number;
  code?: string;
  retryAfterSeconds?: number;
  rateLimit?: ResponseRateLimitInfo;

  constructor(
    message: string,
    status: number,
    code?: string,
    retryAfterSeconds?: number,
    rateLimit?: ResponseRateLimitInfo
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
    this.rateLimit = rateLimit;
  }
}

type RequestOptions = Omit<RequestInit, 'body'> & {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Called with the response's rate-limit headers (success and error). */
  onResponseHeaders?: (rateLimit: ResponseRateLimitInfo) => void;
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
  const {
    body,
    query,
    headers: customHeaders,
    method = 'GET',
    onResponseHeaders,
    ...rest
  } = options;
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

    const rateLimit = parseResponseRateLimitHeaders(response.headers);
    onResponseHeaders?.(rateLimit);

    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const payload = isJson
      ? ((await response.json()) as {
          message?: string;
          code?: string;
          error?: { message?: string; code?: string } | string;
        })
      : null;

    // The API reports failures as {"success":false,"error":{code,message}}
    // (and sometimes at the top level); read both so callers get the real
    // code/message instead of the generic fallback below.
    const nestedError =
      payload?.error && typeof payload.error === 'object'
        ? payload.error
        : undefined;
    const errorMessage =
      payload?.message ??
      nestedError?.message ??
      (typeof payload?.error === 'string' ? payload.error : undefined);
    const errorCode = payload?.code ?? nestedError?.code;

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
        errorMessage || `Request failed (${response.status})`,
        response.status,
        errorCode,
        retryAfterSeconds,
        rateLimit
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
      'Network request failed. Please check your connection and try again.',
      0,
      'NETWORK_ERROR'
    );
  } finally {
    clearTimeout(timeout);
  }
}
