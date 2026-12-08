import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { ApiError } from '@/services/api/client';
import type { Chat, Message } from '@/types/chat';

const CACHE_DIR_NAME = 'callink_offline_cache';
const MAX_CACHED_CONVERSATIONS = 50;
const MAX_CACHED_MESSAGES = 100;

function sanitizeKey(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._-]/g, '_');
}

function getCacheDir(): Directory {
  const dir = new Directory(Paths.document, CACHE_DIR_NAME);
  if (!dir.exists) {
    dir.create({ idempotent: true });
  }
  return dir;
}

async function readJson<T>(fileName: string): Promise<T | null> {
  if (Platform.OS === 'web') {
    try {
      const raw = globalThis.localStorage?.getItem(`callink.cache.${fileName}`);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }
  try {
    const file = new File(getCacheDir(), fileName);
    if (!file.exists) return null;
    const text = await file.text();
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

async function writeJson(fileName: string, data: unknown): Promise<void> {
  const serialized = JSON.stringify(data);
  if (Platform.OS === 'web') {
    try {
      globalThis.localStorage?.setItem(`callink.cache.${fileName}`, serialized);
    } catch {
      // Ignore storage quota errors on web
    }
    return;
  }
  try {
    const file = new File(getCacheDir(), fileName);
    file.write(serialized);
  } catch {
    // Non-fatal cache write error
  }
}

export function isNetworkError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return (
      err.status === 0 ||
      err.code === 'NETWORK_ERROR' ||
      err.code === 'TIMEOUT'
    );
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('network') ||
      msg.includes('timed out') ||
      msg.includes('failed to fetch') ||
      msg.includes('offline')
    );
  }
  return false;
}

export function mergeMessages(
  existing: Message[],
  incoming: Message[]
): Message[] {
  const byId = new Map<string, Message>();

  for (const msg of existing) {
    byId.set(msg.id, msg);
  }

  for (const next of incoming) {
    const prev = byId.get(next.id);
    if (!prev) {
      byId.set(next.id, next);
      continue;
    }

    // Preserve previously decrypted content if a re-fetched encrypted message lacks plaintext
    const preserveDecryptedContent =
      Boolean(prev.content) &&
      !prev.deletedAt &&
      Boolean(next.isEncrypted) &&
      (!next.content || Boolean(next.decryptionError));

    byId.set(next.id, {
      ...prev,
      ...next,
      content: preserveDecryptedContent ? prev.content : next.content,
      decryptionError: preserveDecryptedContent ? null : next.decryptionError,
    });
  }

  return Array.from(byId.values()).sort(
    (a, b) =>
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
}

export async function saveCachedConversations(
  userId: string,
  chats: Chat[]
): Promise<void> {
  if (!userId) return;
  await writeJson(
    `conversations_${sanitizeKey(userId)}.json`,
    chats.slice(0, MAX_CACHED_CONVERSATIONS)
  );
}

export async function loadCachedConversations(userId: string): Promise<Chat[]> {
  if (!userId) return [];
  const data = await readJson<Chat[]>(
    `conversations_${sanitizeKey(userId)}.json`
  );
  return Array.isArray(data) ? data : [];
}

export async function saveCachedConversationDetail(
  userId: string,
  chat: Chat
): Promise<void> {
  if (!userId || !chat?.id) return;
  await writeJson(
    `chat_${sanitizeKey(userId)}_${sanitizeKey(chat.id)}.json`,
    chat
  );
}

export async function loadCachedConversationDetail(
  userId: string,
  conversationId: string
): Promise<Chat | null> {
  if (!userId || !conversationId) return null;
  return readJson<Chat>(
    `chat_${sanitizeKey(userId)}_${sanitizeKey(conversationId)}.json`
  );
}

export async function saveCachedMessages(
  userId: string,
  conversationId: string,
  messages: Message[]
): Promise<void> {
  if (!userId || !conversationId) return;
  const trimmed = messages.slice(-MAX_CACHED_MESSAGES);
  await writeJson(
    `messages_${sanitizeKey(userId)}_${sanitizeKey(conversationId)}.json`,
    trimmed
  );
}

export async function loadCachedMessages(
  userId: string,
  conversationId: string
): Promise<Message[]> {
  if (!userId || !conversationId) return [];
  const data = await readJson<Message[]>(
    `messages_${sanitizeKey(userId)}_${sanitizeKey(conversationId)}.json`
  );
  return Array.isArray(data) ? data : [];
}
