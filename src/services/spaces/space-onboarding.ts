import { updateMySettings } from '@/services/api/users.api';
import { getStoredValue, setStoredValue } from '@/services/auth/session-storage';

export const MAX_OWNED_SPACES = 5;
export const MAX_JOINED_OTHER_SPACES = 5;

const ONBOARDING_KEY_PREFIX = 'beeSky.spaceOnboarding.v1.';
const completedUsersMemory = new Set<string>();

function getOnboardingKey(userId: string): string {
  return `${ONBOARDING_KEY_PREFIX}${userId}`;
}

export function isSpaceOnboardingCompletedInMemory(userId: string): boolean {
  return Boolean(userId) && completedUsersMemory.has(userId);
}

export async function isSpaceOnboardingCompletedLocally(
  userId: string
): Promise<boolean> {
  if (!userId) return true;
  if (completedUsersMemory.has(userId)) {
    return true;
  }
  const stored = await getStoredValue(getOnboardingKey(userId));
  if (stored === '1') {
    completedUsersMemory.add(userId);
    return true;
  }
  return false;
}

export async function markSpaceOnboardingCompletedLocally(
  userId: string
): Promise<void> {
  if (!userId) return;
  completedUsersMemory.add(userId);
  try {
    await setStoredValue(getOnboardingKey(userId), '1');
  } catch {
    // In-memory cache still prevents re-showing during the active session.
  }
}

export async function persistSpaceOnboardingCompletion(
  userId: string
): Promise<void> {
  await markSpaceOnboardingCompletedLocally(userId);
  try {
    await updateMySettings({ spaceOnboardingCompleted: true });
  } catch {
    // Best-effort backend sync; local cache already marks onboarding complete.
  }
}

export type SpaceIconCategory =
  | 'tech'
  | 'design'
  | 'music'
  | 'sports'
  | 'news'
  | 'gaming'
  | 'finance'
  | 'camera'
  | 'books'
  | 'travel'
  | 'science'
  | 'default';

export function resolveSpaceIconCategory(name: string): SpaceIconCategory {
  const lower = name.toLowerCase();
  if (/(tech|code|dev|ai|software|web|app|data|crypto)/.test(lower)) return 'tech';
  if (/(design|art|ui|ux|draw|creative|style)/.test(lower)) return 'design';
  if (/(music|song|audio|beat|podcast|radio)/.test(lower)) return 'music';
  if (/(sport|football|cricket|soccer|nba|fitness|gym)/.test(lower)) return 'sports';
  if (/(news|world|politics|media|daily|press)/.test(lower)) return 'news';
  if (/(game|gaming|esport|play)/.test(lower)) return 'gaming';
  if (/(finance|stock|market|money|startup|biz|business)/.test(lower)) return 'finance';
  if (/(photo|camera|film|video|cinema|movie)/.test(lower)) return 'camera';
  if (/(book|read|write|lit|story|poem)/.test(lower)) return 'books';
  if (/(travel|trip|food|cook|nature|life)/.test(lower)) return 'travel';
  if (/(science|space|astro|math|bio|physics)/.test(lower)) return 'science';
  return 'default';
}
