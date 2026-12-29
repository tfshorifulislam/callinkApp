import { gcm } from '@noble/ciphers/aes.js';
import {
  FingerprintGenerator,
  KeyHelper,
  SessionBuilder,
  SessionCipher,
  SignalProtocolAddress,
} from '@privacyresearch/libsignal-protocol-typescript';
import * as Device from 'expo-device';

import {
  getUserPreKeyBundles,
  listE2eeDevices,
  registerE2eeDevice,
  replenishE2eePreKeys,
  revokeE2eeDevice,
  type DevicePreKeyBundleDto,
  type DeviceSummaryDto,
} from '@/services/api/e2ee.api';
import type { EncryptedEnvelope } from '@/types/chat';
import { ensureCryptoRandomValues } from './crypto-polyfill';
import {
  arrayBufferToBase64,
  arrayBufferToUtf8,
  base64ToArrayBuffer,
  base64ToBinaryString,
  binaryStringToBase64,
  utf8ToArrayBuffer,
} from './encoding';
import type { E2eeMediaDescriptor } from './media-crypto';
import { CallinkMobileSignalStore } from './signal-store';

export type E2eePlaintextPayload =
  | {
      kind: 'text';
      text: string;
      replyToId?: string | null;
      sentAt: string;
    }
  | {
      kind: 'media';
      caption?: string;
      media: E2eeMediaDescriptor;
      sentAt: string;
    }
  | {
      kind: 'sender_key_distribution';
      conversationId: string;
      senderKeyId: string;
      keyBase64: string;
      sentAt: string;
    };

export type E2eeApiAdapter = {
  registerDevice: typeof registerE2eeDevice;
  listDevices: typeof listE2eeDevices;
  replenishPreKeys: typeof replenishE2eePreKeys;
  revokeDevice: typeof revokeE2eeDevice;
  getUserPreKeyBundles: typeof getUserPreKeyBundles;
};

const defaultApiAdapter: E2eeApiAdapter = {
  registerDevice: registerE2eeDevice,
  listDevices: listE2eeDevices,
  replenishPreKeys: replenishE2eePreKeys,
  revokeDevice: revokeE2eeDevice,
  getUserPreKeyBundles: getUserPreKeyBundles,
};

const SELF_ENVELOPE_TYPE = 9;
const GROUP_ENVELOPE_TYPE = 8;
const SIGNED_PREKEY_ID = 1;
const INITIAL_PREKEY_BATCH_SIZE = 25;
const LOW_PREKEY_THRESHOLD = 10;
const REPLENISH_PREKEY_BATCH_SIZE = 20;

const managerInstances = new Map<string, MobileE2eeManager>();

export function getMobileE2eeManager(userId: string): MobileE2eeManager {
  let instance = managerInstances.get(userId);
  if (!instance) {
    instance = new MobileE2eeManager(userId);
    managerInstances.set(userId, instance);
  }
  return instance;
}

export function clearMobileE2eeManager(userId: string): void {
  const instance = managerInstances.get(userId);
  managerInstances.delete(userId);
  if (instance) {
    instance.dispose();
  }
}

function getDefaultMobileDeviceName(): string {
  const name = Device.deviceName?.trim() || Device.modelName?.trim();
  return name ? `QMeet (${name})`.slice(0, 120) : 'QMeet Mobile';
}

export class MobileE2eeManager {
  private readonly store: CallinkMobileSignalStore;
  private readonly api: E2eeApiAdapter;
  private deviceId: number | null = null;
  private initialized = false;
  private initPromise: Promise<number> | null = null;
  private selfAesKeyBase64: string | null = null;
  private disposed = false;
  // Device-bundle lists (consume=false reads) are cached briefly: while
  // a Signal session exists the list is only used to enumerate recipient
  // devices for envelope addressing, and session establishment always
  // re-fetches a fresh consumable bundle. A device registered within
  // the TTL window may be missed until expiry; the window is kept short
  // and entries are dropped on device-revocation handling.
  private static readonly BUNDLE_LIST_CACHE_TTL_MS = 60_000;
  private readonly bundleListCache = new Map<
    string,
    { bundles: DevicePreKeyBundleDto[]; fetchedAt: number }
  >();

