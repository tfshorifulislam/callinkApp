/**
 * Pure Mutual-request rate-limit helpers (no imports, no side effects).
 *
 * Server limits (unchanged, per authenticated user):
 * - 30 Mutual requests per hour
 * - 70 Mutual requests per 7 days
 *
 * The backend signals a limit hit with HTTP 429; the window (hourly vs
 * weekly) is resolved from, in order: dedicated hourly/weekly rate-limit
 * headers, the standard rate-limit header set (matched by its limit
 * value), the error code/message text, and finally the locally tracked
 * send usage. When the backend exposes no usable signal the hourly
 * window is assumed, as it is the stricter limit reached first.
 */

export const MUTUAL_HOURLY_LIMIT = 30;
export const MUTUAL_WEEKLY_LIMIT = 70;
export const MUTUAL_HOURLY_WARNING_THRESHOLD = 25;
export const MUTUAL_WEEKLY_WARNING_THRESHOLD = 60;

export const MUTUAL_HOURLY_LIMIT_MESSAGE =
  'Your hourly Mutual request limit has been reached. Please try again later.';
export const MUTUAL_WEEKLY_LIMIT_MESSAGE =
  "You've reached your weekly Mutual request limit. Please try again later.";
export const MUTUAL_HOURLY_APPROACHING_MESSAGE =
  "You're approaching your hourly Mutual request limit.";
export const MUTUAL_WEEKLY_APPROACHING_MESSAGE =
  "You're approaching your weekly Mutual request limit.";

export type MutualRateLimitWindow = 'hourly' | 'weekly';

export type MutualRateLimitWindowInfo = {
  limit?: number;
  remaining?: number;
  /** Seconds until the window resets. */
  resetSeconds?: number;
};

/** Header-derived rate-limit snapshot attached by the API client. */
export type MutualRateLimitHeaders = {
  limit?: number;
  remaining?: number;
  resetSeconds?: number;
  hourly?: MutualRateLimitWindowInfo;
  weekly?: MutualRateLimitWindowInfo;
};

/** Remaining-count summary carried on friendship API results. */
export type MutualRateLimitSummary = {
  hourlyLimit: number;
  weeklyLimit: number;
  hourlyRemaining?: number;
  weeklyRemaining?: number;
};

export type MutualSendUsage = {
  hourlyUsed: number;
  weeklyUsed: number;
};

export type FriendshipRateLimitInfo = {
  window: MutualRateLimitWindow;
  retryAfterSeconds?: number;
  hourlyRemaining?: number;
  weeklyRemaining?: number;
  hourlyLimit: number;
  weeklyLimit: number;
};

/** Structural view of an API error (keeps this module import-free). */
type FriendshipErrorLike = {
  status?: unknown;
  code?: unknown;
  message?: unknown;
  retryAfterSeconds?: unknown;
  rateLimit?: MutualRateLimitHeaders | null;
};

function asRecord(value: unknown): FriendshipErrorLike | null {
  if (typeof value !== 'object' || value === null) return null;
  return value as FriendshipErrorLike;
}

function positiveSeconds(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : undefined;
}

export function formatRetryAfter(seconds: number): string {
  if (seconds < 60) return `in ${Math.max(1, Math.round(seconds))} seconds`;
  if (seconds < 3600) {
    const minutes = Math.ceil(seconds / 60);
    return `in ${minutes} minute${minutes === 1 ? '' : 's'}`;
  }
  if (seconds < 86400) {
    const hours = Math.ceil(seconds / 3600);
    return `in ${hours} hour${hours === 1 ? '' : 's'}`;
  }
  const days = Math.ceil(seconds / 86400);
  return `in ${days} day${days === 1 ? '' : 's'}`;
}

/**
 * Convert a raw header snapshot into the summary carried by friendship
 * API results. Only headers that describe the Mutual-request limiter
 * (limit 30/70, or dedicated hourly/weekly sets) are surfaced; unrelated
 * limiter headers (e.g. a global API limiter) are ignored.
 */
export function summarizeMutualRateLimit(
  headers: MutualRateLimitHeaders | null | undefined
): MutualRateLimitSummary | undefined {
  if (!headers) return undefined;

  let hourlyRemaining = headers.hourly?.remaining;
  let weeklyRemaining = headers.weekly?.remaining;
  const hourlyLimit = headers.hourly?.limit ?? MUTUAL_HOURLY_LIMIT;
  const weeklyLimit = headers.weekly?.limit ?? MUTUAL_WEEKLY_LIMIT;

  if (headers.hourly === undefined && headers.weekly === undefined) {
    if (headers.limit === MUTUAL_HOURLY_LIMIT) {
      hourlyRemaining = headers.remaining;
    } else if (headers.limit === MUTUAL_WEEKLY_LIMIT) {
      weeklyRemaining = headers.remaining;
    } else if (
      headers.limit === undefined &&
      headers.remaining !== undefined &&
      headers.resetSeconds !== undefined &&
      headers.resetSeconds > 86400
    ) {
      // No limit value, but a reset more than a day out can only be the
      // weekly window.
      weeklyRemaining = headers.remaining;
    }
  }

  if (hourlyRemaining === undefined && weeklyRemaining === undefined) {
    return undefined;
  }
  return {
    hourlyLimit,
    weeklyLimit,
    hourlyRemaining,
    weeklyRemaining,
  };
}

