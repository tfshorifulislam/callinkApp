import {
  Direction,
  type KeyPairType,
  type SessionRecordType,
  type StorageType,
} from '@privacyresearch/libsignal-protocol-typescript';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { arrayBufferToBase64, base64ToArrayBuffer } from './encoding';

type SerializedKeyPair = {
  pubKey: string;
  privKey: string;
};

export interface KeyValueAdapter {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
  clearAll(): Promise<void>;
  clearMemoryCache?: () => void;
}

export class MemoryKeyValueAdapter implements KeyValueAdapter {
  private readonly map = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | undefined> {
    return this.map.get(key) as T | undefined;
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.map.set(key, value);
  }

  async remove(key: string): Promise<void> {
    this.map.delete(key);
  }

  async clearAll(): Promise<void> {
    this.map.clear();
  }

  clearMemoryCache(): void {
    // No separate disk backing; in-memory adapter retains its map.
  }
}

export type GroupSenderKeyRecord = {
  senderKeyId: string;
  keyBase64: string;
  createdAt: string;
  chainIndex?: number;
  memberHash?: string;
};

export type IdentityChangeAlertRecord = {
  address: string;
  previousKey: string;
  nextKey: string;
  detectedAt: string;
};

function sanitizeSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, '_');
}

function serializeKeyPair(kp: KeyPairType): SerializedKeyPair {
  return {
    pubKey: arrayBufferToBase64(kp.pubKey),
    privKey: arrayBufferToBase64(kp.privKey),
  };
}

function deserializeKeyPair(kp: SerializedKeyPair): KeyPairType {
  return {
    pubKey: base64ToArrayBuffer(kp.pubKey),
    privKey: base64ToArrayBuffer(kp.privKey),
  };
}

const DEFAULT_MAX_PLAINTEXT_CACHE_ENTRIES = 200;

export class SecureKvStore implements KeyValueAdapter {
  private readonly prefix: string;
  private readonly indexKey: string;
  private readonly maxPlaintextCacheEntries: number;
  // RAM read-through cache: critical Signal protocol state (identity,
  // sessions, prekeys, group sender keys, device meta) is kept in
  // `protocolCache` without arbitrary eviction, while high-volume
  // message plaintext entries (`plain.*`) are bounded by an LRU map
  // (`plaintextCache`).
  private readonly protocolCache = new Map<string, string>();
  private readonly plaintextCache = new Map<string, string>();
  private indexCache: Set<string> | null = null;
  private indexLoadPromise: Promise<Set<string>> | null = null;
  private indexDirty = false;
  private indexFlushPromise: Promise<void> | null = null;
  private clearEpoch = 0;

  constructor(
    userId: string,
    options?: { maxPlaintextCacheEntries?: number }
  ) {
    const safeUser = sanitizeSegment(userId);
    this.prefix = `callink.e2ee.${safeUser}.`;
    this.indexKey = `${this.prefix}_index`;
    this.maxPlaintextCacheEntries = Math.max(
      1,
      options?.maxPlaintextCacheEntries ?? DEFAULT_MAX_PLAINTEXT_CACHE_ENTRIES
    );
  }

  private fullKey(key: string): string {
    return `${this.prefix}${sanitizeSegment(key)}`;
  }

  private isPlaintextKey(key: string): boolean {
    return key.startsWith('plain.');
  }

  private getFromRam(key: string, fullKey: string): string | undefined {
    if (this.isPlaintextKey(key)) {
      const value = this.plaintextCache.get(fullKey);
      if (value !== undefined) {
        // Refresh LRU position on read.
        this.plaintextCache.delete(fullKey);
        this.plaintextCache.set(fullKey, value);
      }
      return value;
    }
    return this.protocolCache.get(fullKey);
  }

