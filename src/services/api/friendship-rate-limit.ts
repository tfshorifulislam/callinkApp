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
  const normalizedMessage = message.trim().replace(/[.!?]+$/, '');
  const code = typeof error.code === 'string' ? error.code : '';

  if (normalizedMessage === MUTUAL_WEEKLY_LIMIT_MESSAGE) return true;
  if (
    code &&
    /(?:mutual.*weekly|weekly.*mutual|mutual.*limit)/i.test(code)
  ) {
    return true;
  }

  const headers =
    error.rateLimit && typeof error.rateLimit === 'object'
      ? error.rateLimit
      : undefined;
  if (headers?.weekly && headers.weekly.limit === MUTUAL_WEEKLY_LIMIT) {
    return true;
  }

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
  const rawBackendMessage =
    error && typeof error.message === 'string' && error.message.trim().length > 0
      ? error.message.trim()
      : MUTUAL_WEEKLY_LIMIT_MESSAGE;
  const punctuatedMessage = /[.!?]$/.test(rawBackendMessage)
    ? rawBackendMessage
    : `${rawBackendMessage}.`;

  return info.retryAfterSeconds
    ? `${punctuatedMessage} You can try again ${formatRetryAfter(info.retryAfterSeconds)}.`
    : rawBackendMessage;
}

const sharedUsageByUser = new Map<string, { weeklyUsed: number; weeklyWarned: boolean }>();

function getSharedUsage(userId: string) {
  let entry = sharedUsageByUser.get(userId);
  if (!entry) {
    entry = { weeklyUsed: 0, weeklyWarned: false };
    sharedUsageByUser.set(userId, entry);
  }
  return entry;
}

export function seedMutualUsageFromResponse(
  userId: string,
  summary: MutualRateLimitSummary | undefined
): void {
  if (!userId || !summary) return;
  const seeded = usageFromRateLimitSummary(summary);
  if (seeded.weeklyUsed === undefined) return;
  const entry = getSharedUsage(userId);
  entry.weeklyUsed = seeded.weeklyUsed;
  if (seeded.weeklyUsed < MUTUAL_WEEKLY_WARNING_THRESHOLD) {
    entry.weeklyWarned = false;
  }
}

/**
 * Records one successful outgoing Mutual request for `userId` and returns
 * true when the 25-request non-blocking warning should be shown.
 */
export function recordMutualSendSuccessForUser(
  userId: string,
  summary: MutualRateLimitSummary | undefined
): boolean {
  if (!userId) return false;
  const entry = getSharedUsage(userId);
  const seeded = usageFromRateLimitSummary(summary);
  const weeklyUsed = seeded.weeklyUsed ?? entry.weeklyUsed + 1;
  const approaching = getApproachingMutualLimitWarnings({ weeklyUsed });
  const shouldWarn = approaching.weekly && !entry.weeklyWarned;
  entry.weeklyUsed = weeklyUsed;
  if (approaching.weekly) {
    entry.weeklyWarned = true;
  } else if (seeded.weeklyUsed !== undefined) {
    entry.weeklyWarned = false;
  }
  return shouldWarn;
}

export function getMutualUsageSnapshot(userId: string): {
  weeklyUsed: number;
  weeklyWarned: boolean;
} {
  const entry = sharedUsageByUser.get(userId);
  return entry ? { ...entry } : { weeklyUsed: 0, weeklyWarned: false };
}

export function resetMutualUsageTracking(userId?: string): void {
  if (userId) {
    sharedUsageByUser.delete(userId);
  } else {
    sharedUsageByUser.clear();
  }
}
