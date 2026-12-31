import type { AuthErrorCode, AuthUser } from '../../types/auth';

export class MobileAuthExchangeError extends Error {
  readonly code: AuthErrorCode;

  constructor(code: AuthErrorCode, message: string) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
  }
}

export type BackendAuthUser = {
  id: string;
  name: string;
  email?: string | null;
  avatarUrl?: string | null;
  spaceOnboardingCompleted?: boolean;
};

type BackendMobileGoogleAuthResponse = {
  success?: boolean;
  data?: {
    token?: string;
    user?: BackendAuthUser;
  };
  message?: string;
  error?: {
    code?: string;
    message?: string;
  };
};

export const MOBILE_AUTH_TIMEOUT_MS = 20_000;
const DEFAULT_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 5_000;
const MAX_EXCHANGE_ATTEMPTS = 2;

export function mapBackendUser(user: BackendAuthUser): AuthUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email ?? undefined,
    avatarUrl: user.avatarUrl ?? undefined,
    ...(typeof user.spaceOnboardingCompleted === 'boolean'
      ? { spaceOnboardingCompleted: user.spaceOnboardingCompleted }
      : {}),
  };
}

export function isRetryableExchangeStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

export function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(Math.max(seconds * 1000, 250), MAX_RETRY_DELAY_MS);
    }
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - Date.now();
    if (delta > 0) {
      return Math.min(Math.max(delta, 250), MAX_RETRY_DELAY_MS);
    }
  }
  return null;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function exchangeGoogleIdToken(params: {
  apiBaseUrl: string;
  idToken: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ accessToken: string; user?: AuthUser }> {
  const {
    apiBaseUrl,
    idToken,
    fetchImpl = fetch,
    timeoutMs = MOBILE_AUTH_TIMEOUT_MS,
    sleep = defaultSleep,
  } = params;

  for (let attempt = 1; attempt <= MAX_EXCHANGE_ATTEMPTS; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetchImpl(`${apiBaseUrl}/auth/google/mobile`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ idToken }),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      console.warn('[CallinkAuth] /api/auth/google/mobile request failed', {
        attempt,
        isTimeout,
        error: err instanceof Error ? err.message : String(err),
      });

      if (attempt < MAX_EXCHANGE_ATTEMPTS) {
        await sleep(DEFAULT_RETRY_DELAY_MS);
        continue;
      }

      throw new MobileAuthExchangeError(
        'network',
        isTimeout
          ? 'beeSky server took too long to respond. Please try again.'
          : `Could not reach beeSky server (${apiBaseUrl}). Check your network connection.`
      );
    } finally {
      clearTimeout(timer);
    }

    let body: BackendMobileGoogleAuthResponse | null = null;
    try {
      body = (await response.json()) as BackendMobileGoogleAuthResponse;
    } catch {
      body = null;
    }

    const backendMessage = body?.error?.message || body?.message || undefined;
    const token = body?.data?.token?.trim();

    if (response.ok && body?.success && token) {
      return {
        accessToken: token,
        user: body.data?.user?.id ? mapBackendUser(body.data.user) : undefined,
      };
    }

    console.warn('[CallinkAuth] /api/auth/google/mobile rejected login', {
      attempt,
      status: response.status,
      code: body?.error?.code ?? null,
      message: backendMessage ?? null,
    });

    // Retry once on transient gateway/rate-limit responses; never retry 400/401/403/404/409.
    if (
      attempt < MAX_EXCHANGE_ATTEMPTS &&
      isRetryableExchangeStatus(response.status)
    ) {
      const retryAfterMs =
        parseRetryAfterMs(response.headers?.get?.('retry-after') ?? null) ??
        DEFAULT_RETRY_DELAY_MS;
      await sleep(retryAfterMs);
      continue;
    }

    if (response.status === 401 || response.status === 403) {
      throw new MobileAuthExchangeError(
        'invalid_session',
        backendMessage || 'Google authentication failed. Please try again.'
      );
    }

    throw new MobileAuthExchangeError(
      'unknown',
      backendMessage || `Google sign-in failed (${response.status}).`
    );
  }

  throw new MobileAuthExchangeError('unknown', 'Google sign-in failed. Please try again.');
}