  private setInRam(key: string, fullKey: string, raw: string): void {
    if (this.isPlaintextKey(key)) {
      if (this.plaintextCache.has(fullKey)) {
        this.plaintextCache.delete(fullKey);
      } else if (this.plaintextCache.size >= this.maxPlaintextCacheEntries) {
        const oldestKey = this.plaintextCache.keys().next().value;
        if (oldestKey !== undefined) {
          this.plaintextCache.delete(oldestKey);
        }
      }
      this.plaintextCache.set(fullKey, raw);
      return;
    }
    this.protocolCache.set(fullKey, raw);
  }

  private deleteFromRam(key: string, fullKey: string): void {
    if (this.isPlaintextKey(key)) {
      this.plaintextCache.delete(fullKey);
    } else {
      this.protocolCache.delete(fullKey);
    }
  }

  clearMemoryCache(): void {
    this.protocolCache.clear();
    this.plaintextCache.clear();
    this.indexCache = null;
    this.indexLoadPromise = null;
  }

  private async readRaw(storageKey: string): Promise<string | null> {
    if (Platform.OS === 'web') {
      throw new Error(
        'Web E2EE is disabled: non-extractable hardware-backed key storage is unavailable on web.'
      );
    }
    try {
      return await SecureStore.getItemAsync(storageKey);
    } catch {
      return null;
    }
  }