/** Seeded usage counts derived from a server remaining-count summary. */
export function usageFromRateLimitSummary(
  summary: MutualRateLimitSummary | undefined
): Partial<MutualSendUsage> {
  const usage: Partial<MutualSendUsage> = {};
  if (summary?.hourlyRemaining !== undefined) {
    usage.hourlyUsed = Math.max(
      0,
      summary.hourlyLimit - summary.hourlyRemaining
    );
  }
  if (summary?.weeklyRemaining !== undefined) {
    usage.weeklyUsed = Math.max(
      0,
      summary.weeklyLimit - summary.weeklyRemaining
    );
  }
  return usage;
}

export function getApproachingMutualLimitWarnings(
  usage: MutualSendUsage
): { hourly: boolean; weekly: boolean } {
  return {
    hourly: usage.hourlyUsed >= MUTUAL_HOURLY_WARNING_THRESHOLD,
    weekly: usage.weeklyUsed >= MUTUAL_WEEKLY_WARNING_THRESHOLD,
  };
}

function windowFromText(...texts: string[]): MutualRateLimitWindow | null {
  const joined = texts.join(' ').toLowerCase();
  if (joined.includes('week') || joined.includes('7 day')) return 'weekly';
  if (joined.includes('hour')) return 'hourly';
  return null;
}

function windowFromHeaders(
  headers: MutualRateLimitHeaders | undefined | null
): MutualRateLimitWindow | null {
  if (!headers) return null;
  if (headers.weekly?.remaining === 0) return 'weekly';
  if (headers.hourly?.remaining === 0) return 'hourly';
  if (headers.limit === MUTUAL_WEEKLY_LIMIT) return 'weekly';
  if (headers.limit === MUTUAL_HOURLY_LIMIT) return 'hourly';
  if (
    headers.limit === undefined &&
    headers.remaining === 0 &&
    headers.resetSeconds !== undefined &&
    headers.resetSeconds > 86400
  ) {
    return 'weekly';
  }
  return null;
}

/**
 * Resolve rate-limit info for a failed friendship request, or null when
 * the error is not a 429. `usage` (locally tracked sends for the current
 * user) is only a fallback for picking the window when the server
 * response carries no usable signal.
 */
export function resolveFriendshipRateLimitInfo(
  err: unknown,
  usage?: MutualSendUsage
): FriendshipRateLimitInfo | null {
  const error = asRecord(err);
  if (!error || error.status !== 429) return null;

  const code = typeof error.code === 'string' ? error.code : '';
  const message = typeof error.message === 'string' ? error.message : '';
  const headers =
    error.rateLimit && typeof error.rateLimit === 'object'
      ? error.rateLimit
      : undefined;

  const summary = summarizeMutualRateLimit(headers);

  let windowKind =
    windowFromHeaders(headers) ?? windowFromText(code, message);
  if (!windowKind && usage) {
    if (usage.weeklyUsed >= MUTUAL_WEEKLY_LIMIT) {
      windowKind = 'weekly';
    } else if (usage.hourlyUsed >= MUTUAL_HOURLY_LIMIT) {
      windowKind = 'hourly';
    } else if (usage.weeklyUsed > usage.hourlyUsed) {
      windowKind = 'weekly';
    } else {
      windowKind = 'hourly';
    }
  }
  if (!windowKind) windowKind = 'hourly';

  return {
    window: windowKind,
    retryAfterSeconds: positiveSeconds(error.retryAfterSeconds),
    hourlyRemaining: summary?.hourlyRemaining,
    weeklyRemaining: summary?.weeklyRemaining,
    hourlyLimit: summary?.hourlyLimit ?? MUTUAL_HOURLY_LIMIT,
    weeklyLimit: summary?.weeklyLimit ?? MUTUAL_WEEKLY_LIMIT,
  };
}

/**
 * Friendly limit-reached message for a 429 friendship error (with a
 * retry hint appended when the server provided Retry-After), or null
 * when the error is not a rate-limit failure.
 */
export function getFriendshipRateLimitMessage(
  err: unknown,
  usage?: MutualSendUsage
): string | null {
  const info = resolveFriendshipRateLimitInfo(err, usage);
  if (!info) return null;
  const base =
    info.window === 'weekly'
      ? MUTUAL_WEEKLY_LIMIT_MESSAGE
      : MUTUAL_HOURLY_LIMIT_MESSAGE;
  return info.retryAfterSeconds
    ? `${base} You can try again ${formatRetryAfter(info.retryAfterSeconds)}.`
    : base;
}
