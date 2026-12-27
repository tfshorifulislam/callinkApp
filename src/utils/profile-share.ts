export interface ProfileShareLinkParams {
  userId?: string;
  username?: string;
  name?: string;
  avatarUrl?: string | null;
}

export function buildProfileShareUrl({
  userId,
  username,
  name,
  avatarUrl,
}: ProfileShareLinkParams): string | null {
  const cleanUsername = username?.trim().replace(/^@/, "") ?? "";
  if (!cleanUsername) return null;

  const query = new URLSearchParams();
  query.set("homeTab", "profile");

  if (userId?.trim()) {
    query.set("viewUserId", userId.trim());
  }

  query.set("viewUsername", cleanUsername);

  const cleanName = name?.trim();
  if (cleanName) {
    query.set("viewName", cleanName);
  }

  const cleanAvatar = avatarUrl?.trim();
  if (cleanAvatar) {
    query.set("viewAvatarUrl", cleanAvatar);
  }

  query.set("viewUserAt", String(Date.now()));

  return `callink:///?${query.toString()}`;
}