  private async writeRaw(storageKey: string, value: string): Promise<void> {
    if (Platform.OS === 'web') {
      throw new Error(
        'Web E2EE is disabled: non-extractable hardware-backed key storage is unavailable on web.'
      );
    }
    await SecureStore.setItemAsync(storageKey, value, {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
  }

  private async deleteRaw(storageKey: string): Promise<void> {
    if (Platform.OS === 'web') {
      return;
    }
    await SecureStore.deleteItemAsync(storageKey);
  }

  private async ensureIndexLoaded(): Promise<Set<string>> {
    if (this.indexCache) return this.indexCache;
    if (this.indexLoadPromise) return this.indexLoadPromise;

    const loadEpoch = this.clearEpoch;
    const loadTask = (async () => {
      const raw = await this.readRaw(this.indexKey);
      let loaded: Set<string>;
      if (!raw) {
        loaded = new Set<string>();
      } else {
        try {
          const parsed = JSON.parse(raw) as unknown;
          const keys = Array.isArray(parsed)
            ? parsed.filter((item): item is string => typeof item === 'string')
            : [];
          loaded = new Set(keys);
        } catch {
          loaded = new Set<string>();
        }
      }
      if (this.clearEpoch === loadEpoch && !this.indexCache) {
        this.indexCache = loaded;
      }
      return this.indexCache ?? loaded;
    })();

    this.indexLoadPromise = loadTask;
    try {
      return await loadTask;
    } finally {
      if (this.indexLoadPromise === loadTask) {
        this.indexLoadPromise = null;
      }
    }
  }

  private async readIndex(): Promise<string[]> {
    const index = await this.ensureIndexLoaded();
    return [...index];
  }

  private scheduleIndexFlush(): Promise<void> {
    this.indexDirty = true;
    if (this.indexFlushPromise) {
      return this.indexFlushPromise;
    }
    const flushLoop = (async () => {
      try {
        while (this.indexDirty && this.indexCache) {
          this.indexDirty = false;
          const epoch = this.clearEpoch;
          const snapshot = JSON.stringify([...this.indexCache]);
          await this.writeRaw(this.indexKey, snapshot);
          if (epoch !== this.clearEpoch) break;
        }
      } finally {
        this.indexFlushPromise = null;
        if (this.indexDirty && this.indexCache) {
          void this.scheduleIndexFlush();
        }
      }
    })();
    this.indexFlushPromise = flushLoop;
    return flushLoop;
  }

  private async addToIndex(key: string, expectedEpoch: number): Promise<void> {
    const index = await this.ensureIndexLoaded();
    if (this.clearEpoch !== expectedEpoch) return;
    if (!index.has(key)) {
      index.add(key);
      await this.scheduleIndexFlush();
    }
  }

  private async removeFromIndex(key: string, expectedEpoch: number): Promise<void> {
    const index = await this.ensureIndexLoaded();
    if (this.clearEpoch !== expectedEpoch) return;
    if (index.delete(key)) {
      await this.scheduleIndexFlush();
    }
  }

  async get<T>(key: string): Promise<T | undefined> {
    const fullKey = this.fullKey(key);
    const cached = this.getFromRam(key, fullKey);
    if (cached !== undefined) {
      try {
        return JSON.parse(cached) as T;
      } catch {
        this.deleteFromRam(key, fullKey);
      }
    }
    const readEpoch = this.clearEpoch;
    const raw = await this.readRaw(fullKey);
    if (!raw || this.clearEpoch !== readEpoch) return undefined;
    this.setInRam(key, fullKey, raw);
    try {
      return JSON.parse(raw) as T;
    } catch {
      return undefined;
    }
  }

  async set<T>(key: string, value: T): Promise<void> {
    const fullKey = this.fullKey(key);
    const raw = JSON.stringify(value);
    const startEpoch = this.clearEpoch;

    // Skip redundant SecureStore + index writes when the exact value is
    // already cached in RAM for this epoch and indexed.
    const existingRam = this.getFromRam(key, fullKey);
    if (existingRam === raw && this.indexCache?.has(key)) {
      return;
    }

    await this.writeRaw(fullKey, raw);
    if (this.clearEpoch !== startEpoch) {
      // clearAll() ran while writeRaw was in flight; clean up the stale
      // entry instead of restoring it into RAM or _index.
      await this.deleteRaw(fullKey).catch(() => {});
      return;
    }
    this.setInRam(key, fullKey, raw);
    await this.addToIndex(key, startEpoch);
  }

  async remove(key: string): Promise<void> {
    const fullKey = this.fullKey(key);
    const startEpoch = this.clearEpoch;
    await this.deleteRaw(fullKey);
    if (this.clearEpoch !== startEpoch) return;
    this.deleteFromRam(key, fullKey);
    await this.removeFromIndex(key, startEpoch);
  }

  async clearAll(): Promise<void> {
    this.clearEpoch += 1;
    this.indexDirty = false;
    const pendingFlush = this.indexFlushPromise;
    if (pendingFlush) {
      await pendingFlush.catch(() => {});
    }
    const keys = await this.readIndex();
    await Promise.all(keys.map((k) => this.deleteRaw(this.fullKey(k))));
    await this.deleteRaw(this.indexKey);
    this.protocolCache.clear();
    this.plaintextCache.clear();
    this.indexCache = new Set();
    this.indexLoadPromise = null;
  }
}

export class CallinkMobileSignalStore implements StorageType {
  private readonly kv: KeyValueAdapter;

  constructor(userId: string, adapter?: KeyValueAdapter) {
    this.kv = adapter ?? new SecureKvStore(userId);
  }

  async getDeviceId(): Promise<number | undefined> {
    return this.kv.get<number>('meta.deviceId');
  }

  async setDeviceId(deviceId: number): Promise<void> {
    await this.kv.set('meta.deviceId', deviceId);
  }

  async getNextPreKeyId(): Promise<number> {
    return (await this.kv.get<number>('meta.nextPreKeyId')) ?? 1;
  }

  async setNextPreKeyId(nextId: number): Promise<void> {
    await this.kv.set('meta.nextPreKeyId', nextId);
  }

  async getIdentityKeyPair(): Promise<KeyPairType | undefined> {
    const stored = await this.kv.get<SerializedKeyPair>('identityKey');
    return stored ? deserializeKeyPair(stored) : undefined;
  }

  async setIdentityKeyPair(kp: KeyPairType): Promise<void> {
    await this.kv.set('identityKey', serializeKeyPair(kp));
  }

  async getLocalRegistrationId(): Promise<number | undefined> {
    return this.kv.get<number>('registrationId');
  }

  async setLocalRegistrationId(registrationId: number): Promise<void> {
    await this.kv.set('registrationId', registrationId);
  }

  async isTrustedIdentity(
    identifier: string,
    identityKey: ArrayBuffer,
    _direction: Direction
  ): Promise<boolean> {
    const existing = await this.kv.get<string>(`identity.${identifier}`);
    if (!existing) return true;
    return existing === arrayBufferToBase64(identityKey);
  }

  async getCurrentSignedPreKeyId(): Promise<number> {
    return (await this.kv.get<number>('meta.currentSignedPreKeyId')) ?? 1;
  }

  async setCurrentSignedPreKeyId(keyId: number): Promise<void> {
    await this.kv.set('meta.currentSignedPreKeyId', keyId);
  }

  async getSignedPreKeyCreatedAt(keyId: number): Promise<number | undefined> {
    return this.kv.get<number>(`meta.signedPreKeyCreatedAt.${keyId}`);
  }

  async setSignedPreKeyCreatedAt(keyId: number, tsMs: number): Promise<void> {
    await this.kv.set(`meta.signedPreKeyCreatedAt.${keyId}`, tsMs);
  }

  async saveIdentity(
    encodedAddress: string,
    publicKey: ArrayBuffer
  ): Promise<boolean> {
    const next = arrayBufferToBase64(publicKey);
    const existing = await this.kv.get<string>(`identity.${encodedAddress}`);
    const changed = Boolean(existing && existing !== next);
    if (changed && existing) {
      const alert: IdentityChangeAlertRecord = {
        address: encodedAddress,
        previousKey: existing,
        nextKey: next,
        detectedAt: new Date().toISOString(),
      };
      await this.kv.set(`identityChanged.${encodedAddress}`, alert);
    }
    await this.kv.set(`identity.${encodedAddress}`, next);
    return changed;
  }

  async getIdentityChangeAlert(
    encodedAddress: string
  ): Promise<IdentityChangeAlertRecord | undefined> {
    return this.kv.get<IdentityChangeAlertRecord>(
      `identityChanged.${encodedAddress}`
    );
  }

  async clearIdentityChangeAlert(encodedAddress: string): Promise<void> {
    await this.kv.remove(`identityChanged.${encodedAddress}`);
  }

  async acceptChangedIdentity(
    encodedAddress: string,
    publicKeyBase64?: string
  ): Promise<void> {
    if (publicKeyBase64) {
      await this.kv.set(`identity.${encodedAddress}`, publicKeyBase64);
    }
    await this.kv.remove(`identityChanged.${encodedAddress}`);
  }

  async loadPreKey(keyId: string | number): Promise<KeyPairType | undefined> {
    const stored = await this.kv.get<SerializedKeyPair>(`preKey.${keyId}`);
    return stored ? deserializeKeyPair(stored) : undefined;
  }

  async storePreKey(
    keyId: string | number,
    keyPair: KeyPairType
  ): Promise<void> {
    await this.kv.set(`preKey.${keyId}`, serializeKeyPair(keyPair));
  }

  async removePreKey(keyId: string | number): Promise<void> {
    await this.kv.remove(`preKey.${keyId}`);
  }

  async loadSignedPreKey(
    keyId: string | number
  ): Promise<KeyPairType | undefined> {
    const stored = await this.kv.get<SerializedKeyPair>(
      `signedPreKey.${keyId}`
    );
    return stored ? deserializeKeyPair(stored) : undefined;
  }

  async storeSignedPreKey(
    keyId: string | number,
    keyPair: KeyPairType
  ): Promise<void> {
    await this.kv.set(`signedPreKey.${keyId}`, serializeKeyPair(keyPair));
  }

  async removeSignedPreKey(keyId: string | number): Promise<void> {
    await this.kv.remove(`signedPreKey.${keyId}`);
    await this.kv.remove(`meta.signedPreKeySignature.${keyId}`);
  }

  async getSignedPreKeySignature(
    keyId: string | number
  ): Promise<string | undefined> {
    return this.kv.get<string>(`meta.signedPreKeySignature.${keyId}`);
  }

  async setSignedPreKeySignature(
    keyId: string | number,
    signatureBase64: string
  ): Promise<void> {
    await this.kv.set(`meta.signedPreKeySignature.${keyId}`, signatureBase64);
  }

  async loadSession(
    encodedAddress: string
  ): Promise<SessionRecordType | undefined> {
    return this.kv.get<SessionRecordType>(`session.${encodedAddress}`);
  }

  async storeSession(
    encodedAddress: string,
    record: SessionRecordType
  ): Promise<void> {
    await this.kv.set(`session.${encodedAddress}`, record);
  }

  async removeSession(encodedAddress: string): Promise<void> {
    await this.kv.remove(`session.${encodedAddress}`);
    await this.kv.remove(`identity.${encodedAddress}`);
  }

  async getSelfAesKeyBase64(): Promise<string | undefined> {
    return this.kv.get<string>('meta.selfAesKey');
  }

  async setSelfAesKeyBase64(keyBase64: string): Promise<void> {
    await this.kv.set('meta.selfAesKey', keyBase64);
  }

  async getCachedPlaintext(messageId: string): Promise<string | undefined> {
    return this.kv.get<string>(`plain.${messageId}`);
  }

  async setCachedPlaintext(messageId: string, json: string): Promise<void> {
    await this.kv.set(`plain.${messageId}`, json);
  }

  async setGroupSenderKey(
    conversationId: string,
    senderUserId: string,
    record: GroupSenderKeyRecord
  ): Promise<void> {
    await this.kv.set(
      `groupKey.${conversationId}.${senderUserId}.${record.senderKeyId}`,
      record
    );
    await this.kv.set(
      `groupKeyLatest.${conversationId}.${senderUserId}`,
      record
    );
  }

  async getLatestGroupSenderKey(
    conversationId: string,
    senderUserId: string
  ): Promise<GroupSenderKeyRecord | undefined> {
    return this.kv.get<GroupSenderKeyRecord>(
      `groupKeyLatest.${conversationId}.${senderUserId}`
    );
  }

  async getGroupSenderKeyById(
    conversationId: string,
    senderUserId: string,
    senderKeyId: string
  ): Promise<GroupSenderKeyRecord | undefined> {
    return this.kv.get<GroupSenderKeyRecord>(
      `groupKey.${conversationId}.${senderUserId}.${senderKeyId}`
    );
  }

  async clearOutgoingGroupSenderKey(
    conversationId: string,
    myUserId: string
  ): Promise<void> {
    await this.kv.remove(`groupKeyLatest.${conversationId}.${myUserId}`);
  }

  async setGroupSkippedMessageKey(
    conversationId: string,
    senderUserId: string,
    senderKeyId: string,
    chainIndex: number,
    messageKeyBase64: string
  ): Promise<void> {
    await this.kv.set(
      `groupSkipped.${conversationId}.${senderUserId}.${senderKeyId}.${chainIndex}`,
      messageKeyBase64
    );
  }

  async consumeGroupSkippedMessageKey(
    conversationId: string,
    senderUserId: string,
    senderKeyId: string,
    chainIndex: number
  ): Promise<string | undefined> {
    const key = `groupSkipped.${conversationId}.${senderUserId}.${senderKeyId}.${chainIndex}`;
    const value = await this.kv.get<string>(key);
    if (value) {
      await this.kv.remove(key);
    }
    return value;
  }

  async clearAll(): Promise<void> {
    await this.kv.clearAll();
  }

  clearMemoryCache(): void {
    this.kv.clearMemoryCache?.();
  }
}
