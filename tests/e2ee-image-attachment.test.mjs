import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const srcRoot = path.join(projectRoot, 'src');

// Simulated virtual filesystem & server storage shared with virtual Expo mocks.
const virtualDisk = new Map(); // uri -> Uint8Array
const serverAttachments = new Map(); // url -> { bytes: Uint8Array, failNextDownload: Error | null }
let nextAuthToken = 'token-user-b-1';

class MockDirectory {
  constructor(uri) {
    this.uri = uri;
  }
  get exists() {
    return true;
  }
  create() {}
}

class MockFile {
  constructor(...parts) {
    const joined = parts
      .map((part) => (part instanceof MockDirectory || part instanceof MockFile ? part.uri : String(part)))
      .join('/');
    this.uri = joined.startsWith('file://')
      ? joined
      : `file:///${joined.replace(/^\/+/, '').replace(/\/+/g, '/')}`;
  }

  get name() {
    return this.uri.split('/').pop() || 'file';
  }

  get exists() {
    return virtualDisk.has(this.uri);
  }

  get size() {
    const entry = virtualDisk.get(this.uri);
    return entry ? entry.byteLength : 0;
  }

  delete() {
    virtualDisk.delete(this.uri);
  }

  // Models Expo SDK 58 File.write() async Kotlin coroutine behavior: returns
  // a Promise immediately and writes to storage only after an async IO delay.
  async write(content) {
    const bytes =
      typeof content === 'string'
        ? new Uint8Array(Buffer.from(content, 'utf8'))
        : content instanceof Uint8Array
          ? new Uint8Array(content)
          : new Uint8Array(content);
    await new Promise((resolve) => setTimeout(resolve, 15));
    virtualDisk.set(this.uri, bytes);
  }

  writeSync(content) {
    const bytes =
      typeof content === 'string'
        ? new Uint8Array(Buffer.from(content, 'utf8'))
        : content instanceof Uint8Array
          ? new Uint8Array(content)
          : new Uint8Array(content);
    virtualDisk.set(this.uri, bytes);
  }

  async text() {
    const entry = virtualDisk.get(this.uri);
    return entry ? Buffer.from(entry).toString('utf8') : '';
  }

  async bytes() {
    const entry = virtualDisk.get(this.uri);
    if (!entry) throw new Error(`File not found: ${this.uri}`);
    return new Uint8Array(entry);
  }

  async arrayBuffer() {
    const bytes = await this.bytes();
    return bytes.buffer;
  }

  static async downloadFileAsync(url, destination, options) {
    const tokenHeader = options?.headers?.Authorization;
    if (!tokenHeader || !String(tokenHeader).startsWith('Bearer ')) {
      throw new Error('response has status: 401');
    }
    const record = serverAttachments.get(url);
    if (!record) {
      throw new Error('response has status: 404');
    }
    if (record.failNextDownload) {
      const err = record.failNextDownload;
      record.failNextDownload = null;
      throw err;
    }
    const copy = new Uint8Array(record.bytes);
    options?.onProgress?.({
      bytesWritten: copy.byteLength,
      totalBytes: copy.byteLength,
    });
    virtualDisk.set(destination.uri, copy);
    return destination;
  }
}

globalThis.__QMEET_TEST_MOCKS__ = {
  File: MockFile,
  Directory: MockDirectory,
  Paths: {
    cache: new MockDirectory('file:///mock-cache'),
    document: new MockDirectory('file:///mock-document'),
  },
  cryptoDigest: async (_algorithm, data) => {
    const view =
      data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return crypto.webcrypto.subtle.digest('SHA-256', view);
  },
};