  private async fetchBundleList(
    userId: string
  ): Promise<DevicePreKeyBundleDto[]> {
    const cached = this.bundleListCache.get(userId);
    if (
      cached &&
      Date.now() - cached.fetchedAt < MobileE2eeManager.BUNDLE_LIST_CACHE_TTL_MS
    ) {
      return cached.bundles;
    }
    const bundles = await this.api.getUserPreKeyBundles(userId, undefined, false);
    this.bundleListCache.set(userId, { bundles, fetchedAt: Date.now() });
    return bundles;
  }

  constructor(
    public readonly userId: string,
    options?: { store?: CallinkMobileSignalStore; api?: E2eeApiAdapter }
  ) {
    ensureCryptoRandomValues();
    this.store = options?.store ?? new CallinkMobileSignalStore(userId);
    this.api = options?.api ?? defaultApiAdapter;
  }

  getCurrentDeviceId(): number | null {
    return this.deviceId;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.bundleListCache.clear();
    this.selfAesKeyBase64 = null;
    const pending = Array.from(this.decryptQueues.values());
    if (pending.length === 0) {
      this.store.clearMemoryCache();
      return;
    }
    void Promise.allSettled(pending).finally(() => {
      this.store.clearMemoryCache();
    });
  }

  async ensureInitialized(
    deviceName = getDefaultMobileDeviceName()
  ): Promise<number> {
    if (this.initialized && this.deviceId) {
      return this.deviceId;
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    const initAttempt = async (forceNewIdentity: boolean): Promise<number> => {
      ensureCryptoRandomValues();

      if (forceNewIdentity) {
        await this.store.clearAll();
        this.selfAesKeyBase64 = null;
        this.bundleListCache.clear();
      }

      let identityKeyPair = forceNewIdentity
        ? undefined
        : await this.store.getIdentityKeyPair();
      let registrationId = forceNewIdentity
        ? undefined
        : await this.store.getLocalRegistrationId();
      let deviceId = forceNewIdentity
        ? undefined
        : await this.store.getDeviceId();

      if (!identityKeyPair || !registrationId || !deviceId) {
        identityKeyPair = await KeyHelper.generateIdentityKeyPair();
        registrationId = KeyHelper.generateRegistrationId();
        const randomWord = globalThis.crypto.getRandomValues(
          new Uint32Array(1)
        )[0];
        deviceId = (randomWord % 900_000) + 100_000;

        await this.store.setIdentityKeyPair(identityKeyPair);
        await this.store.setLocalRegistrationId(registrationId);
        await this.store.setDeviceId(deviceId);
        if (forceNewIdentity) {
          await this.store.setNextPreKeyId(1);
        }
      }

      let signedPreKey = forceNewIdentity
        ? undefined
        : await this.store.loadSignedPreKey(SIGNED_PREKEY_ID);
      let signedPreKeySignature = forceNewIdentity
        ? undefined
        : await this.store.getSignedPreKeySignature(SIGNED_PREKEY_ID);

      if (!signedPreKey || !signedPreKeySignature) {
        const signed = await KeyHelper.generateSignedPreKey(
          identityKeyPair,
          SIGNED_PREKEY_ID
        );
        signedPreKey = signed.keyPair;
        signedPreKeySignature = arrayBufferToBase64(signed.signature);
        await this.store.storeSignedPreKey(SIGNED_PREKEY_ID, signedPreKey);
        await this.store.setSignedPreKeySignature(
          SIGNED_PREKEY_ID,
          signedPreKeySignature
        );
      }

      const nextPreKeyId = await this.store.getNextPreKeyId();
      const oneTimePreKeys: { keyId: number; publicKey: string }[] = [];
      const batchSize = nextPreKeyId === 1 ? INITIAL_PREKEY_BATCH_SIZE : 0;

      for (let i = 0; i < batchSize; i += 1) {
        const keyId = nextPreKeyId + i;
        const pk = await KeyHelper.generatePreKey(keyId);
        await this.store.storePreKey(keyId, pk.keyPair);
        oneTimePreKeys.push({
          keyId,
          publicKey: arrayBufferToBase64(pk.keyPair.pubKey),
        });
      }
      if (batchSize > 0) {
        await this.store.setNextPreKeyId(nextPreKeyId + batchSize);
      }

      await this.api.registerDevice({
        deviceId,
        deviceName,
        registrationId,
        identityKey: arrayBufferToBase64(identityKeyPair.pubKey),
        signedPreKey: {
          keyId: SIGNED_PREKEY_ID,
          publicKey: arrayBufferToBase64(signedPreKey.pubKey),
          signature: signedPreKeySignature,
        },
        oneTimePreKeys,
      });

      this.deviceId = deviceId;
      this.initialized = true;
      return deviceId;
    };

    this.initPromise = (async () => {
      try {
        return await initAttempt(false);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('revoked') || msg.includes('DEVICE_REVOKED')) {
          return await initAttempt(true);
        }
        throw err;
      }
    })().finally(() => {
      this.initPromise = null;
    });

    return this.initPromise;
  }

