import assert from 'node:assert/strict';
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

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const targetBase = path.join(srcRoot, specifier.slice(2));
      for (const ext of ['.ts', '.tsx', '.js', '.mjs']) {
        const candidate = `${targetBase}${ext}`;
        if (fs.existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    if (specifier === 'expo-secure-store') {
      return { url: 'virtual:expo-secure-store', shortCircuit: true };
    }
    if (specifier === 'expo-device') {
      return { url: 'virtual:expo-device', shortCircuit: true };
    }
    if (specifier === 'expo-crypto') {
      return { url: 'virtual:expo-crypto', shortCircuit: true };
    }
    if (specifier === 'expo-constants') {
      return { url: 'virtual:expo-constants', shortCircuit: true };
    }
    if (specifier === 'react-native') {
      return { url: 'virtual:react-native', shortCircuit: true };
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL?.startsWith('file://')
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const base = path.resolve(parentDir, specifier);
      if (!fs.existsSync(base)) {
        for (const ext of ['.ts', '.tsx', '.js', '.mjs']) {
          if (fs.existsSync(`${base}${ext}`)) {
            return { url: pathToFileURL(`${base}${ext}`).href, shortCircuit: true };
          }
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'virtual:expo-secure-store') {
      return {
        format: 'module',
        source: `
          export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 0;
          export async function getItemAsync() { return null; }
          export async function setItemAsync() {}
          export async function deleteItemAsync() {}
        `,
        shortCircuit: true,
      };
    }
    if (url === 'virtual:expo-device') {
      return {
        format: 'module',
        source: `export const deviceName = 'TestPhone'; export const modelName = 'TestPhone';`,
        shortCircuit: true,
      };
    }
    if (url === 'virtual:expo-crypto') {
      return {
        format: 'module',
        source: `
          import crypto from 'node:crypto';
          export function getRandomValues(arr) { return crypto.webcrypto.getRandomValues(arr); }
        `,
        shortCircuit: true,
      };
    }
    if (url === 'virtual:expo-constants') {
      return {
        format: 'module',
        source: `export default { expoConfig: { hostUri: '127.0.0.1:8081' } };`,
        shortCircuit: true,
      };
    }
    if (url === 'virtual:react-native') {
      return {
        format: 'module',
        source: `export const Platform = { OS: 'android' };`,
        shortCircuit: true,
      };
    }
    if (url.startsWith('file://') && (url.endsWith('.ts') || url.endsWith('.tsx'))) {
      const source = fs.readFileSync(fileURLToPath(url), 'utf8');
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
        fileName: fileURLToPath(url),
      });
      return {
        format: 'module',
        source: transpiled.outputText,
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

if (!globalThis.crypto) {
  globalThis.crypto = crypto.webcrypto;
}

const { MobileE2eeManager } = await import('../src/services/e2ee/e2ee-manager.ts');
const { CallinkMobileSignalStore, MemoryKeyValueAdapter } = await import(
  '../src/services/e2ee/signal-store.ts'
);

function createInMemoryBackend() {
  const devices = new Map();
  const messages = [];

  const getDevicesMap = (userId) => {
    if (!devices.has(userId)) devices.set(userId, new Map());
    return devices.get(userId);
  };

  const apiForUser = (userId) => ({
    registerDevice: async (input) => {
      const userMap = getDevicesMap(userId);
      const existing = userMap.get(input.deviceId);
      const hasPrimary = Array.from(userMap.values()).some(
        (d) => !d.isRevoked && d.isPrimary
      );
      const isPrimary = existing?.isPrimary ?? !hasPrimary;
      const preKeys = existing ? existing.preKeys : [];
      for (const pk of input.oneTimePreKeys) {
        if (!preKeys.some((p) => p.keyId === pk.keyId)) {
          preKeys.push({ ...pk, consumed: false });
        }
      }
      userMap.set(input.deviceId, {
        userId,
        deviceId: input.deviceId,
        deviceName: input.deviceName || 'QMeet Mobile',
        registrationId: input.registrationId,
        identityKey: input.identityKey,
        signedPreKey: input.signedPreKey,
        preKeys,
        isPrimary,
        isRevoked: false,
      });
      return {
        id: `${userId}-${input.deviceId}`,
        userId,
        deviceId: input.deviceId,
        deviceName: input.deviceName || 'QMeet Mobile',
        registrationId: input.registrationId,
        identityKey: input.identityKey,
        signedPreKeyId: input.signedPreKey.keyId,
        availablePreKeys: preKeys.filter((p) => !p.consumed).length,
        isPrimary,
        isRevoked: false,
        revokedAt: null,
        createdAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
      };
    },
    listDevices: async () =>
      Array.from(getDevicesMap(userId).values()).map((d) => ({
        id: `${userId}-${d.deviceId}`,
        userId,
        deviceId: d.deviceId,
        deviceName: d.deviceName,
        registrationId: d.registrationId,
        identityKey: d.identityKey,
        signedPreKeyId: d.signedPreKey.keyId,
        availablePreKeys: d.preKeys.filter((p) => !p.consumed).length,
        isRevoked: d.isRevoked,
        revokedAt: null,
        createdAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
      })),
    replenishPreKeys: async (deviceId, input) => {
      const dev = getDevicesMap(userId).get(deviceId);
      for (const pk of input.oneTimePreKeys) {
        if (!dev.preKeys.some((p) => p.keyId === pk.keyId)) {
          dev.preKeys.push({ ...pk, consumed: false });
        }
      }
      return { availablePreKeys: dev.preKeys.filter((p) => !p.consumed).length };
    },
    revokeDevice: async (deviceId) => {
      const dev = getDevicesMap(userId).get(deviceId);
      if (dev) dev.isRevoked = true;
      return { deviceId, revokedAt: new Date().toISOString() };
    },
    getUserPreKeyBundles: async (targetUserId, specificDeviceId, consume = true) => {
      const targetMap = getDevicesMap(targetUserId);
      const list = Array.from(targetMap.values()).filter(
        (d) =>
          !d.isRevoked &&
          (specificDeviceId ? d.deviceId === specificDeviceId : d.isPrimary)
      );
      return list.map((d) => {
        let oneTimePreKey = null;
        if (consume) {
          const pk = d.preKeys.find((p) => !p.consumed);
          if (pk) {
            pk.consumed = true;
            oneTimePreKey = { keyId: pk.keyId, publicKey: pk.publicKey };
          }
        }
        return {
          userId: d.userId,
          deviceId: d.deviceId,
          isPrimary: d.isPrimary,
          registrationId: d.registrationId,
          identityKey: d.identityKey,
          signedPreKey: d.signedPreKey,
          oneTimePreKey,
        };
      });
    },
  });

  const sendMessage = (convId, senderId, senderDeviceId, encryptedEnvelopes) => {
    const msg = {
      id: `msg-${messages.length + 1}`,
      conversationId: convId,
      senderId,
      senderDeviceId,
      isEncrypted: true,
      encryptionVersion: 1,
      content: '[Encrypted message]',
      encryptedEnvelopes,
    };
    messages.push(msg);
    return msg;
  };

  // Mirrors backend getConversationMessages: returns only envelopes where recipientUserId === userId
  const getMessagesForUser = (convId, recipientUserId) =>
    messages
      .filter((m) => m.conversationId === convId)
      .map((m) => ({
        ...m,
        encryptedEnvelopes: m.encryptedEnvelopes.filter(
          (e) => e.recipientUserId === recipientUserId
        ),
      }));

  return { apiForUser, sendMessage, getMessagesForUser };
}

describe('E2EE Strict Device-Level Message Isolation', () => {
  it('1-8: Phone 1 outgoing message to User B cannot be decrypted by Phone 2 (same TF account), even across restart/retry, while Phone 2 can send/receive independently', async () => {
    const tfUserId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const userBId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const convId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const backend = createInMemoryBackend();

    const kvPhone1 = new MemoryKeyValueAdapter();
    const kvPhone2 = new MemoryKeyValueAdapter();
    const kvUserB = new MemoryKeyValueAdapter();

    const phone1 = new MobileE2eeManager(tfUserId, {
      store: new CallinkMobileSignalStore(tfUserId, kvPhone1),
      api: backend.apiForUser(tfUserId),
    });
    const phone2 = new MobileE2eeManager(tfUserId, {
      store: new CallinkMobileSignalStore(tfUserId, kvPhone2),
      api: backend.apiForUser(tfUserId),
    });
    const userB = new MobileE2eeManager(userBId, {
      store: new CallinkMobileSignalStore(userBId, kvUserB),
      api: backend.apiForUser(userBId),
    });

    const phone1DeviceId = await phone1.ensureInitialized();
    const phone2DeviceId = await phone2.ensureInitialized();
    const userBDeviceId = await userB.ensureInitialized();
    assert.notEqual(phone1DeviceId, phone2DeviceId);

    // 1. Phone 1 sends a message to User B
    const enc1 = await phone1.encryptPairwiseText([userBId], 'Secret from Phone 1');
    assert.equal(enc1.senderDeviceId, phone1DeviceId);

    // Strictly 2 envelopes: Phone 1 self-envelope and User B's targeted device envelope.
    // Phone 2 must NOT be in the envelopes list.
    assert.equal(
      enc1.envelopes.some(
        (e) => e.recipientUserId === tfUserId && e.recipientDeviceId === phone2DeviceId
      ),
      false,
      'Phone 2 must never receive an envelope for Phone 1 outgoing message'
    );
    assert.equal(enc1.envelopes.length, 2);

    const msg1 = backend.sendMessage(convId, tfUserId, enc1.senderDeviceId, enc1.envelopes);

    // 2. Phone 1 displays its own outgoing message (cache + self-envelope after restart)
    await phone1.cachePlaintext(msg1.id, {
      kind: 'text',
      text: 'Secret from Phone 1',
      replyToId: null,
      sentAt: new Date().toISOString(),
    });
    const phone1Restarted = new MobileE2eeManager(tfUserId, {
      store: new CallinkMobileSignalStore(tfUserId, kvPhone1),
      api: backend.apiForUser(tfUserId),
    });
    await phone1Restarted.ensureInitialized();
    const tfSyncedMsgsOnPhone1 = backend.getMessagesForUser(convId, tfUserId);
    const decPhone1 = await phone1Restarted.decryptEnvelopes(
      tfSyncedMsgsOnPhone1[0].senderId,
      tfSyncedMsgsOnPhone1[0].senderDeviceId,
      tfSyncedMsgsOnPhone1[0].encryptedEnvelopes,
      tfSyncedMsgsOnPhone1[0].id
    );
    assert.equal(decPhone1.text, 'Secret from Phone 1');

    // 3. User B's targeted device decrypts it
    const bSyncedMsgs = backend.getMessagesForUser(convId, userBId);
    assert.equal(bSyncedMsgs[0].encryptedEnvelopes[0].recipientDeviceId, userBDeviceId);
    const decUserB = await userB.decryptEnvelopes(
      bSyncedMsgs[0].senderId,
      bSyncedMsgs[0].senderDeviceId,
      bSyncedMsgs[0].encryptedEnvelopes,
      bSyncedMsgs[0].id
    );
    assert.equal(decUserB.text, 'Secret from Phone 1');

    // 4. Phone 2 (same TF account) CANNOT decrypt Phone 1's outgoing message
    const tfSyncedMsgsOnPhone2 = backend.getMessagesForUser(convId, tfUserId);
    await assert.rejects(
      () =>
        phone2.decryptEnvelopes(
          tfSyncedMsgsOnPhone2[0].senderId,
          tfSyncedMsgsOnPhone2[0].senderDeviceId,
          tfSyncedMsgsOnPhone2[0].encryptedEnvelopes,
          tfSyncedMsgsOnPhone2[0].id
        ),
      /No encrypted envelope addressed to this device/
    );

    // 5. Phone 2 CANNOT recover plaintext after app restart
    const phone2Restarted = new MobileE2eeManager(tfUserId, {
      store: new CallinkMobileSignalStore(tfUserId, kvPhone2),
      api: backend.apiForUser(tfUserId),
    });
    await phone2Restarted.ensureInitialized();
    await assert.rejects(
      () =>
        phone2Restarted.decryptEnvelopes(
          tfSyncedMsgsOnPhone2[0].senderId,
          tfSyncedMsgsOnPhone2[0].senderDeviceId,
          tfSyncedMsgsOnPhone2[0].encryptedEnvelopes,
          tfSyncedMsgsOnPhone2[0].id
        ),
      /No encrypted envelope addressed to this device/
    );

    // 6. Phone 2 CANNOT recover plaintext through retry or synchronization,
    // even if Phone 1's self-envelope is passed directly
    const phone1SelfEnvelopeOnly = msg1.encryptedEnvelopes.filter(
      (e) => e.recipientUserId === tfUserId
    );
    await assert.rejects(
      () =>
        phone2Restarted.decryptEnvelopes(
          msg1.senderId,
          msg1.senderDeviceId,
          phone1SelfEnvelopeOnly,
          msg1.id
        ),
      /No encrypted envelope addressed to this device/
    );

    // 7. Phone 2 can still send and receive its own independently encrypted messages
    const encFromPhone2 = await phone2Restarted.encryptPairwiseText(
      [userBId],
      'Independent message from Phone 2'
    );
    assert.equal(encFromPhone2.senderDeviceId, phone2DeviceId);
    assert.equal(
      encFromPhone2.envelopes.some(
        (e) => e.recipientUserId === tfUserId && e.recipientDeviceId === phone1DeviceId
      ),
      false,
      'Phone 1 must not receive an envelope for Phone 2 outgoing message'
    );
    const msg2 = backend.sendMessage(
      convId,
      tfUserId,
      encFromPhone2.senderDeviceId,
      encFromPhone2.envelopes
    );

    // User B decrypts Phone 2's message
    const decBFromPhone2 = await userB.decryptEnvelopes(
      msg2.senderId,
      msg2.senderDeviceId,
      msg2.encryptedEnvelopes.filter((e) => e.recipientUserId === userBId),
      msg2.id
    );
    assert.equal(decBFromPhone2.text, 'Independent message from Phone 2');

    // Phone 1 cannot decrypt Phone 2's outgoing message
    await assert.rejects(
      () =>
        phone1Restarted.decryptEnvelopes(
          msg2.senderId,
          msg2.senderDeviceId,
          msg2.encryptedEnvelopes.filter((e) => e.recipientUserId === tfUserId),
          msg2.id
        ),
      /No encrypted envelope addressed to this device/
    );

    // User B replies to TF account -> ONLY Phone 1 (primary) receives a Signal envelope; Phone 2 must fail
    const encReply = await userB.encryptPairwiseText([tfUserId], 'Reply from User B');
    const msgReply = backend.sendMessage(
      convId,
      userBId,
      encReply.senderDeviceId,
      encReply.envelopes
    );
    const decReplyPhone1 = await phone1Restarted.decryptEnvelopes(
      msgReply.senderId,
      msgReply.senderDeviceId,
      msgReply.encryptedEnvelopes.filter((e) => e.recipientUserId === tfUserId),
      msgReply.id
    );
    assert.equal(decReplyPhone1.text, 'Reply from User B');
    await assert.rejects(
      () =>
        phone2Restarted.decryptEnvelopes(
          msgReply.senderId,
          msgReply.senderDeviceId,
          msgReply.encryptedEnvelopes.filter((e) => e.recipientUserId === tfUserId),
          msgReply.id
        ),
      /No encrypted envelope addressed to this device/
    );
  });

  it('8: Group messages also isolate sender devices so Phone 2 cannot decrypt Phone 1 outgoing group messages', async () => {
    const tfUserId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const userBId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const groupConvId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const backend = createInMemoryBackend();

    const phone1 = new MobileE2eeManager(tfUserId, {
      store: new CallinkMobileSignalStore(tfUserId, new MemoryKeyValueAdapter()),
      api: backend.apiForUser(tfUserId),
    });
    const phone2 = new MobileE2eeManager(tfUserId, {
      store: new CallinkMobileSignalStore(tfUserId, new MemoryKeyValueAdapter()),
      api: backend.apiForUser(tfUserId),
    });
    const userB = new MobileE2eeManager(userBId, {
      store: new CallinkMobileSignalStore(userBId, new MemoryKeyValueAdapter()),
      api: backend.apiForUser(userBId),
    });

    const phone1DeviceId = await phone1.ensureInitialized();
    const phone2DeviceId = await phone2.ensureInitialized();
    await userB.ensureInitialized();

    const groupEnc = await phone1.encryptGroupText(
      groupConvId,
      [userBId],
      'Group secret from Phone 1'
    );
    assert.equal(
      groupEnc.envelopes.some(
        (e) => e.recipientUserId === tfUserId && e.recipientDeviceId === phone2DeviceId
      ),
      false
    );
    assert.equal(
      groupEnc.distributionEnvelopes?.some(
        (e) => e.recipientUserId === tfUserId && e.recipientDeviceId === phone2DeviceId
      ),
      false
    );

    // User B processes distribution and decrypts group message
    await userB.decryptEnvelopes(
      tfUserId,
      phone1DeviceId,
      groupEnc.distributionEnvelopes.filter((e) => e.recipientUserId === userBId),
      'dist-1'
    );
    const decB = await userB.decryptEnvelopes(
      tfUserId,
      phone1DeviceId,
      groupEnc.envelopes.filter((e) => e.recipientUserId === userBId),
      'grp-1'
    );
    assert.equal(decB.text, 'Group secret from Phone 1');

    // Phone 2 must fail to decrypt both the distribution and the group message
    await assert.rejects(
      () =>
        phone2.decryptEnvelopes(
          tfUserId,
          phone1DeviceId,
          groupEnc.envelopes.filter((e) => e.recipientUserId === tfUserId),
          'grp-1'
        ),
      /No encrypted envelope addressed to this device/
    );
  });

  it('isolates E2EE voice messages per recipientDeviceId, including after app restart and cache reload', async () => {
    const backend = createInMemoryBackend();
    const userAId = 'user-a-voice';
    const userBId = 'user-b-voice';

    const userAKv = new MemoryKeyValueAdapter();
    const phone1Kv = new MemoryKeyValueAdapter();
    const phone2Kv = new MemoryKeyValueAdapter();

    const userA = new MobileE2eeManager(userAId, {
      store: new CallinkMobileSignalStore(userAId, userAKv),
      api: backend.apiForUser(userAId),
    });
    const phone1 = new MobileE2eeManager(userBId, {
      store: new CallinkMobileSignalStore(userBId, phone1Kv),
      api: backend.apiForUser(userBId),
    });
    const phone2 = new MobileE2eeManager(userBId, {
      store: new CallinkMobileSignalStore(userBId, phone2Kv),
      api: backend.apiForUser(userBId),
    });

    const userADeviceId = await userA.ensureInitialized();
    const phone1DeviceId = await phone1.ensureInitialized();

    // User A encrypts a voice attachment + wraps its key ONLY for User B's Phone 1 (Phone 2 not registered yet)
    const plainVoiceBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const keyBytes = new Uint8Array(32).fill(9);
    const iv = new Uint8Array(12).fill(3);
    const { gcm } = await import('@noble/ciphers/aes.js');
    const ciphertext = gcm(keyBytes, iv).encrypt(plainVoiceBytes);
    const voiceMedia = {
      keyBase64: Buffer.from(keyBytes).toString('base64'),
      ivBase64: Buffer.from(iv).toString('base64'),
      sha256Base64: Buffer.from(new Uint8Array(32).fill(1)).toString('base64'),
      fileName: 'voice-message.m4a',
      mimeType: 'audio/mp4',
      byteSize: plainVoiceBytes.byteLength,
      durationMs: 2400,
      isVoice: true,
    };

    const encVoice = await userA.encryptPairwiseMedia([userBId], voiceMedia);
    const phone1Envelopes = encVoice.envelopes.filter(
      (e) => e.recipientUserId === userBId
    );
    assert.equal(phone1Envelopes.length, 1);
    assert.equal(phone1Envelopes[0].recipientDeviceId, phone1DeviceId);

    // Phone 2 registers later on the same User B account
    const phone2DeviceId = await phone2.ensureInitialized();
    assert.notEqual(phone2DeviceId, phone1DeviceId);

    // Phone 1 (targeted device) decrypts the voice key descriptor and ciphertext
    const decPhone1 = await phone1.decryptEnvelopes(
      userAId,
      userADeviceId,
      phone1Envelopes,
      'voice-msg-1'
    );
    assert.equal(decPhone1.kind, 'media');
    assert.equal(decPhone1.media.isVoice, true);
    assert.equal(decPhone1.media.durationMs, 2400);
    const decryptedAudio = gcm(
      new Uint8Array(Buffer.from(decPhone1.media.keyBase64, 'base64')),
      new Uint8Array(Buffer.from(decPhone1.media.ivBase64, 'base64'))
    ).decrypt(ciphertext);
    assert.deepEqual(decryptedAudio, plainVoiceBytes);

    // Phone 2 MUST fail to decrypt the voice envelope or obtain the key
    await assert.rejects(
      () =>
        phone2.decryptEnvelopes(
          userAId,
          userADeviceId,
          phone1Envelopes,
          'voice-msg-1'
        ),
      /No encrypted envelope addressed to this device/
    );

    // Simulate app restart & cache reload on Phone 2 (new manager over same persisted KV store)
    const phone2Restarted = new MobileE2eeManager(userBId, {
      store: new CallinkMobileSignalStore(userBId, phone2Kv),
      api: backend.apiForUser(userBId),
    });
    await phone2Restarted.ensureInitialized();
    await assert.rejects(
      () =>
        phone2Restarted.decryptEnvelopes(
          userAId,
          userADeviceId,
          phone1Envelopes,
          'voice-msg-1'
        ),
      /No encrypted envelope addressed to this device/
    );
  });

  it('encrypts incoming text/media/voice exclusively for User B primary Phone 1 even when Phone 2 and Phone 3 are already registered', async () => {
    const backend = createInMemoryBackend();
    const userAId = 'user-a-strict';
    const userBId = 'user-b-strict';

    const userAKv = new MemoryKeyValueAdapter();
    const phone1Kv = new MemoryKeyValueAdapter();
    const phone2Kv = new MemoryKeyValueAdapter();
    const phone3Kv = new MemoryKeyValueAdapter();

    const userA = new MobileE2eeManager(userAId, {
      store: new CallinkMobileSignalStore(userAId, userAKv),
      api: backend.apiForUser(userAId),
    });
    const phone1 = new MobileE2eeManager(userBId, {
      store: new CallinkMobileSignalStore(userBId, phone1Kv),
      api: backend.apiForUser(userBId),
    });
    const phone2 = new MobileE2eeManager(userBId, {
      store: new CallinkMobileSignalStore(userBId, phone2Kv),
      api: backend.apiForUser(userBId),
    });
    const phone3 = new MobileE2eeManager(userBId, {
      store: new CallinkMobileSignalStore(userBId, phone3Kv),
      api: backend.apiForUser(userBId),
    });

    const userADeviceId = await userA.ensureInitialized();
    const phone1DeviceId = await phone1.ensureInitialized();
    const phone2DeviceId = await phone2.ensureInitialized();
    const phone3DeviceId = await phone3.ensureInitialized();

    const encText = await userA.encryptPairwiseText([userBId], 'Only for Phone 1');
    const recipientEnvs = encText.envelopes.filter((e) => e.recipientUserId === userBId);
    assert.equal(recipientEnvs.length, 1);
    assert.equal(recipientEnvs[0].recipientDeviceId, phone1DeviceId);

    const decPhone1 = await phone1.decryptEnvelopes(
      userAId,
      userADeviceId,
      recipientEnvs,
      'strict-1'
    );
    assert.equal(decPhone1.text, 'Only for Phone 1');

    for (const [label, mgr] of [
      ['Phone 2', phone2],
      ['Phone 3', phone3],
    ]) {
      await assert.rejects(
        () => mgr.decryptEnvelopes(userAId, userADeviceId, recipientEnvs, 'strict-1'),
        /No encrypted envelope addressed to this device/,
        `${label} must not decrypt Phone 1's message`
      );
    }

    // Secondary Phone 2 can still send independently to User A
    const fromPhone2 = await phone2.encryptPairwiseText([userAId], 'Reply from Phone 2');
    assert.equal(fromPhone2.senderDeviceId, phone2DeviceId);
    assert.notEqual(phone2DeviceId, phone3DeviceId);
    const decAtA = await userA.decryptEnvelopes(
      userBId,
      phone2DeviceId,
      fromPhone2.envelopes.filter((e) => e.recipientUserId === userAId),
      'strict-2'
    );
    assert.equal(decAtA.text, 'Reply from Phone 2');
  });
});