function resolveTsCandidate(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.js`,
    path.join(basePath, 'index.ts'),
    path.join(basePath, 'index.tsx'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

const VIRTUAL_MODULES = {
  'mock-expo:expo-file-system': `
    const { File, Directory, Paths } = globalThis.__QMEET_TEST_MOCKS__;
    export { File, Directory, Paths };
  `,
  'mock-expo:expo-crypto': `
    export const CryptoDigestAlgorithm = { SHA256: 'SHA-256' };
    export async function digest(algorithm, data) {
      return globalThis.__QMEET_TEST_MOCKS__.cryptoDigest(algorithm, data);
    }
    export function getRandomValues(arr) {
      return globalThis.crypto.getRandomValues(arr);
    }
  `,
  'mock-expo:expo-device': `
    export const modelName = 'Pixel 8 Test';
    export const deviceName = 'Test Android';
  `,
  'mock-expo:expo-secure-store': `
    const store = new Map();
    export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 1;
    export async function getItemAsync(k) { return store.get(k) ?? null; }
    export async function setItemAsync(k, v) { store.set(k, v); }
    export async function deleteItemAsync(k) { store.delete(k); }
  `,
  'mock-expo:expo-constants': `
    export default { expoConfig: { hostUri: '127.0.0.1:8081' } };
  `,
  'mock-expo:react-native': `
    export const Platform = { OS: 'android', select: (obj) => obj.android ?? obj.default };
  `,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    const virtualKey = `mock-expo:${specifier}`;
    if (Object.hasOwn(VIRTUAL_MODULES, virtualKey)) {
      return { url: virtualKey, shortCircuit: true };
    }
    if (specifier.startsWith('@/')) {
      const target = resolveTsCandidate(path.join(srcRoot, specifier.slice(2)));
      if (target) {
        return { url: target, shortCircuit: true };
      }
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL?.startsWith('file:') &&
      context.parentURL.includes('/src/')
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const target = resolveTsCandidate(path.resolve(parentDir, specifier));
      if (target) {
        return { url: target, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (Object.hasOwn(VIRTUAL_MODULES, url)) {
      return {
        format: 'module',
        source: VIRTUAL_MODULES[url],
        shortCircuit: true,
      };
    }
    if (url.startsWith('file:') && (url.endsWith('.ts') || url.endsWith('.tsx'))) {
      const filePath = fileURLToPath(url);
      if (filePath.startsWith(srcRoot)) {
        const raw = fs.readFileSync(filePath, 'utf8');
        const transpiled = ts.transpileModule(raw, {
          fileName: filePath,
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
            esModuleInterop: true,
          },
        });
        return {
          format: 'module',
          source: transpiled.outputText,
          shortCircuit: true,
        };
      }
    }
    return nextLoad(url, context);
  },
});

// Provide Android-compatible Blob / fetch(file://) / XHR over the virtual disk
// BEFORE importing messages.api.ts so uploadEncryptedMessageAttachment exercises real code.
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input?.url;
  if (url && url.startsWith('file:///')) {
    const bytes = virtualDisk.get(url);
    if (!bytes) {
      throw new Error(`Virtual file missing on upload read: ${url}`);
    }
    const copy = new Uint8Array(bytes);
    return {
      ok: true,
      status: 200,
      blob: async () => new Blob([copy], { type: 'application/octet-stream' }),
      arrayBuffer: async () => copy.buffer,
    };
  }
  return originalFetch(input, init);
};

class MockXMLHttpRequest {
  constructor() {
    this.headers = {};
    this.upload = {};
    this.status = 0;
    this.responseText = '';
  }
  open(method, url) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(k, v) {
    this.headers[k] = v;
  }
  async send(blob) {
    try {
      const buf = new Uint8Array(await blob.arrayBuffer());
      const attachmentId = `att-${crypto.randomUUID()}`;
      const downloadUrl = `http://10.0.2.2:8000/api/messages/attachments/${attachmentId}`;
      serverAttachments.set(downloadUrl, { bytes: buf, failNextDownload: null });
      serverAttachments.lastUploaded = { attachmentId, downloadUrl, bytes: buf };
      this.status = 201;
      this.responseText = JSON.stringify({
        success: true,
        data: {
          attachmentToken: `tok-${attachmentId}`,
          fileName: 'photo.jpg.enc',
          mimeType: 'application/octet-stream',
          byteSize: buf.byteLength,
        },
      });
      this.onload?.();
    } catch (err) {
      this.status = 0;
      this.onerror?.(err);
    }
  }
}
globalThis.XMLHttpRequest = MockXMLHttpRequest;