  async replenishPreKeysIfLow(): Promise<number> {
    const deviceId = await this.ensureInitialized();
    const devices = await this.api.listDevices();
    const mine = devices.find((d) => d.deviceId === deviceId);

    if (!mine || mine.isRevoked) {
      await this.handleDeviceRevoked(this.userId, deviceId);
      const nextDeviceId = await this.ensureInitialized();
      const refreshed = await this.api.listDevices();
      const current = refreshed.find((d) => d.deviceId === nextDeviceId);
      return current?.availablePreKeys ?? INITIAL_PREKEY_BATCH_SIZE;
    }

    if (mine.availablePreKeys >= LOW_PREKEY_THRESHOLD) {
      return mine.availablePreKeys;
    }

    const nextId = await this.store.getNextPreKeyId();
    const batch: { keyId: number; publicKey: string }[] = [];
    for (let i = 0; i < REPLENISH_PREKEY_BATCH_SIZE; i += 1) {
      const keyId = nextId + i;
      const pk = await KeyHelper.generatePreKey(keyId);
      await this.store.storePreKey(keyId, pk.keyPair);
      batch.push({
        keyId,
        publicKey: arrayBufferToBase64(pk.keyPair.pubKey),
      });
    }
    await this.store.setNextPreKeyId(nextId + REPLENISH_PREKEY_BATCH_SIZE);

    const res = await this.api.replenishPreKeys(deviceId, { oneTimePreKeys: batch });
    return res.availablePreKeys;
  }

  async listDevices(): Promise<DeviceSummaryDto[]> {
    return this.api.listDevices();
  }

  async fetchRecipientPreKeyBundles(
    userId: string,
    deviceId?: number,
    consume = true
  ): Promise<DevicePreKeyBundleDto[]> {
    await this.ensureInitialized();
    return this.api.getUserPreKeyBundles(userId, deviceId, consume);
  }

  async buildSessionFromBundle(bundle: DevicePreKeyBundleDto): Promise<void> {
    await this.ensureInitialized();
    const address = new SignalProtocolAddress(bundle.userId, bundle.deviceId);
    const builder = new SessionBuilder(this.store, address);
    await builder.processPreKey({
      registrationId: bundle.registrationId,
      identityKey: base64ToArrayBuffer(bundle.identityKey),
      signedPreKey: {
        keyId: bundle.signedPreKey.keyId,
        publicKey: base64ToArrayBuffer(bundle.signedPreKey.publicKey),
        signature: base64ToArrayBuffer(bundle.signedPreKey.signature),
      },
      ...(bundle.oneTimePreKey
        ? {
            preKey: {
              keyId: bundle.oneTimePreKey.keyId,
              publicKey: base64ToArrayBuffer(bundle.oneTimePreKey.publicKey),
            },
          }
        : {}),
    });
  }

  async revokeDevice(deviceId: number): Promise<void> {
    await this.api.revokeDevice(deviceId);
    await this.handleDeviceRevoked(this.userId, deviceId);
  }

