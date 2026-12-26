import type { Chat, ConversationParticipant } from '@/types/chat';

export type ToastIdentity = {
  title: string;
  avatarUrl: string | null;
};

export type ToastIdentityDeps = {
  loadCachedConversations: (userId: string) => Promise<Chat[]>;
  getConversation: (conversationId: string) => Promise<Chat>;
  getConversationParticipants: (
    conversationId: string
  ) => Promise<ConversationParticipant[]>;
};

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 100;

type CachedEntry<T> = {
  value: T;
  expiresAt: number;
};

export class ToastIdentityResolver {
  private readonly conversationCache = new Map<string, CachedEntry<Chat>>();
  private readonly participantsCache = new Map<
    string,
    CachedEntry<ConversationParticipant[]>
  >();

  clear(): void {
    this.conversationCache.clear();
    this.participantsCache.clear();
  }

  private getCached<T>(
    map: Map<string, CachedEntry<T>>,
    key: string
  ): T | null {
    const entry = map.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      map.delete(key);
      return null;
    }
    return entry.value;
  }

  private setCached<T>(
    map: Map<string, CachedEntry<T>>,
    key: string,
    value: T
  ): void {
    if (map.size >= MAX_CACHE_ENTRIES) {
      const oldest = map.keys().next().value;
      if (oldest) map.delete(oldest);
    }
    map.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  }

  async resolve(
    params: {
      currentUserId: string;
      conversationId: string;
      senderId: string;
    },
    deps: ToastIdentityDeps
  ): Promise<ToastIdentity> {
    const { currentUserId, conversationId, senderId } = params;
    const cacheKey = `${currentUserId}:${conversationId}`;

    let chat = this.getCached(this.conversationCache, cacheKey);
    if (!chat) {
      const cachedList = await deps
        .loadCachedConversations(currentUserId)
        .catch(() => []);
      chat = cachedList.find((c) => c.id === conversationId) ?? null;
      if (!chat) {
        chat = await deps.getConversation(conversationId).catch(() => null);
      }
      if (chat) {
        this.setCached(this.conversationCache, cacheKey, chat);
      }
    }

    const isGroup = chat?.type === 'group';
    if (!isGroup) {
      const title =
        chat?.participant?.name?.trim() ||
        chat?.name?.trim() ||
        'New message';
      const avatarUrl =
        chat?.participant?.avatarUrl?.trim() ||
        chat?.avatar?.trim() ||
        null;
      return { title, avatarUrl };
    }

    let participants = this.getCached(this.participantsCache, cacheKey);
    if (!participants) {
      participants = await deps
        .getConversationParticipants(conversationId)
        .catch(() => null);
      if (participants) {
        this.setCached(this.participantsCache, cacheKey, participants);
      }
    }

    const sender = participants?.find((p) => p.id === senderId) ?? null;
    const title =
      chat?.name?.trim() || sender?.name?.trim() || 'Group';
    const avatarUrl =
      sender?.avatarUrl?.trim() || chat?.avatar?.trim() || null;
    return { title, avatarUrl };
  }
}