const { registerApiTokenGetter } = await import('../src/services/api/client.ts');
const { uploadEncryptedMessageAttachment } = await import('../src/services/api/messages.api.ts');
const { mergeMessages } = await import('../src/services/cache/offline-cache.ts');
const {
  ensureAttachmentLocalFile,
  getCachedAttachmentUriSync,
  invalidateCachedAttachment,
  seedDecryptedAttachmentCache,
} = await import('../src/services/chat/attachment-files.ts');
const {
  classifyAttachment,
  mergeEncryptedMessageRecord,
  resolveImagePreviewSourceMode,
} = await import('../src/components/message/chat/attachment-helpers.ts');
const { decryptMediaBytes, encryptMediaBytes } = await import('../src/services/e2ee/media-crypto.ts');
const { MobileE2eeManager } = await import('../src/services/e2ee/e2ee-manager.ts');
const { CallinkMobileSignalStore, MemoryKeyValueAdapter } = await import(
  '../src/services/e2ee/signal-store.ts'
);

function createInMemoryDeviceBackend() {
  const registeredDevices = new Map(); // userId -> Map<deviceId, dto + oneTimePreKeys[]>

  function toBundle(dto, consumeOneTime) {
    const otpk = consumeOneTime
      ? dto.oneTimePreKeys.shift() ?? null
      : dto.oneTimePreKeys[0] ?? null;
    return {
      userId: dto.userId,
      deviceId: dto.deviceId,
      deviceName: dto.deviceName ?? 'Android',
      registrationId: dto.registrationId,
      identityKey: dto.identityKey,
      signedPreKey: dto.signedPreKey,
      oneTimePreKey: otpk,
    };
  }

  return {
    registerDevice: async (input, userId) => {
      let userDevs = registeredDevices.get(userId);
      if (!userDevs) {
        userDevs = new Map();
        registeredDevices.set(userId, userDevs);
      }
      userDevs.set(input.deviceId, {
        userId,
        deviceId: input.deviceId,
        deviceName: input.deviceName,
        registrationId: input.registrationId,
        identityKey: input.identityKey,
        signedPreKey: input.signedPreKey,
        oneTimePreKeys: [...input.oneTimePreKeys],
      });
    },
    apiForUser(userId) {
      return {
        registerDevice: async (input) => {
          let userDevs = registeredDevices.get(userId);
          if (!userDevs) {
            userDevs = new Map();
            registeredDevices.set(userId, userDevs);
          }
          userDevs.set(input.deviceId, {
            userId,
            deviceId: input.deviceId,
            deviceName: input.deviceName,
            registrationId: input.registrationId,
            identityKey: input.identityKey,
            signedPreKey: input.signedPreKey,
            oneTimePreKeys: [...input.oneTimePreKeys],
          });
        },
        listDevices: async () => {
          const userDevs = registeredDevices.get(userId);
          return userDevs
            ? [...userDevs.values()].map((d) => ({
                deviceId: d.deviceId,
                deviceName: d.deviceName,
                registrationId: d.registrationId,
                availablePreKeys: d.oneTimePreKeys.length,
                isRevoked: false,
              }))
            : [];
        },
        replenishPreKeys: async (deviceId, input) => {
          const dev = registeredDevices.get(userId)?.get(deviceId);
          dev?.oneTimePreKeys.push(...input.oneTimePreKeys);
          return { availablePreKeys: dev?.oneTimePreKeys.length ?? 0 };
        },
        revokeDevice: async (deviceId) => {
          registeredDevices.get(userId)?.delete(deviceId);
        },
        getUserPreKeyBundles: async (targetUserId, deviceId, consume = true) => {
          const userDevs = registeredDevices.get(targetUserId);
          if (!userDevs) return [];
          const list = deviceId
            ? [userDevs.get(deviceId)].filter(Boolean)
            : [...userDevs.values()];
          return list.map((d) => toBundle(d, Boolean(consume)));
        },
      };
    },
  };
}

