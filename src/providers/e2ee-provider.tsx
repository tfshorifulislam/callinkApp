import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import { AppState } from 'react-native';

import { useAuth } from '@/providers/auth-provider';
import { registerApiDeviceIdGetter } from '@/services/api/client';
import { clearStaleDecryptedTempFiles } from '@/services/chat/attachment-files';
import type {
  DevicePreKeyBundleDto,
  DeviceSummaryDto,
} from '@/services/api/e2ee.api';
import type { EncryptedEnvelope, Message } from '@/types/chat';
import {
  clearMobileE2eeManager,
  getMobileE2eeManager,
} from '@/services/e2ee/e2ee-manager';
import type { E2eeMediaDescriptor } from '@/services/e2ee/media-crypto';
import {
  connectMobileSocket,
  getSocket,
  SOCKET_EVENTS,
  type E2eeDeviceRevokedPayload,
} from '@/services/socket';

type E2eeContextValue = {
  isReady: boolean;
  deviceId: number | null;
  devices: DeviceSummaryDto[];
  error: string | null;
  refreshDevices: () => Promise<DeviceSummaryDto[]>;
  revokeDevice: (deviceId: number) => Promise<void>;
  fetchRecipientBundles: (
    userId: string,
    deviceId?: number,
    consume?: boolean
  ) => Promise<DevicePreKeyBundleDto[]>;
  replenishPreKeysIfLow: () => Promise<number>;
  encryptPrivateTextMessage: (
    recipientUserId: string,
    text: string,
    replyToId?: string | null
  ) => Promise<{
    senderDeviceId: number;
    envelopes: EncryptedEnvelope[];
  }>;
  encryptGroupTextMessage: (
    conversationId: string,
    memberUserIds: string[],
    text: string,
    replyToId?: string | null
  ) => Promise<{
    senderDeviceId: number;
    envelopes: EncryptedEnvelope[];
    distributionEnvelopes: EncryptedEnvelope[] | null;
  }>;
  encryptPrivateMediaMessage: (
    recipientUserId: string,
    media: E2eeMediaDescriptor,
    caption?: string
  ) => Promise<{
    senderDeviceId: number;
    envelopes: EncryptedEnvelope[];
  }>;
  encryptGroupMediaMessage: (
    conversationId: string,
    memberUserIds: string[],
    media: E2eeMediaDescriptor,
    caption?: string
  ) => Promise<{
    senderDeviceId: number;
    envelopes: EncryptedEnvelope[];
    distributionEnvelopes: EncryptedEnvelope[] | null;
  }>;
  rotateGroupSenderKey: (conversationId: string) => Promise<void>;
  decryptMessage: (message: Message) => Promise<Message>;
  decryptMessages: (
    messages: Message[],
    onDecrypted?: (message: Message) => void
  ) => Promise<Message[]>;
  cacheSentMessagePlaintext: (
    messageId: string,
    text: string,
    replyToId?: string | null
  ) => Promise<void>;
  cacheSentMediaPlaintext: (
    messageId: string,
    media: E2eeMediaDescriptor,
    caption?: string
  ) => Promise<void>;
  computeSafetyNumber: (remoteUserId: string) => Promise<string | null>;
  computeAllDeviceSafetyNumbers: (remoteUserId: string) => Promise<
    Array<{
      deviceId: number;
      safetyNumber: string;
      identityKey: string;
      hasUnverifiedChange: boolean;
    }>
  >;
  verifyPeerDeviceIdentity: (
    remoteUserId: string,
    deviceId: number,
    identityKeyBase64?: string
  ) => Promise<void>;
  getPeerIdentityChangeAlerts: (
    remoteUserId: string
  ) => Promise<Array<{ deviceId: number; detectedAt: string }>>;
};

const E2eeContext = createContext<E2eeContextValue | null>(null);

