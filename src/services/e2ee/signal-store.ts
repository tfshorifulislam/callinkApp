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
}

export type GroupSenderKeyRecord = {
  senderKeyId: string;
  keyBase64: string;
  createdAt: string;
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

class SecureKvStore implements KeyValueAdapter {
  private readonly prefix: string;
  private readonly indexKey: string;
  // RAM read-through cache (fullKey -> serialized JSON). SecureStore
  // reads/writes go through the OS keystore and dominate per-message
  // encrypt/decrypt latency (identity, sessions and cached plaintexts
  // are read on every operation). Values are cached only after a
  // successful persistent write, and reads return a fresh JSON.parse so
  // callers can never mutate cached state. The key index is likewise
  // kept in RAM after first load and written through on change; it is
  // only needed to enumerate keys for clearAll.
  private readonly cache = new Map<string, string>();
  private indexCache: Set<string> | null = null;

  constructor(userId: string) {
    const safeUser = sanitizeSegment(userId);
    this.prefix = `callink.e2ee.${safeUser}.`;
    this.indexKey = `${this.prefix}_index`;
  }

  private fullKey(key: string): string {
    return `${this.prefix}${sanitizeSegment(key)}`;
  }

  private async readRaw(storageKey: string): Promise<string | null> {
    if (Platform.OS === 'web') {
      try {
        return globalThis.localStorage?.getItem(storageKey) ?? null;
      } catch {
        return null;
      }
    }
    try {
      return await SecureStore.getItemAsync(storageKey);
    } catch {
      return null;
    }
  }

  private async writeRaw(storageKey: string, value: string): Promise<void> {
    if (Platform.OS === 'web') {
      globalThis.localStorage?.setItem(storageKey, value);
      return;
    }
    await SecureStore.setItemAsync(storageKey, value, {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
  }

  private async deleteRaw(storageKey: string): Promise<void> {
    if (Platform.OS === 'web') {
      globalThis.localStorage?.removeItem(storageKey);
      return;
    }
    await SecureStore.deleteItemAsync(storageKey);
  }

  private async readIndex(): Promise<string[]> {
    if (this.indexCache) return [...this.indexCache];
    const raw = await this.readRaw(this.indexKey);
    if (!raw) {
      this.indexCache = new Set();
      return [];
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      const keys = Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === 'string')
        : [];
      this.indexCache = new Set(keys);
      return keys;
    } catch {
      this.indexCache = new Set();
      return [];
    }
  }

  private async addToIndex(key: string): Promise<void> {
    await this.readIndex();
    if (this.indexCache && !this.indexCache.has(key)) {
      this.indexCache.add(key);
      await this.writeRaw(this.indexKey, JSON.stringify([...this.indexCache]));
    }
  }

  private async removeFromIndex(key: string): Promise<void> {
    await this.readIndex();
    if (this.indexCache && this.indexCache.delete(key)) {
      await this.writeRaw(this.indexKey, JSON.stringify([...this.indexCache]));
    }
  }

  async get<T>(key: string): Promise<T | undefined> {
    const fullKey = this.fullKey(key);
    const cached = this.cache.get(fullKey);
    if (cached !== undefined) {
      try {
        return JSON.parse(cached) as T;
      } catch {
        this.cache.delete(fullKey);
      }
    }
    const raw = await this.readRaw(fullKey);
    if (!raw) return undefined;
    this.cache.set(fullKey, raw);
    try {
      return JSON.parse(raw) as T;
    } catch {
      return undefined;
    }
  }

  async set<T>(key: string, value: T): Promise<void> {
    const fullKey = this.fullKey(key);
    const raw = JSON.stringify(value);
    await this.writeRaw(fullKey, raw);
    this.cache.set(fullKey, raw);
    await this.addToIndex(key);
  }

  async remove(key: string): Promise<void> {
    await this.deleteRaw(this.fullKey(key));
    this.cache.delete(this.fullKey(key));
    await this.removeFromIndex(key);
  }

  async clearAll(): Promise<void> {
    const keys = await this.readIndex();
    await Promise.all(keys.map((k) => this.deleteRaw(this.fullKey(k))));
    await this.deleteRaw(this.indexKey);
    this.cache.clear();
    this.indexCache = new Set();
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

  async saveIdentity(
    encodedAddress: string,
    publicKey: ArrayBuffer
  ): Promise<boolean> {
    const next = arrayBufferToBase64(publicKey);
    const existing = await this.kv.get<string>(`identity.${encodedAddress}`);
    await this.kv.set(`identity.${encodedAddress}`, next);
    return Boolean(existing && existing !== next);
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

  async clearAll(): Promise<void> {
    await this.kv.clearAll();
  }
}