function makeMessageRecord({ id, senderId, senderDeviceId, encryptedEnvelopes, attachmentId, rawFileName, clientMessageId }) {
  return {
    id,
    conversationId: 'conv-1',
    senderId,
    replyToId: null,
    content: '[Encrypted message]',
    messageType: 'image',
    clientMessageId,
    clientKey: clientMessageId,
    isEncrypted: true,
    encryptionVersion: 1,
    senderDeviceId,
    encryptedEnvelopes,
    attachment: {
      id: attachmentId,
      fileName: rawFileName,
      mimeType: 'application/octet-stream',
      byteSize: 0,
      url: `/messages/attachments/${attachmentId}`,
    },
    status: 'sent',
    createdAt: '2026-12-17T08:00:00.000Z',
    updatedAt: '2026-12-17T08:00:00.000Z',
    deletedAt: null,
  };
}

describe('E2EE Image Attachment End-to-End Pipeline (Real Mobile Code)', () => {
  it('1-3: UserA encrypts & uploads image, UserA decrypts own image, and UserB decrypts using UserB envelope & keys even under async SDK 58 File.write()', async () => {
    virtualDisk.clear();
    serverAttachments.clear();
    registerApiTokenGetter(() => nextAuthToken);

    const userAId = '11111111-1111-4111-8111-111111111111';
    const userBId = '22222222-2222-4222-8222-222222222222';
    const backend = createInMemoryDeviceBackend();

    const storeA = new CallinkMobileSignalStore(userAId, new MemoryKeyValueAdapter());
    const storeB = new CallinkMobileSignalStore(userBId, new MemoryKeyValueAdapter());
    const managerA = new MobileE2eeManager(userAId, {
      store: storeA,
      api: backend.apiForUser(userAId),
    });
    const managerB = new MobileE2eeManager(userBId, {
      store: storeB,
      api: backend.apiForUser(userBId),
    });

    const deviceIdA = await managerA.ensureInitialized();
    const deviceIdB = await managerB.ensureInitialized();
    assert.notEqual(deviceIdA, deviceIdB);

    // Scenario 1: UserA encrypts image + uploads ciphertext via uploadEncryptedMessageAttachment
    nextAuthToken = 'token-user-a';
    const originalImageBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ...crypto.randomBytes(2048),
    ]);
    const encMedia = await encryptMediaBytes(originalImageBytes);
    const descriptor = {
      keyBase64: encMedia.keyBase64,
      ivBase64: encMedia.ivBase64,
      sha256Base64: encMedia.sha256Base64,
      fileName: 'vacation_photo.png',
      mimeType: 'image/png',
      byteSize: originalImageBytes.byteLength,
    };

    const uploaded = await uploadEncryptedMessageAttachment(
      'conv-1',
      encMedia.ciphertext,
      descriptor.fileName
    );
    assert.ok(uploaded.attachmentToken.startsWith('tok-att-'));
    const uploadedId = serverAttachments.lastUploaded.attachmentId;
    assert.deepEqual(serverAttachments.lastUploaded.bytes, encMedia.ciphertext);

    const pairwise = await managerA.encryptPairwiseMedia(
      [userBId],
      descriptor,
      'Check out this view!'
    );
    const msgId = 'msg-img-1';

    // UserA seeds decrypted cache synchronously after send (and works immediately)
    const seededUri = seedDecryptedAttachmentCache({
      attachmentId: uploadedId,
      fileName: descriptor.fileName,
      mimeType: descriptor.mimeType,
      remoteUrl: `/messages/attachments/${uploadedId}`,
      plainBytes: originalImageBytes,
    });
    assert.ok(seededUri);
    assert.equal(getCachedAttachmentUriSync(uploadedId, descriptor.fileName, true), seededUri);
    assert.deepEqual(virtualDisk.get(seededUri), originalImageBytes);

    // Scenario 2: UserA decrypts its own sent image via self-envelope even after cache clear
    virtualDisk.delete(seededUri);
    assert.equal(getCachedAttachmentUriSync(uploadedId, descriptor.fileName, true), null);
    const selfPlainPayload = await managerA.decryptEnvelopes(
      userAId,
      pairwise.senderDeviceId,
      pairwise.envelopes.filter((e) => e.recipientUserId === userAId),
      `${msgId}:self`
    );
    assert.equal(selfPlainPayload.kind, 'media');
    assert.equal(selfPlainPayload.caption, 'Check out this view!');

    const userAFreshDownload = await ensureAttachmentLocalFile({
      attachment: {
        id: uploadedId,
        fileName: selfPlainPayload.media.fileName,
        mimeType: selfPlainPayload.media.mimeType,
        byteSize: selfPlainPayload.media.byteSize,
        url: `/messages/attachments/${uploadedId}`,
      },
      e2eeMedia: selfPlainPayload.media,
    });
    assert.deepEqual(virtualDisk.get(userAFreshDownload.fileUri), originalImageBytes);

    // Switch to UserB device environment cleanly (empty local cache on UserB)
    virtualDisk.clear();
    nextAuthToken = 'token-user-b';

    // Backend filters envelopes on GET /messages so UserB receives ONLY UserB envelopes
    const envelopesForB = pairwise.envelopes.filter((e) => e.recipientUserId === userBId);
    assert.equal(envelopesForB.length, 1);

    // Scenario 3: UserB decrypts envelope using UserB's identity & prekeys, then downloads & decrypts image
    const bPayload = await managerB.decryptEnvelopes(
      userAId,
      pairwise.senderDeviceId,
      envelopesForB,
      msgId
    );
    assert.equal(bPayload.kind, 'media');
    assert.equal(bPayload.media.fileName, 'vacation_photo.png');
    assert.equal(classifyAttachment(bPayload.media.mimeType, bPayload.media.fileName).isImage, true);

    assert.equal(
      resolveImagePreviewSourceMode({
        rawUrl: `/messages/attachments/${uploadedId}`,
        resolvedUrl: `http://10.0.2.2:8000/api/messages/attachments/${uploadedId}`,
        hasE2eeMedia: true,
        preloadedLocalUri: null,
      }),
      'e2ee'
    );

    const bDecryptedFile = await ensureAttachmentLocalFile({
      attachment: {
        id: uploadedId,
        fileName: bPayload.media.fileName,
        mimeType: bPayload.media.mimeType,
        byteSize: bPayload.media.byteSize,
        url: `/messages/attachments/${uploadedId}`,
      },
      e2eeMedia: bPayload.media,
    });
    assert.equal(bDecryptedFile.targetMime, 'image/png');
    assert.deepEqual(virtualDisk.get(bDecryptedFile.fileUri), originalImageBytes);
  });

  it('4: Missing or corrupted recipient envelope or tampered ciphertext fails safely', async () => {
    virtualDisk.clear();
    serverAttachments.clear();
    registerApiTokenGetter(() => 'token-user-b');

    const userAId = '33333333-3333-4333-8333-333333333333';
    const userBId = '44444444-4444-4444-8444-444444444444';
    const backend = createInMemoryDeviceBackend();
    const managerA = new MobileE2eeManager(userAId, {
      store: new CallinkMobileSignalStore(userAId, new MemoryKeyValueAdapter()),
      api: backend.apiForUser(userAId),
    });
    const managerB = new MobileE2eeManager(userBId, {
      store: new CallinkMobileSignalStore(userBId, new MemoryKeyValueAdapter()),
      api: backend.apiForUser(userBId),
    });
    await managerA.ensureInitialized();
    await managerB.ensureInitialized();

    const imageBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const enc = await encryptMediaBytes(imageBytes);
    const descriptor = {
      keyBase64: enc.keyBase64,
      ivBase64: enc.ivBase64,
      sha256Base64: enc.sha256Base64,
      fileName: 'fail-safe.jpg',
      mimeType: 'image/jpeg',
      byteSize: imageBytes.byteLength,
    };
    const pairwise = await managerA.encryptPairwiseMedia([userBId], descriptor);

    // Missing UserB envelope fails safely
    await assert.rejects(
      () =>
        managerB.decryptEnvelopes(
          userAId,
          pairwise.senderDeviceId,
          pairwise.envelopes.filter((e) => e.recipientUserId === userAId),
          'msg-missing-env'
        ),
      /No encrypted envelope addressed to this device/
    );

    // Corrupted recipient envelope body fails safely
    const bEnv = pairwise.envelopes.find((e) => e.recipientUserId === userBId);
    const corruptedBody =
      (bEnv.body.startsWith('A') ? 'B' : 'A') + bEnv.body.slice(1);
    await assert.rejects(() =>
      managerB.decryptEnvelopes(
        userAId,
        pairwise.senderDeviceId,
        [{ ...bEnv, body: corruptedBody }],
        'msg-bad-env'
      )
    );

    // Tampered server ciphertext fails SHA-256 verification and leaves no plaintext cache file
    const tamperedUrl = 'http://10.0.2.2:8000/api/messages/attachments/att-tampered';
    const tamperedCipher = new Uint8Array(enc.ciphertext);
    tamperedCipher[0] ^= 0xff;
    serverAttachments.set(tamperedUrl, { bytes: tamperedCipher, failNextDownload: null });

    await assert.rejects(
      () =>
        ensureAttachmentLocalFile({
          attachment: {
            id: 'att-tampered',
            fileName: descriptor.fileName,
            mimeType: descriptor.mimeType,
            byteSize: descriptor.byteSize,
            url: '/messages/attachments/att-tampered',
          },
          e2eeMedia: descriptor,
        }),
      /SHA-256 mismatch/
    );
    assert.equal(getCachedAttachmentUriSync('att-tampered', descriptor.fileName, true), null);

    // Wrong AES-GCM key (with SHA-256 check omitted) fails authentication safely
    await assert.rejects(() =>
      decryptMediaBytes(
        enc.ciphertext,
        Buffer.from(crypto.randomBytes(32)).toString('base64'),
        descriptor.ivBase64
      )
    );
  });

  it('5: Message reload, pagination, and socket updates preserve recipient E2EE metadata', () => {
    const clientMsgId = '55555555-5555-4555-8555-555555555555';
    const mediaDescriptor = {
      keyBase64: 'key==',
      ivBase64: 'iv==',
      sha256Base64: 'sha==',
      fileName: 'secret-photo.jpg',
      mimeType: 'image/jpeg',
      byteSize: 4096,
    };

    // Initial decrypted socket arrival (captionless encrypted image)
    const decryptedSocketMsg = {
      ...makeMessageRecord({
        id: 'msg-500',
        senderId: 'user-a',
        senderDeviceId: 1,
        encryptedEnvelopes: [{ recipientUserId: 'user-b', recipientDeviceId: 2, type: 3, body: 'abc' }],
        attachmentId: 'att-500',
        rawFileName: 'secret-photo.jpg.enc',
        clientMessageId: clientMsgId,
      }),
      content: '',
      e2eeMedia: mediaDescriptor,
      attachment: {
        id: 'att-500',
        fileName: 'secret-photo.jpg',
        mimeType: 'image/jpeg',
        byteSize: 4096,
        url: '/messages/attachments/att-500',
      },
      decryptionError: null,
    };

    // Simulate reload / pagination merge carrying raw .enc attachment & timed-out re-decrypt
    const reloadRawItem = {
      ...makeMessageRecord({
        id: 'msg-500',
        senderId: 'user-a',
        senderDeviceId: 1,
        encryptedEnvelopes: [{ recipientUserId: 'user-b', recipientDeviceId: 2, type: 3, body: 'abc' }],
        attachmentId: 'att-500',
        rawFileName: 'secret-photo.jpg.enc',
        clientMessageId: clientMsgId,
      }),
      status: 'read',
      decryptionError: 'Decryption timed out. It will retry automatically.',
      e2eeMedia: undefined,
    };

    const mergedDirect = mergeEncryptedMessageRecord(decryptedSocketMsg, reloadRawItem);
    assert.equal(mergedDirect.decryptionError, null);
    assert.equal(mergedDirect.status, 'read');
    assert.equal(mergedDirect.e2eeMedia?.fileName, 'secret-photo.jpg');
    assert.equal(mergedDirect.attachment?.mimeType, 'image/jpeg');

    // Pagination merge across list preserves earlier decrypted image + appends new item
    const olderPage = mergeMessages([decryptedSocketMsg], [
      reloadRawItem,
      {
        ...makeMessageRecord({
          id: 'msg-499',
          senderId: 'user-a',
          senderDeviceId: 1,
          encryptedEnvelopes: [],
          attachmentId: 'att-499',
          rawFileName: 'older.jpg',
          clientMessageId: '66666666-6666-4666-8666-666666666666',
        }),
        createdAt: '2026-12-17T07:55:00.000Z',
        e2eeMedia: mediaDescriptor,
      },
    ]);
    assert.equal(olderPage.length, 2);
    assert.equal(olderPage[1].e2eeMedia?.sha256Base64, 'sha==');
    assert.equal(olderPage[1].attachment?.fileName, 'secret-photo.jpg');
  });

  it('6: Retry genuinely recovers after transient download failure and corrupt local cache', async () => {
    virtualDisk.clear();
    serverAttachments.clear();
    registerApiTokenGetter(() => 'token-user-b');

    const originalBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...crypto.randomBytes(512)]);
    const enc = await encryptMediaBytes(originalBytes);
    const descriptor = {
      keyBase64: enc.keyBase64,
      ivBase64: enc.ivBase64,
      sha256Base64: enc.sha256Base64,
      fileName: 'retry_photo.png',
      mimeType: 'image/png',
      byteSize: originalBytes.byteLength,
    };

    const rawUrl = '/messages/attachments/att-retry';
    const fullUrl = `http://10.0.2.2:8000/api${rawUrl}`;
    serverAttachments.set(fullUrl, {
      bytes: enc.ciphertext,
      failNextDownload: new Error('UnableToDownloadException: response has status: 502'),
    });

    const att = {
      id: 'att-retry',
      fileName: descriptor.fileName,
      mimeType: descriptor.mimeType,
      byteSize: descriptor.byteSize,
      url: rawUrl,
    };

    // First attempt fails with transient 502
    await assert.rejects(
      () => ensureAttachmentLocalFile({ attachment: att, e2eeMedia: descriptor }),
      /502/
    );

    // Retry with forceRefresh=true genuinely recovers and writes plaintext image
    const recovered = await ensureAttachmentLocalFile({
      attachment: att,
      e2eeMedia: descriptor,
      forceRefresh: true,
    });
    assert.deepEqual(virtualDisk.get(recovered.fileUri), originalBytes);

    // Simulate corrupt local cache file on disk -> invalidateCachedAttachment + forceRefresh restores valid image
    virtualDisk.set(recovered.fileUri, new Uint8Array([0, 1, 2, 3]));
    invalidateCachedAttachment('att-retry', descriptor.fileName, true);
    assert.equal(getCachedAttachmentUriSync('att-retry', descriptor.fileName, true), null);

    const refreshed = await ensureAttachmentLocalFile({
      attachment: att,
      e2eeMedia: descriptor,
      forceRefresh: true,
    });
    assert.deepEqual(virtualDisk.get(refreshed.fileUri), originalBytes);
  });
});
