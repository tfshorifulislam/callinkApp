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
  const conversations = new Map();
  const messages = [];

  const getDevicesMap = (userId) => {
    if (!devices.has(userId)) devices.set(userId, new Map());
    return devices.get(userId);
  };

  const apiForUser = (userId) => ({
    registerDevice: async (input) => {
      const userMap = getDevicesMap(userId);
      const existing = userMap.get(input.deviceId);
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
        (d) => !d.isRevoked && (!specificDeviceId || d.deviceId === specificDeviceId)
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
          registrationId: d.registrationId,
          identityKey: d.identityKey,
          signedPreKey: d.signedPreKey,
          oneTimePreKey,
        };
      });
    },
  });

  const createPendingConversation = (convId, initiatorId, recipientId) => {
    conversations.set(convId, {
      id: convId,
      requestStatus: 'pending',
      requestInitiatorId: initiatorId,
      participants: [initiatorId, recipientId],
    });
  };

  const acceptRequest = (convId) => {
    const conv = conversations.get(convId);
    if (conv) conv.requestStatus = 'accepted';
    return conv;
  };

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

  const getMessagesForUser = (convId, recipientUserId) =>
    messages
      .filter((m) => m.conversationId === convId)
      .map((m) => ({
        ...m,
        encryptedEnvelopes: m.encryptedEnvelopes.filter(
          (e) => e.recipientUserId === recipientUserId
        ),
      }));

  return {
    devices,
    apiForUser,
    createPendingConversation,
    acceptRequest,
    sendMessage,
    getMessagesForUser,
  };
}

