/**
 * Pure Mutual-request rate-limit helpers (no imports, no side effects).
 *
 * Server limits (per authenticated user):
 * - 30 outgoing Mutual requests per rolling 7-day period
 *
 * Cancelled requests still count within the rolling 7-day period.
 * The backend is authoritative for enforcement; this module only reads
 * backend-provided signals and never blocks valid requests client-side.
 *
 * The backend signals a Mutual weekly limit hit with HTTP 429 and the
 * dedicated message "Weekly mutual request limit reached". Unrelated
 * API rate limits (also 429) are distinguished and not treated as
 * Mutual limit errors.
 */

export const MUTUAL_WEEKLY_LIMIT = 30;
export const MUTUAL_WEEKLY_WARNING_THRESHOLD = 25;

export const MUTUAL_WEEKLY_LIMIT_MESSAGE =
  'Weekly mutual request limit reached';
export const MUTUAL_WEEKLY_APPROACHING_MESSAGE =
  "You're approaching your weekly Mutual request limit.";

export type MutualRateLimitHeaders = {
  limit?: number;
  remaining?: number;
  resetSeconds?: number;
  /** Dedicated Mutual weekly window headers, when the server sends them. */
  weekly?: {
    limit?: number;
    remaining?: number;
    resetSeconds?: number;
  };
};

/** Remaining-count summary carried on friendship API results. */
export type MutualRateLimitSummary = {
  weeklyLimit: number;
  weeklyRemaining?: number;
};

export type MutualSendUsage = {
  weeklyUsed: number;
};

export type FriendshipRateLimitInfo = {
  retryAfterSeconds?: number;
  weeklyRemaining?: number;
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
 * Is this a 429 error that the backend attributes specifically to the
 * Mutual weekly request limit (as opposed to some unrelated API limiter)?
 */
function isMutualWeeklyLimitError(err: unknown): boolean {
  const error = asRecord(err);
  if (!error || error.status !== 429) return false;

  const message = typeof error.message === 'string' ? error.message : '';
  const code = typeof error.code === 'string' ? error.code : '';

  if (message === 'Weekly mutual request limit reached') return true;
  if (code && /mutual|weekly/i.test(code)) return true;

  const headers =
    error.rateLimit && typeof error.rateLimit === 'object'
      ? error.rateLimit
      : undefined;
  if (headers && headers.limit === MUTUAL_WEEKLY_LIMIT) return true;

  return false;
}

/**
 * Convert a raw header snapshot into the summary carried by friendship
 * API results. Only headers that describe the Mutual-request limiter
 * (limit 30) are surfaced; unrelated limiter headers are ignored.
 */
export function summarizeMutualRateLimit(
  headers: MutualRateLimitHeaders | null | undefined
): MutualRateLimitSummary | undefined {
  if (!headers) return undefined;

  // Prefer dedicated Mutual weekly headers when the server sends them;
  // otherwise fall back to the top-level (standard) rate-limit fields.
  const weeklyLimit = headers.weekly?.limit ?? headers.limit;
  const weeklyRemaining = headers.weekly?.remaining ?? headers.remaining;

  if (weeklyLimit !== undefined && weeklyLimit !== MUTUAL_WEEKLY_LIMIT) {
    return undefined;
  }

  if (weeklyRemaining === undefined) return undefined;

  return {
    weeklyLimit: weeklyLimit ?? MUTUAL_WEEKLY_LIMIT,
    weeklyRemaining,
  };
}

/** Seeded usage counts derived from a server remaining-count summary. */
export function usageFromRateLimitSummary(
  summary: MutualRateLimitSummary | undefined
): Partial<MutualSendUsage> {
  const usage: Partial<MutualSendUsage> = {};
  if (summary?.weeklyRemaining !== undefined) {
    usage.weeklyUsed = Math.max(0, summary.weeklyLimit - summary.weeklyRemaining);
  }
  return usage;
}

export function getApproachingMutualLimitWarnings(
  usage: MutualSendUsage
): { weekly: boolean } {
  return {
    weekly: usage.weeklyUsed >= MUTUAL_WEEKLY_WARNING_THRESHOLD,
  };
}

/**
 * Resolve rate-limit info for a failed friendship request, or null when
 * the error is not a Mutual weekly limit 429. Unrelated API rate limits
 * return null so callers can fall back to their own messages.
 */
export function resolveFriendshipRateLimitInfo(
  err: unknown
): FriendshipRateLimitInfo | null {
  if (!isMutualWeeklyLimitError(err)) return null;

  const error = asRecord(err)!;
  const headers =
    error.rateLimit && typeof error.rateLimit === 'object'
      ? error.rateLimit
      : undefined;

  const summary = summarizeMutualRateLimit(headers);

  return {
    retryAfterSeconds: positiveSeconds(error.retryAfterSeconds),
    weeklyRemaining: summary?.weeklyRemaining,
    weeklyLimit: summary?.weeklyLimit ?? MUTUAL_WEEKLY_LIMIT,
  };
}

/**
 * Friendly limit-reached message for a Mutual weekly limit 429 (with a
 * retry hint appended when the server provided Retry-After), or null
 * when the error is not a Mutual rate-limit failure.
 */
export function getFriendshipRateLimitMessage(
  err: unknown
): string | null {
  const info = resolveFriendshipRateLimitInfo(err);
  if (!info) return null;

  const error = asRecord(err);
  const backendMessage =
    error && typeof error.message === 'string'
      ? error.message
      : MUTUAL_WEEKLY_LIMIT_MESSAGE;

  return info.retryAfterSeconds
    ? `${backendMessage} You can try again ${formatRetryAfter(info.retryAfterSeconds)}.`
    : backendMessage;
}