// Bounded decryption: a single hung SecureStore/keystore operation must
// never block a conversation page indefinitely. The timeout only stops
// *awaiting* the operation — the underlying decrypt continues inside
// the manager's per-sender queue (ratchet state stays consistent), and
// the failure surfaces as a retryable decryptionError placeholder.
// Failures are never written to the plaintext cache.
const DECRYPT_ITEM_TIMEOUT_MS = 4000;
const DECRYPT_PAGE_DEADLINE_MS = 8000;
const DECRYPT_TIMEOUT_MESSAGE =
  'Decryption timed out. It will retry automatically.';

function withDecryptTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(DECRYPT_TIMEOUT_MESSAGE));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export function E2eeProvider({ children }: PropsWithChildren) {
  const { isAuthenticated, session } = useAuth();
  const userId = session?.user?.id ?? null;

  const [isReady, setIsReady] = useState(false);
  const [deviceId, setDeviceId] = useState<number | null>(null);
  const [devices, setDevices] = useState<DeviceSummaryDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  const initializeAndReplenish = useCallback(async () => {
    if (!isAuthenticated || !userId) return;
    try {
      const manager = getMobileE2eeManager(userId);
      const id = await manager.ensureInitialized();
      await manager.replenishPreKeysIfLow();
      const currentId = manager.getCurrentDeviceId() ?? id;
      registerApiDeviceIdGetter(() => getMobileE2eeManager(userId).getCurrentDeviceId());
      const list = await manager.listDevices();
      setDeviceId(currentId);
      setDevices(list);
      setIsReady(true);
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to initialize E2EE keys.'
      );
    }
  }, [isAuthenticated, userId]);

  useEffect(() => {
    // Purge any plaintext temp attachment files left behind by a previous
    // session/crash; encrypted-at-rest `enc_att_*` mirrors remain intact.
    clearStaleDecryptedTempFiles();
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !userId) {
      registerApiDeviceIdGetter(() => null);
      const timer = setTimeout(() => {
        setIsReady(false);
        setDeviceId(null);
        setDevices([]);
        setError(null);
      }, 0);
      return () => {
        clearTimeout(timer);
      };
    }

    let cancelled = false;
    const initTimer = setTimeout(() => {
      if (!cancelled) {
        void initializeAndReplenish();
      }
    }, 0);

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && !cancelled) {
        void initializeAndReplenish();
      }
    });

    let detachSocket: (() => void) | undefined;
    void (async () => {
      const socket = getSocket() ?? (await connectMobileSocket());
      if (!socket || cancelled) return;

      const onDeviceRevoked = async (payload: E2eeDeviceRevokedPayload) => {
        if (!payload?.userId || !payload?.deviceId) return;
        const manager = getMobileE2eeManager(userId);
        const wasCurrentDevice =
          payload.userId === userId &&
          payload.deviceId === manager.getCurrentDeviceId();
        await manager.handleDeviceRevoked(payload.userId, payload.deviceId);
        if (wasCurrentDevice && !cancelled) {
          await initializeAndReplenish();
        } else if (payload.userId === userId && !cancelled) {
          const updated = await manager.listDevices().catch(() => null);
          if (updated && !cancelled) {
            setDevices(updated);
          }
        }
      };

      const onGroupMembershipChanged = (payload: { conversationId?: string }) => {
        if (!payload?.conversationId) return;
        const manager = getMobileE2eeManager(userId);
        void manager.rotateGroupSenderKey(payload.conversationId);
      };

      socket.on(SOCKET_EVENTS.E2EE_DEVICE_REVOKED, onDeviceRevoked);
      socket.on(SOCKET_EVENTS.GROUP_MEMBER_REMOVED, onGroupMembershipChanged);
      socket.on(SOCKET_EVENTS.GROUP_UPDATED, onGroupMembershipChanged);
      detachSocket = () => {
        socket.off(SOCKET_EVENTS.E2EE_DEVICE_REVOKED, onDeviceRevoked);
        socket.off(SOCKET_EVENTS.GROUP_MEMBER_REMOVED, onGroupMembershipChanged);
        socket.off(SOCKET_EVENTS.GROUP_UPDATED, onGroupMembershipChanged);
      };
    })();

    return () => {
      cancelled = true;
      clearTimeout(initTimer);
      appStateSub.remove();
      detachSocket?.();
      clearMobileE2eeManager(userId);
    };
  }, [initializeAndReplenish, isAuthenticated, userId]);

  const refreshDevices = useCallback(async () => {
    if (!userId) return [];
    const manager = getMobileE2eeManager(userId);
    const list = await manager.listDevices();
    setDevices(list);
    return list;
  }, [userId]);

  const revokeDevice = useCallback(
    async (targetDeviceId: number) => {
      if (!userId) return;
      const manager = getMobileE2eeManager(userId);
      const isSelf = targetDeviceId === manager.getCurrentDeviceId();
      await manager.revokeDevice(targetDeviceId);
      if (isSelf) {
        await initializeAndReplenish();
      } else {
        const list = await manager.listDevices();
        setDevices(list);
      }
    },
    [initializeAndReplenish, userId]
  );

  const fetchRecipientBundles = useCallback(
    async (targetUserId: string, targetDeviceId?: number, consume = true) => {
      if (!userId) {
        throw new Error('Authentication required for E2EE key bundles.');
      }
      const manager = getMobileE2eeManager(userId);
      return manager.fetchRecipientPreKeyBundles(
        targetUserId,
        targetDeviceId,
        consume
      );
    },
    [userId]
  );

  const replenishPreKeysIfLow = useCallback(async () => {
    if (!userId) return 0;
    const manager = getMobileE2eeManager(userId);
    return manager.replenishPreKeysIfLow();
  }, [userId]);

  const encryptPrivateTextMessage = useCallback(
    async (recipientUserId: string, text: string, replyToId?: string | null) => {
      if (!userId) {
        throw new Error('Authentication required for E2EE encryption.');
      }
      const manager = getMobileE2eeManager(userId);
      return manager.encryptPairwiseText([recipientUserId], text, replyToId);
    },
    [userId]
  );

  const encryptGroupTextMessage = useCallback(
    async (
      conversationId: string,
      memberUserIds: string[],
      text: string,
      replyToId?: string | null
    ) => {
      if (!userId) {
        throw new Error('Authentication required for E2EE encryption.');
      }
      const manager = getMobileE2eeManager(userId);
      return manager.encryptGroupText(
        conversationId,
        memberUserIds,
        text,
        replyToId
      );
    },
    [userId]
  );

  const encryptPrivateMediaMessage = useCallback(
    async (
      recipientUserId: string,
      media: E2eeMediaDescriptor,
      caption?: string
    ) => {
      if (!userId) {
        throw new Error('Authentication required for E2EE encryption.');
      }
      const manager = getMobileE2eeManager(userId);
      return manager.encryptPairwiseMedia([recipientUserId], media, caption);
    },
    [userId]
  );

  const encryptGroupMediaMessage = useCallback(
    async (
      conversationId: string,
      memberUserIds: string[],
      media: E2eeMediaDescriptor,
      caption?: string
    ) => {
      if (!userId) {
        throw new Error('Authentication required for E2EE encryption.');
      }
      const manager = getMobileE2eeManager(userId);
      return manager.encryptGroupMedia(
        conversationId,
        memberUserIds,
        media,
        caption
      );
    },
    [userId]
  );

  const rotateGroupSenderKey = useCallback(
    async (conversationId: string) => {
      if (!userId) return;
      const manager = getMobileE2eeManager(userId);
      await manager.rotateGroupSenderKey(conversationId);
    },
    [userId]
  );

  const decryptMessage = useCallback(
    async (message: Message): Promise<Message> => {
      if (!message.isEncrypted || message.deletedAt) {
        return message;
      }
      if (!userId) {
        return {
          ...message,
          content: '',
          decryptionError: 'Sign in required to decrypt message.',
        };
      }
      const envelopes = message.encryptedEnvelopes;
      if (!envelopes || envelopes.length === 0) {
        return {
          ...message,
          content: '',
          decryptionError: 'Encrypted payload unavailable for this device.',
        };
      }
      try {
        const manager = getMobileE2eeManager(userId);
        const payload = await withDecryptTimeout(
          manager.decryptEnvelopes(
            message.senderId,
            message.senderDeviceId,
            envelopes,
            message.id
          ),
          DECRYPT_ITEM_TIMEOUT_MS
        );
        if (payload.kind === 'sender_key_distribution') {
          return {
            ...message,
            content: '',
            isKeyDistribution: true,
            decryptionError: null,
          };
        }
        if (payload.kind === 'media') {
          return {
            ...message,
            content: payload.caption ?? '',
            e2eeMedia: payload.media,
            attachment: message.attachment
              ? {
                  ...message.attachment,
                  fileName: payload.media.fileName,
                  mimeType: payload.media.mimeType,
                  byteSize: payload.media.byteSize,
                }
              : null,
            decryptionError: null,
          };
        }
        return {
          ...message,
          content: payload.text,
          decryptionError: null,
        };
      } catch (err) {
        return {
          ...message,
          content: '',
          decryptionError:
            err instanceof Error
              ? err.message
              : 'Unable to decrypt message on this device.',
        };
      }
    },
    [userId]
  );

  const decryptMessages = useCallback(
    async (
      items: Message[],
      onDecrypted?: (message: Message) => void
    ): Promise<Message[]> => {
      const results: Message[] = new Array(items.length) as Message[];
      // Whole-page deadline: no matter how many items are queued behind
      // a slow sender, the page settles within DECRYPT_PAGE_DEADLINE_MS
      // and leftovers become retryable timeout placeholders.
      const deadline = Date.now() + DECRYPT_PAGE_DEADLINE_MS;

      // Decrypt sequentially per sender (ratchet order must be preserved
      // within a sender) but concurrently across senders, instead of one
      // awaited decrypt at a time for the whole page.
      const indexesBySender = new Map<string, number[]>();
      items.forEach((item, index) => {
        const key = `${item.senderId}:${item.senderDeviceId ?? 'unknown'}`;
        const bucket = indexesBySender.get(key);
        if (bucket) bucket.push(index);
        else indexesBySender.set(key, [index]);
      });

      const decryptOne = async (index: number): Promise<void> => {
        const item = items[index];
        const needsDecrypt =
          item.isEncrypted && !item.deletedAt && (item.encryptedEnvelopes?.length ?? 0) > 0;
        if (needsDecrypt && Date.now() >= deadline) {
          const placeholder: Message = {
            ...item,
            content: '',
            decryptionError: DECRYPT_TIMEOUT_MESSAGE,
          };
          results[index] = placeholder;
          onDecrypted?.(placeholder);
          return;
        }
        const result = await decryptMessage(item);
        results[index] = result;
        onDecrypted?.(result);
      };

      const decryptIndexes = async (indexes: number[]): Promise<void> => {
        for (const index of indexes) {
          await decryptOne(index);
        }
      };

      await Promise.all(
        Array.from(indexesBySender.values()).map((indexes) =>
          decryptIndexes(indexes)
        )
      );

      // Second pass for failures: a group sender-key distribution (or a
      // session-establishing message) later in the page can make an
      // earlier item decryptable. Retry failures once so they do not
      // stay permanently broken; failures are never cached as plaintext
      // by the manager, so a retry is always safe. Skipped entirely
      // once the page deadline has passed (no unbounded retry loops).
      const failedIndexes =
        Date.now() < deadline
          ? results
              .map((r, i) => (r?.decryptionError ? i : -1))
              .filter((i) => i >= 0)
          : [];
      if (failedIndexes.length > 0) {
        const retryBySender = new Map<string, number[]>();
        for (const index of failedIndexes) {
          const item = items[index];
          const key = `${item.senderId}:${item.senderDeviceId ?? 'unknown'}`;
          const bucket = retryBySender.get(key);
          if (bucket) bucket.push(index);
          else retryBySender.set(key, [index]);
        }
        await Promise.all(
          Array.from(retryBySender.values()).map((indexes) =>
            decryptIndexes(indexes)
          )
        );
      }

      return results;
    },
    [decryptMessage]
  );

  const cacheSentMessagePlaintext = useCallback(
    async (messageId: string, text: string, replyToId?: string | null) => {
      if (!userId) return;
      const manager = getMobileE2eeManager(userId);
      await manager.cachePlaintext(messageId, {
        kind: 'text',
        text,
        replyToId: replyToId ?? null,
        sentAt: new Date().toISOString(),
      });
    },
    [userId]
  );

  const cacheSentMediaPlaintext = useCallback(
    async (
      messageId: string,
      media: E2eeMediaDescriptor,
      caption?: string
    ) => {
      if (!userId) return;
      const manager = getMobileE2eeManager(userId);
      await manager.cachePlaintext(messageId, {
        kind: 'media',
        caption: caption?.trim() || undefined,
        media,
        sentAt: new Date().toISOString(),
      });
    },
    [userId]
  );

  const computeSafetyNumber = useCallback(
    async (remoteUserId: string): Promise<string | null> => {
      if (!userId) return null;
      const manager = getMobileE2eeManager(userId);
      return manager.computeSafetyNumberForUser(remoteUserId);
    },
    [userId]
  );

  const computeAllDeviceSafetyNumbers = useCallback(
    async (remoteUserId: string) => {
      if (!userId) return [];
      const manager = getMobileE2eeManager(userId);
      return manager.computeAllDeviceSafetyNumbers(remoteUserId);
    },
    [userId]
  );

  const verifyPeerDeviceIdentity = useCallback(
    async (
      remoteUserId: string,
      targetDeviceId: number,
      identityKeyBase64?: string
    ) => {
      if (!userId) return;
      const manager = getMobileE2eeManager(userId);
      await manager.verifyPeerDeviceIdentity(
        remoteUserId,
        targetDeviceId,
        identityKeyBase64
      );
    },
    [userId]
  );

  const getPeerIdentityChangeAlerts = useCallback(
    async (remoteUserId: string) => {
      if (!userId) return [];
      const manager = getMobileE2eeManager(userId);
      return manager.getPeerIdentityChangeAlerts(remoteUserId);
    },
    [userId]
  );

  const value = useMemo<E2eeContextValue>(
    () => ({
      isReady,
      deviceId,
      devices,
      error,
      refreshDevices,
      revokeDevice,
      fetchRecipientBundles,
      replenishPreKeysIfLow,
      encryptPrivateTextMessage,
      encryptGroupTextMessage,
      encryptPrivateMediaMessage,
      encryptGroupMediaMessage,
      rotateGroupSenderKey,
      decryptMessage,
      decryptMessages,
      cacheSentMessagePlaintext,
      cacheSentMediaPlaintext,
      computeSafetyNumber,
      computeAllDeviceSafetyNumbers,
      verifyPeerDeviceIdentity,
      getPeerIdentityChangeAlerts,
    }),
    [
      cacheSentMediaPlaintext,
      cacheSentMessagePlaintext,
      computeAllDeviceSafetyNumbers,
      computeSafetyNumber,
      decryptMessage,
      decryptMessages,
      deviceId,
      devices,
      encryptGroupMediaMessage,
      encryptGroupTextMessage,
      encryptPrivateMediaMessage,
      encryptPrivateTextMessage,
      error,
      fetchRecipientBundles,
      getPeerIdentityChangeAlerts,
      isReady,
      refreshDevices,
      replenishPreKeysIfLow,
      revokeDevice,
      rotateGroupSenderKey,
      verifyPeerDeviceIdentity,
    ]
  );

  return <E2eeContext.Provider value={value}>{children}</E2eeContext.Provider>;
}

export function useE2ee() {
  const context = useContext(E2eeContext);
  if (!context) {
    throw new Error('useE2ee must be used inside E2eeProvider');
  }
  return context;
}
