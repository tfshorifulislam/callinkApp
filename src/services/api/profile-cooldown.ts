import type { UpdateProfileInput } from '@/services/api/users.api';
import type { UserProfile } from '@/types/chat';

export const USERNAME_PREFIX = 'beesky.';
export const USERNAME_SUFFIX_REGEX = /^[a-z0-9_]{3,30}$/;

export function extractUsernameSuffix(username: string): string {
  const cleaned = username.trim().replace(/^@+/, '').toLowerCase();
  return cleaned.startsWith(USERNAME_PREFIX)
    ? cleaned.slice(USERNAME_PREFIX.length)
    : cleaned;
}

export function buildFullUsername(suffixOrFull: string): string {
  const suffix = extractUsernameSuffix(suffixOrFull);
  return suffix ? `${USERNAME_PREFIX}${suffix}` : '';
}

export type ProfileUpdateErrorInfo = {
  status?: number;
  code?: string;
  nextEligibleAt?: string;
  message?: string;
};

/**
 * Returns true when the server-provided cooldown timestamp is in the future.
 */
export function isProfileFieldLocked(
  nextEligibleAt: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!nextEligibleAt) return false;
  const timestamp = Date.parse(nextEligibleAt);
  return Number.isFinite(timestamp) && timestamp > nowMs;
}

/**
 * Formats an ISO cooldown timestamp using QMeet's standard short date format.
 */
export function formatCooldownDate(
  iso: string | null | undefined,
): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Builds a minimal PATCH /users/me payload that omits locked or unchanged
 * name/username fields so bio updates succeed during active cooldowns.
 */
export function buildProfileUpdatePayload(params: {
  profile: Pick<UserProfile, 'name' | 'username' | 'bio'> | null;
  name: string;
  username: string;
  bio: string;
  isNameLocked: boolean;
  isUsernameLocked: boolean;
}): UpdateProfileInput {
  const { profile, name, username, bio, isNameLocked, isUsernameLocked } =
    params;
  const trimmedName = name.trim();
  const usernameSuffix = extractUsernameSuffix(username);
  const fullUsername = buildFullUsername(usernameSuffix);
  const currentFullUsername = profile?.username
    ? buildFullUsername(profile.username)
    : '';
  const trimmedBio = bio.trim();
  const payload: UpdateProfileInput = {};

  if (!isNameLocked && trimmedName && trimmedName !== (profile?.name ?? '')) {
    payload.name = trimmedName;
  }
  if (
    !isUsernameLocked &&
    usernameSuffix &&
    fullUsername !== currentFullUsername
  ) {
    payload.username = fullUsername;
  }
  if (!profile || trimmedBio !== (profile.bio ?? '')) {
    payload.bio = trimmedBio;
  }

  return payload;
}

/**
 * Extracts status, error code, message, and details.nextEligibleAt from RTK
 * Query FetchBaseQueryError or ApiError objects.
 */
export function parseProfileUpdateError(err: unknown): ProfileUpdateErrorInfo {
  if (!err || typeof err !== 'object') {
    return {};
  }

  const record = err as {
    status?: unknown;
    code?: unknown;
    message?: unknown;
    data?: unknown;
  };
  const status = typeof record.status === 'number' ? record.status : undefined;
  const data =
    record.data && typeof record.data === 'object'
      ? (record.data as {
          code?: unknown;
          message?: unknown;
          details?: { nextEligibleAt?: unknown };
          error?:
            | string
            | {
                code?: unknown;
                message?: unknown;
                details?: { nextEligibleAt?: unknown };
              };
        })
      : undefined;

  const nestedError =
    data?.error && typeof data.error === 'object' ? data.error : undefined;

  const code =
    typeof nestedError?.code === 'string'
      ? nestedError.code
      : typeof data?.code === 'string'
        ? data.code
        : typeof record.code === 'string'
          ? record.code
          : undefined;

  const rawNextEligibleAt =
    nestedError?.details?.nextEligibleAt ?? data?.details?.nextEligibleAt;
  const nextEligibleAt =
    typeof rawNextEligibleAt === 'string' ? rawNextEligibleAt : undefined;

  const message =
    typeof nestedError?.message === 'string'
      ? nestedError.message
      : typeof data?.message === 'string'
        ? data.message
        : typeof data?.error === 'string'
          ? data.error
          : typeof record.message === 'string'
            ? record.message
            : undefined;

  return { status, code, nextEligibleAt, message };
}
