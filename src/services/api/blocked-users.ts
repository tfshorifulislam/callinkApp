import type { PublicUser } from '../../types/chat';

export type BlockedUsersApi = {
  getBlockedUsers: () => Promise<PublicUser[]>;
  unblockUser: (userId: string) => Promise<void>;
};

export type FetchBlockedUsersResult =
  | { ok: true; users: PublicUser[] }
  | { ok: false; error: string };

export type UnblockAndRefreshResult =
  | { ok: true; users: PublicUser[]; refreshError?: string }
  | { ok: false; error: string };

/**
 * Fetches the authenticated user's blocked-users list.
 */
export async function fetchBlockedUsersList(
  api: Pick<BlockedUsersApi, 'getBlockedUsers'>
): Promise<FetchBlockedUsersResult> {
  try {
    const data = await api.getBlockedUsers();
    return {
      ok: true,
      users: Array.isArray(data) ? data : [],
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : "Couldn't load blocked users",
    };
  }
}

/**
 * Unblocks a user via the existing unblock endpoint and refreshes the list.
 */
export async function unblockUserAndRefresh(
  userId: string,
  currentUsers: PublicUser[],
  api: BlockedUsersApi
): Promise<UnblockAndRefreshResult> {
  try {
    await api.unblockUser(userId);
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : "Couldn't unblock user",
    };
  }

  try {
    const refreshed = await api.getBlockedUsers();
    return {
      ok: true,
      users: Array.isArray(refreshed) ? refreshed : [],
    };
  } catch {
    return {
      ok: true,
      users: currentUsers.filter((user) => user.id !== userId),
      refreshError: 'User unblocked, but the list could not be refreshed.',
    };
  }
}