describe('E2EE Pending Message Request Regression Tests', () => {
  it('1-5: UserA sends first E2EE message, UserB restarts & decrypts while pending, accepts without duplication, and subsequent messages decrypt', async () => {
    const userAId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const userBId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const convId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const backend = createInMemoryBackend();
    backend.createPendingConversation(convId, userAId, userBId);

    const kvA = new MemoryKeyValueAdapter();
    const kvB = new MemoryKeyValueAdapter();
    const managerA = new MobileE2eeManager(userAId, {
      store: new CallinkMobileSignalStore(userAId, kvA),
      api: backend.apiForUser(userAId),
    });
    const managerBInitial = new MobileE2eeManager(userBId, {
      store: new CallinkMobileSignalStore(userBId, kvB),
      api: backend.apiForUser(userBId),
    });

    await managerA.ensureInitialized();
    const deviceBId = await managerBInitial.ensureInitialized();

    // 1. UserA sends the first encrypted message while request is pending
    const enc1 = await managerA.encryptPairwiseText([userBId], 'Hello UserB! Pending request.');
    assert.equal(
      enc1.envelopes.find((e) => e.recipientUserId === userBId)?.type,
      3,
      'First message to recipient should be a PreKeyWhisperMessage (type 3)'
    );
    const msg1 = backend.sendMessage(convId, userAId, enc1.senderDeviceId, enc1.envelopes);

    // 2. Simulate UserB cold-restarting the app before opening the pending message request.
    // Signed prekey must NOT be overwritten on re-initialization.
    const managerBRestarted = new MobileE2eeManager(userBId, {
      store: new CallinkMobileSignalStore(userBId, kvB),
      api: backend.apiForUser(userBId),
    });
    const deviceBIdAfterRestart = await managerBRestarted.ensureInitialized();
    assert.equal(deviceBIdAfterRestart, deviceBId);

    // 3. UserB fetches pending messages and decrypts WITHOUT accepting the request
    const pendingMsgs = backend.getMessagesForUser(convId, userBId);
    assert.equal(pendingMsgs.length, 1);
    const dec1 = await managerBRestarted.decryptEnvelopes(
      pendingMsgs[0].senderId,
      pendingMsgs[0].senderDeviceId,
      pendingMsgs[0].encryptedEnvelopes,
      pendingMsgs[0].id
    );
    assert.equal(dec1.kind, 'text');
    assert.equal(dec1.text, 'Hello UserB! Pending request.');

    // 4. UserB accepts the request; re-reading/re-decrypting msg1 uses cached plaintext
    // without re-processing the PreKeyWhisperMessage or duplicating state
    const accepted = backend.acceptRequest(convId);
    assert.equal(accepted.requestStatus, 'accepted');
    const dec1AfterAccept = await managerBRestarted.decryptEnvelopes(
      msg1.senderId,
      msg1.senderDeviceId,
      pendingMsgs[0].encryptedEnvelopes,
      msg1.id
    );
    assert.equal(dec1AfterAccept.text, 'Hello UserB! Pending request.');

    // 5. Subsequent messages in both directions decrypt normally
    const encReply = await managerBRestarted.encryptPairwiseText([userAId], 'Accepted! Hi UserA.');
    const msg2 = backend.sendMessage(convId, userBId, encReply.senderDeviceId, encReply.envelopes);
    const decReply = await managerA.decryptEnvelopes(
      msg2.senderId,
      msg2.senderDeviceId,
      msg2.encryptedEnvelopes.filter((e) => e.recipientUserId === userAId),
      msg2.id
    );
    assert.equal(decReply.text, 'Accepted! Hi UserA.');

    const enc3 = await managerA.encryptPairwiseText([userBId], 'Follow-up after accept.');
    const msg3 = backend.sendMessage(convId, userAId, enc3.senderDeviceId, enc3.envelopes);
    const dec3 = await managerBRestarted.decryptEnvelopes(
      msg3.senderId,
      msg3.senderDeviceId,
      msg3.encryptedEnvelopes.filter((e) => e.recipientUserId === userBId),
      msg3.id
    );
    assert.equal(dec3.text, 'Follow-up after accept.');
  });

  it('6: Offline delivery and retry recover safely without corrupting session or consuming extra PreKeys', async () => {
    const userAId = '11111111-1111-4111-8111-111111111111';
    const userBId = '22222222-2222-4222-8222-222222222222';
    const convId = '33333333-3333-4333-8333-333333333333';
    const backend = createInMemoryBackend();
    backend.createPendingConversation(convId, userAId, userBId);

    const kvA = new MemoryKeyValueAdapter();
    const kvB = new MemoryKeyValueAdapter();
    const managerA = new MobileE2eeManager(userAId, {
      store: new CallinkMobileSignalStore(userAId, kvA),
      api: backend.apiForUser(userAId),
    });
    const managerB = new MobileE2eeManager(userBId, {
      store: new CallinkMobileSignalStore(userBId, kvB),
      api: backend.apiForUser(userBId),
    });
    await managerA.ensureInitialized();
    await managerB.ensureInitialized();

    const preKeysBefore = (await managerB.listDevices())[0].availablePreKeys;
    const enc = await managerA.encryptPairwiseText([userBId], 'Offline pending message');
    const msg = backend.sendMessage(convId, userAId, enc.senderDeviceId, enc.envelopes);
    const preKeysAfterSend = (await managerB.listDevices())[0].availablePreKeys;
    assert.equal(preKeysAfterSend, preKeysBefore - 1);

    // Transient failure before payload arrives (e.g. missing senderDeviceId) fails safely
    await assert.rejects(
      () =>
        managerB.decryptEnvelopes(
          msg.senderId,
          null,
          msg.encryptedEnvelopes.filter((e) => e.recipientUserId === userBId),
          msg.id
        ),
      /Missing sender device ID/
    );

    // Retry with complete metadata succeeds and caches plaintext
    const dec = await managerB.decryptEnvelopes(
      msg.senderId,
      msg.senderDeviceId,
      msg.encryptedEnvelopes.filter((e) => e.recipientUserId === userBId),
      msg.id
    );
    assert.equal(dec.text, 'Offline pending message');

    // Second retry hits plaintext cache without re-running Signal decryption
    const decRetry = await managerB.decryptEnvelopes(
      msg.senderId,
      msg.senderDeviceId,
      msg.encryptedEnvelopes.filter((e) => e.recipientUserId === userBId),
      msg.id
    );
    assert.equal(decRetry.text, 'Offline pending message');
  });

  it('7: Multi-device isolation and PreKey edge cases work without cross-device envelope fallback', async () => {
    const userAId = '44444444-4444-4444-8444-444444444444';
    const userBId = '55555555-5555-4555-8555-555555555555';
    const convId = '66666666-6666-4666-8666-666666666666';
    const backend = createInMemoryBackend();
    backend.createPendingConversation(convId, userAId, userBId);

    const managerA = new MobileE2eeManager(userAId, {
      store: new CallinkMobileSignalStore(userAId, new MemoryKeyValueAdapter()),
      api: backend.apiForUser(userAId),
    });
    const managerB1 = new MobileE2eeManager(userBId, {
      store: new CallinkMobileSignalStore(userBId, new MemoryKeyValueAdapter()),
      api: backend.apiForUser(userBId),
    });
    await managerA.ensureInitialized();
    await managerB1.ensureInitialized();

    // UserA encrypts while UserB only has device B1
    const enc = await managerA.encryptPairwiseText([userBId], 'For B1');
    const msg = backend.sendMessage(convId, userAId, enc.senderDeviceId, enc.envelopes);

    // UserB registers a second device B2 after the message was encrypted
    const managerB2 = new MobileE2eeManager(userBId, {
      store: new CallinkMobileSignalStore(userBId, new MemoryKeyValueAdapter()),
      api: backend.apiForUser(userBId),
    });
    await managerB2.ensureInitialized();

    // B1 decrypts normally
    const decB1 = await managerB1.decryptEnvelopes(
      msg.senderId,
      msg.senderDeviceId,
      msg.encryptedEnvelopes.filter((e) => e.recipientUserId === userBId),
      msg.id
    );
    assert.equal(decB1.text, 'For B1');

    // B2 does not have an envelope for its deviceId and must fail cleanly rather than
    // attempting to decrypt B1's pairwise Signal envelope
    await assert.rejects(
      () =>
        managerB2.decryptEnvelopes(
          msg.senderId,
          msg.senderDeviceId,
          msg.encryptedEnvelopes.filter((e) => e.recipientUserId === userBId),
          msg.id
        ),
      /No encrypted envelope addressed to this device/
    );

    // Subsequent message from UserA addresses both B1 and B2
    // Clear A's bundle list cache by waiting or creating a fresh session check:
    // Here we use a new managerA instance with the same store to simulate a fresh bundle fetch
    const encBoth = await (async () => {
      // Force fresh bundle list by calling fetchRecipientPreKeyBundles or using a second message
      // after B2 is known; in real app bundleListCache TTL is 60s.
      const freshA = new MobileE2eeManager(userAId, {
        store: managerA.store,
        api: backend.apiForUser(userAId),
      });
      await freshA.ensureInitialized();
      return freshA.encryptPairwiseText([userBId], 'For B1 and B2');
    })();
    const msgBoth = backend.sendMessage(
      convId,
      userAId,
      encBoth.senderDeviceId,
      encBoth.envelopes
    );

    const decBothB1 = await managerB1.decryptEnvelopes(
      msgBoth.senderId,
      msgBoth.senderDeviceId,
      msgBoth.encryptedEnvelopes.filter((e) => e.recipientUserId === userBId),
      msgBoth.id
    );
    const decBothB2 = await managerB2.decryptEnvelopes(
      msgBoth.senderId,
      msgBoth.senderDeviceId,
      msgBoth.encryptedEnvelopes.filter((e) => e.recipientUserId === userBId),
      msgBoth.id
    );
    assert.equal(decBothB1.text, 'For B1 and B2');
    assert.equal(decBothB2.text, 'For B1 and B2');
  });
});