  async handleDeviceRevoked(userId: string, deviceId: number): Promise<void> {
    if (userId === this.userId && deviceId === this.deviceId) {
      this.initialized = false;
      this.deviceId = null;
      this.selfAesKeyBase64 = null;
      this.bundleListCache.clear();
      await this.store.clearAll();
      return;
    }

    this.bundleListCache.delete(userId);
    const address = new SignalProtocolAddress(userId, deviceId).toString();
    await this.store.removeSession(address);
  }

  private async getOrCreateSelfAesKey(): Promise<string> {
    if (this.selfAesKeyBase64) return this.selfAesKeyBase64;
    const existing = await this.store.getSelfAesKeyBase64();
    if (existing) {
      this.selfAesKeyBase64 = existing;
      return existing;
    }
    ensureCryptoRandomValues();
    const raw = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const keyBase64 = arrayBufferToBase64(raw.buffer);
    await this.store.setSelfAesKeyBase64(keyBase64);
    this.selfAesKeyBase64 = keyBase64;
    return keyBase64;
  }

  private async encryptSelfEnvelope(
    myDeviceId: number,
    payloadJson: string
  ): Promise<EncryptedEnvelope> {
    ensureCryptoRandomValues();
    const keyBase64 = await this.getOrCreateSelfAesKey();
    const keyBytes = new Uint8Array(base64ToArrayBuffer(keyBase64));
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const cipherBytes = gcm(keyBytes, iv).encrypt(
      new Uint8Array(utf8ToArrayBuffer(payloadJson))
    );
    return {
      recipientUserId: this.userId,
      recipientDeviceId: myDeviceId,
      type: SELF_ENVELOPE_TYPE,
      body: JSON.stringify({
        ivBase64: arrayBufferToBase64(iv.buffer),
        ciphertextBase64: arrayBufferToBase64(cipherBytes.buffer as ArrayBuffer),
      }),
    };
  }

  private async decryptSelfEnvelope(body: string): Promise<E2eePlaintextPayload> {
    const parsed = JSON.parse(body) as {
      ivBase64: string;
      ciphertextBase64: string;
    };
    const keyBase64 = await this.getOrCreateSelfAesKey();
    const keyBytes = new Uint8Array(base64ToArrayBuffer(keyBase64));
    const iv = new Uint8Array(base64ToArrayBuffer(parsed.ivBase64));
    const cipherBytes = new Uint8Array(
      base64ToArrayBuffer(parsed.ciphertextBase64)
    );
    const plainBytes = gcm(keyBytes, iv).decrypt(cipherBytes);
    return JSON.parse(
      arrayBufferToUtf8(plainBytes.buffer as ArrayBuffer)
    ) as E2eePlaintextPayload;
  }

  async encryptPairwisePayload(
    recipientUserIds: string[],
    payload: E2eePlaintextPayload
  ): Promise<{
    senderDeviceId: number;
    envelopes: EncryptedEnvelope[];
  }> {
    const senderDeviceId = await this.ensureInitialized();
    const payloadJson = JSON.stringify(payload);
    const plaintextBuffer = utf8ToArrayBuffer(payloadJson);
    const envelopes: EncryptedEnvelope[] = [];

    const uniqueRecipients = Array.from(
      new Set(recipientUserIds.filter((id) => id !== this.userId))
    );
    let recipientDeviceCount = 0;

    // Sender only encrypts a local self-envelope for this originating device;
    // never encrypt or distribute sender plaintext to other devices on the
    // same account.
    envelopes.push(
      await this.encryptSelfEnvelope(senderDeviceId, payloadJson)
    );

    // Fetch every recipient's device bundles concurrently: these are
    // independent reads, and serializing them added a full REST round
    // trip per recipient to send latency.
    const bundlesByRecipient = await Promise.all(
      uniqueRecipients.map(async (targetUserId) => ({
        targetUserId,
        deviceBundles: await this.fetchBundleList(targetUserId),
      }))
    );

    for (const { deviceBundles } of bundlesByRecipient) {
      if (deviceBundles.length === 0) {
        continue;
      }

      for (const devInfo of deviceBundles) {
        const address = new SignalProtocolAddress(
          devInfo.userId,
          devInfo.deviceId
        );
        const cipher = new SessionCipher(this.store, address);
        const hasSession = await cipher.hasOpenSession();

        if (!hasSession) {
          const freshBundles = await this.api.getUserPreKeyBundles(
            devInfo.userId,
            devInfo.deviceId,
            true
          );
          const bundleToUse = freshBundles[0] ?? devInfo;
          await this.buildSessionFromBundle(bundleToUse);
        }

        const encrypted = await cipher.encrypt(plaintextBuffer);
        if (!encrypted.body) {
          throw new Error('Signal encryption produced empty ciphertext.');
        }

        envelopes.push({
          recipientUserId: devInfo.userId,
          recipientDeviceId: devInfo.deviceId,
          type: encrypted.type,
          body: binaryStringToBase64(encrypted.body),
        });

        recipientDeviceCount += 1;
      }
    }

    if (
      recipientUserIds.some((id) => id !== this.userId) &&
      recipientDeviceCount === 0
    ) {
      throw new Error(
        'Recipient has no active encryption devices. Ask them to open QMeet to initialize encryption.'
      );
    }

    if (envelopes.length === 0) {
      throw new Error('No active encryption devices available.');
    }

    return { senderDeviceId, envelopes };
  }

  async encryptPairwiseText(
    recipientUserIds: string[],
    text: string,
    replyToId?: string | null
  ): Promise<{
    senderDeviceId: number;
    envelopes: EncryptedEnvelope[];
  }> {
    return this.encryptPairwisePayload(recipientUserIds, {
      kind: 'text',
      text,
      replyToId: replyToId ?? null,
      sentAt: new Date().toISOString(),
    });
  }

  async encryptPairwiseMedia(
    recipientUserIds: string[],
    media: E2eeMediaDescriptor,
    caption?: string
  ): Promise<{
    senderDeviceId: number;
    envelopes: EncryptedEnvelope[];
  }> {
    return this.encryptPairwisePayload(recipientUserIds, {
      kind: 'media',
      caption: caption?.trim() || undefined,
      media,
      sentAt: new Date().toISOString(),
    });
  }

  async encryptGroupPayload(
    conversationId: string,
    memberUserIds: string[],
    innerPayload: E2eePlaintextPayload
  ): Promise<{
    senderDeviceId: number;
    envelopes: EncryptedEnvelope[];
    distributionEnvelopes: EncryptedEnvelope[] | null;
  }> {
    ensureCryptoRandomValues();
    const senderDeviceId = await this.ensureInitialized();
    let senderKey = await this.store.getLatestGroupSenderKey(
      conversationId,
      this.userId
    );
    let distributionEnvelopes: EncryptedEnvelope[] | null = null;

    if (!senderKey) {
      const rawKey = globalThis.crypto.getRandomValues(new Uint8Array(32));
      const randomSuffix = globalThis.crypto
        .getRandomValues(new Uint32Array(1))[0]
        .toString(36);
      const senderKeyId = `${Date.now()}-${randomSuffix}`;
      senderKey = {
        senderKeyId,
        keyBase64: arrayBufferToBase64(rawKey.buffer),
        createdAt: new Date().toISOString(),
      };
      await this.store.setGroupSenderKey(conversationId, this.userId, senderKey);

      const distResult = await this.encryptPairwisePayload(memberUserIds, {
        kind: 'sender_key_distribution',
        conversationId,
        senderKeyId: senderKey.senderKeyId,
        keyBase64: senderKey.keyBase64,
        sentAt: new Date().toISOString(),
      });
      distributionEnvelopes = distResult.envelopes;
    }

    const keyBytes = new Uint8Array(base64ToArrayBuffer(senderKey.keyBase64));
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const cipherBytes = gcm(keyBytes, iv).encrypt(
      new Uint8Array(utf8ToArrayBuffer(JSON.stringify(innerPayload)))
    );

    const groupEnvelopeBody = JSON.stringify({
      kind: 'group_ciphertext',
      conversationId,
      senderKeyId: senderKey.senderKeyId,
      ivBase64: arrayBufferToBase64(iv.buffer),
      ciphertextBase64: arrayBufferToBase64(cipherBytes.buffer as ArrayBuffer),
    });

    const uniqueMembers = Array.from(
      new Set(memberUserIds.filter((uid) => uid !== this.userId))
    );
    const envelopes: EncryptedEnvelope[] = [
      {
        recipientUserId: this.userId,
        recipientDeviceId: senderDeviceId,
        type: GROUP_ENVELOPE_TYPE,
        body: groupEnvelopeBody,
      },
    ];
    // Independent per-member bundle reads run concurrently (see
    // encryptPairwisePayload) instead of one REST round trip per member.
    const bundlesByMember = await Promise.all(
      uniqueMembers.map(async (uid) => ({
        bundles: await this.fetchBundleList(uid),
      }))
    );
    for (const { bundles } of bundlesByMember) {
      for (const bundle of bundles) {
        envelopes.push({
          recipientUserId: bundle.userId,
          recipientDeviceId: bundle.deviceId,
          type: GROUP_ENVELOPE_TYPE,
          body: groupEnvelopeBody,
        });
      }
    }

    if (envelopes.length === 0) {
      throw new Error('No active group encryption devices available.');
    }

    return { senderDeviceId, envelopes, distributionEnvelopes };
  }

  async encryptGroupText(
    conversationId: string,
    memberUserIds: string[],
    text: string,
    replyToId?: string | null
  ): Promise<{
    senderDeviceId: number;
    envelopes: EncryptedEnvelope[];
    distributionEnvelopes: EncryptedEnvelope[] | null;
  }> {
    return this.encryptGroupPayload(conversationId, memberUserIds, {
      kind: 'text',
      text,
      replyToId: replyToId ?? null,
      sentAt: new Date().toISOString(),
    });
  }

  async encryptGroupMedia(
    conversationId: string,
    memberUserIds: string[],
    media: E2eeMediaDescriptor,
    caption?: string
  ): Promise<{
    senderDeviceId: number;
    envelopes: EncryptedEnvelope[];
    distributionEnvelopes: EncryptedEnvelope[] | null;
  }> {
    return this.encryptGroupPayload(conversationId, memberUserIds, {
      kind: 'media',
      caption: caption?.trim() || undefined,
      media,
      sentAt: new Date().toISOString(),
    });
  }

  async rotateGroupSenderKey(conversationId: string): Promise<void> {
    await this.store.clearOutgoingGroupSenderKey(conversationId, this.userId);
  }

  // Per-sender decryption chains: Signal ratchet state mutates on every
  // decrypt, so concurrent decrypts for the same sender (batch load +
  // socket arrival racing each other) can corrupt/advance the session
  // and make valid messages fail. Serializing per sender keeps ratchet
  // order intact while different senders still decrypt concurrently.
  private readonly decryptQueues = new Map<string, Promise<unknown>>();

  async decryptEnvelopes(
    senderUserId: string,
    senderDeviceId: number | null | undefined,
    envelopes: EncryptedEnvelope[],
    messageId?: string
  ): Promise<E2eePlaintextPayload> {
    if (this.disposed) {
      throw new Error('E2EE manager disposed.');
    }
    const queueKey = `${senderUserId}:${senderDeviceId ?? 'unknown'}`;
    const previous = this.decryptQueues.get(queueKey) ?? Promise.resolve();
    const run = previous
      .catch(() => undefined)
      .then(() => {
        if (this.disposed) {
          throw new Error('E2EE manager disposed.');
        }
        return this.decryptEnvelopesUnlocked(
          senderUserId,
          senderDeviceId,
          envelopes,
          messageId
        );
      });
    this.decryptQueues.set(queueKey, run);
    try {
      return await run;
    } finally {
      if (this.decryptQueues.get(queueKey) === run) {
        this.decryptQueues.delete(queueKey);
      }
    }
  }

  private async decryptEnvelopesUnlocked(
    senderUserId: string,
    senderDeviceId: number | null | undefined,
    envelopes: EncryptedEnvelope[],
    messageId?: string
  ): Promise<E2eePlaintextPayload> {
    if (messageId) {
      const cached = await this.store.getCachedPlaintext(messageId);
      if (cached) {
        return JSON.parse(cached) as E2eePlaintextPayload;
      }
    }

    // Fast path: decryption is fully local once this device has local
    // state. Reuse the stored device id instead of ensureInitialized's
    // network registration round trip (which also rotates the signed
    // prekey) — registration still happens on the next encrypt/provider
    // init. Only a device with no local identity registers here.
    const myDeviceId =
      this.deviceId ??
      (await this.store.getDeviceId()) ??
      (await this.ensureInitialized());
    const myEnv = envelopes.find(
      (e) =>
        e.recipientUserId === this.userId && e.recipientDeviceId === myDeviceId
    );

    if (!myEnv) {
      throw new Error('No encrypted envelope addressed to this device.');
    }

    if (myEnv.type === SELF_ENVELOPE_TYPE) {
      const parsed = await this.decryptSelfEnvelope(myEnv.body);
      if (messageId && !this.disposed) {
        await this.store.setCachedPlaintext(messageId, JSON.stringify(parsed));
      }
      return parsed;
    }

    if (myEnv.type === GROUP_ENVELOPE_TYPE) {
      const groupPayload = JSON.parse(myEnv.body) as {
        kind: 'group_ciphertext';
        conversationId: string;
        senderKeyId: string;
        ivBase64: string;
        ciphertextBase64: string;
      };
      const senderKey = await this.store.getGroupSenderKeyById(
        groupPayload.conversationId,
        senderUserId,
        groupPayload.senderKeyId
      );
      if (!senderKey) {
        throw new Error('Missing group sender key for this message.');
      }
      const keyBytes = new Uint8Array(base64ToArrayBuffer(senderKey.keyBase64));
      const iv = new Uint8Array(base64ToArrayBuffer(groupPayload.ivBase64));
      const cipherBytes = new Uint8Array(
        base64ToArrayBuffer(groupPayload.ciphertextBase64)
      );
      const plainBytes = gcm(keyBytes, iv).decrypt(cipherBytes);
      const parsed = JSON.parse(
        arrayBufferToUtf8(plainBytes.buffer as ArrayBuffer)
      ) as E2eePlaintextPayload;
      if (messageId && !this.disposed) {
        await this.store.setCachedPlaintext(messageId, JSON.stringify(parsed));
      }
      return parsed;
    }

    if (!senderDeviceId) {
      throw new Error('Missing sender device ID for decryption.');
    }

    const address = new SignalProtocolAddress(senderUserId, senderDeviceId);
    const cipher = new SessionCipher(this.store, address);
    const binaryBody = base64ToBinaryString(myEnv.body);

    const plainBuffer =
      myEnv.type === 3
        ? await cipher.decryptPreKeyWhisperMessage(binaryBody, 'binary')
        : await cipher.decryptWhisperMessage(binaryBody, 'binary');

    const parsed = JSON.parse(
      arrayBufferToUtf8(plainBuffer)
    ) as E2eePlaintextPayload;

    if (parsed.kind === 'sender_key_distribution' && !this.disposed) {
      await this.store.setGroupSenderKey(parsed.conversationId, senderUserId, {
        senderKeyId: parsed.senderKeyId,
        keyBase64: parsed.keyBase64,
        createdAt: parsed.sentAt,
      });
    }

    if (messageId && !this.disposed) {
      await this.store.setCachedPlaintext(messageId, JSON.stringify(parsed));
    }
    return parsed;
  }

  async cachePlaintext(
    messageId: string,
    payload: E2eePlaintextPayload
  ): Promise<void> {
    if (this.disposed) return;
    await this.store.setCachedPlaintext(messageId, JSON.stringify(payload));
  }

  async computeSafetyNumberForUser(remoteUserId: string): Promise<string | null> {
    await this.ensureInitialized();
    const myIdentity = await this.store.getIdentityKeyPair();
    if (!myIdentity) return null;

    const bundles = await this.api.getUserPreKeyBundles(
      remoteUserId,
      undefined,
      false
    );
    const primary = bundles[0];
    if (!primary) return null;

    const generator = new FingerprintGenerator(5200);
    return generator.createFor(
      this.userId,
      myIdentity.pubKey,
      remoteUserId,
      base64ToArrayBuffer(primary.identityKey)
    );
  }
}
