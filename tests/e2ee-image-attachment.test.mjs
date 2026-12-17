import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { gcm } from '@noble/ciphers/aes.js';
import {
  KeyHelper,
  SessionBuilder,
  SessionCipher,
  SignalProtocolAddress,
} from '@privacyresearch/libsignal-protocol-typescript';

import {
  arrayBufferToBase64,
  arrayBufferToUtf8,
  base64ToArrayBuffer,
  base64ToBinaryString,
  binaryStringToBase64,
  utf8ToArrayBuffer,
} from '../src/services/e2ee/encoding.ts';
import {
  classifyAttachment,
  mergeEncryptedMessageRecord,
  resolveImagePreviewSourceMode,
} from '../src/components/message/chat/attachment-helpers.ts';

class InMemorySignalStore {
  constructor() {
    this.map = new Map();
  }
  async init(userId, deviceId) {
    this.userId = userId;
    this.deviceId = deviceId;
    const identity = await KeyHelper.generateIdentityKeyPair();
    const registrationId = KeyHelper.generateRegistrationId();
    const signedPreKey = await KeyHelper.generateSignedPreKey(identity, 1);
    const oneTimePreKey = await KeyHelper.generatePreKey(1);
    this.map.set('identityKey', identity);
    this.map.set('registrationId', registrationId);
    this.map.set('signedPreKey.1', signedPreKey.keyPair);
    this.map.set('preKey.1', oneTimePreKey.keyPair);
    this.selfKey = new Uint8Array(crypto.randomBytes(32));
    return {
      userId,
      deviceId,
      registrationId,
      identityKey: arrayBufferToBase64(identity.pubKey),
      signedPreKey: {
        keyId: 1,
        publicKey: arrayBufferToBase64(signedPreKey.keyPair.pubKey),
        signature: arrayBufferToBase64(signedPreKey.signature),
      },
      oneTimePreKey: {
        keyId: 1,
        publicKey: arrayBufferToBase64(oneTimePreKey.keyPair.pubKey),
      },
    };
  }
  async getIdentityKeyPair() {
    return this.map.get('identityKey');
  }
  async getLocalRegistrationId() {
    return this.map.get('registrationId');
  }
  async isTrustedIdentity(id, key, _dir) {
    const existing = this.map.get(`id.${id}`);
    return !existing || existing === arrayBufferToBase64(key);
  }
  async saveIdentity(id, key) {
    const next = arrayBufferToBase64(key);
    const prev = this.map.get(`id.${id}`);
    this.map.set(`id.${id}`, next);
    return Boolean(prev && prev !== next);
  }
  async loadPreKey(id) {
    return this.map.get(`preKey.${id}`);
  }
  async storePreKey(id, kp) {
    this.map.set(`preKey.${id}`, kp);
  }
  async removePreKey(id) {
    this.map.delete(`preKey.${id}`);
  }
  async loadSignedPreKey(id) {
    return this.map.get(`signedPreKey.${id}`);
  }
  async storeSignedPreKey(id, kp) {
    this.map.set(`signedPreKey.${id}`, kp);
  }
  async removeSignedPreKey(id) {
    this.map.delete(`signedPreKey.${id}`);
  }
  async loadSession(addr) {
    return this.map.get(`session.${addr}`);
  }
  async storeSession(addr, rec) {
    this.map.set(`session.${addr}`, rec);
  }
  async removeSession(addr) {
    this.map.delete(`session.${addr}`);
  }
}

async function encryptMediaForUpload(plainBytes) {
  const keyBytes = new Uint8Array(crypto.randomBytes(32));
  const iv = new Uint8Array(crypto.randomBytes(12));
  const ciphertext = gcm(keyBytes, iv).encrypt(plainBytes);
  const digest = await crypto.webcrypto.subtle.digest('SHA-256', ciphertext);
  return {
    ciphertext,
    keyBase64: arrayBufferToBase64(keyBytes.buffer),
    ivBase64: arrayBufferToBase64(iv.buffer),
    sha256Base64: arrayBufferToBase64(digest),
  };
}

async function decryptDownloadedMedia(ciphertext, descriptor) {
  if (descriptor.sha256Base64) {
    const digest = await crypto.webcrypto.subtle.digest('SHA-256', ciphertext);
    const actual = arrayBufferToBase64(digest);
    if (actual !== descriptor.sha256Base64) {
      throw new Error('Encrypted media integrity check failed (SHA-256 mismatch).');
    }
  }
  const keyBytes = new Uint8Array(base64ToArrayBuffer(descriptor.keyBase64));
  const iv = new Uint8Array(base64ToArrayBuffer(descriptor.ivBase64));
  return gcm(keyBytes, iv).decrypt(ciphertext);
}

describe('E2EE Image Attachment Encryption, Recipient Decryption, and Preview Helpers', () => {
  it('encrypts image on User A and decrypts exact image bytes on recipient User B across messages', async () => {
    const storeA = new InMemorySignalStore();
    const storeB = new InMemorySignalStore();
    const bundleA = await storeA.init('user-a', 100001);
    const bundleB = await storeB.init('user-b', 200002);

    // Build Signal session from User A to User B (using B's prekey bundle)
    const bAddr = new SignalProtocolAddress(bundleB.userId, bundleB.deviceId);
    const builder = new SessionBuilder(storeA, bAddr);
    await builder.processPreKey({
      registrationId: bundleB.registrationId,
      identityKey: base64ToArrayBuffer(bundleB.identityKey),
      signedPreKey: {
        keyId: bundleB.signedPreKey.keyId,
        publicKey: base64ToArrayBuffer(bundleB.signedPreKey.publicKey),
        signature: base64ToArrayBuffer(bundleB.signedPreKey.signature),
      },
      preKey: {
        keyId: bundleB.oneTimePreKey.keyId,
        publicKey: base64ToArrayBuffer(bundleB.oneTimePreKey.publicKey),
      },
    });

    // User A prepares original PNG/JPEG bytes + encrypts ciphertext
    const originalImageBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 250, 251, 252,
    ]);
    const encMedia = await encryptMediaForUpload(originalImageBytes);
    const mediaDescriptor = {
      keyBase64: encMedia.keyBase64,
      ivBase64: encMedia.ivBase64,
      sha256Base64: encMedia.sha256Base64,
      fileName: 'vacation_photo.png',
      mimeType: 'image/png',
      byteSize: originalImageBytes.byteLength,
    };

    const plaintextPayload = {
      kind: 'media',
      caption: 'Look at this photo!',
      media: mediaDescriptor,
      sentAt: '2026-12-17T07:50:00.000Z',
    };
    const payloadJson = JSON.stringify(plaintextPayload);

    // User A encrypts Signal envelope for User B AND self AES-GCM envelope for User A
    const cipherA = new SessionCipher(storeA, bAddr);
    const signalEnvelope = await cipherA.encrypt(utf8ToArrayBuffer(payloadJson));
    assert.equal(signalEnvelope.type, 3); // First message is PreKeyWhisperMessage
    const recipientBodyB64 = binaryStringToBase64(signalEnvelope.body);

    const selfIv = new Uint8Array(crypto.randomBytes(12));
    const selfCipher = gcm(storeA.selfKey, selfIv).encrypt(
      new Uint8Array(utf8ToArrayBuffer(payloadJson))
    );

    // User B receives & decrypts Signal envelope
    const aAddr = new SignalProtocolAddress(bundleA.userId, bundleA.deviceId);
    const cipherB = new SessionCipher(storeB, aAddr);
    const decryptedPayloadBuf = await cipherB.decryptPreKeyWhisperMessage(
      base64ToBinaryString(recipientBodyB64),
      'binary'
    );
    const parsedForB = JSON.parse(arrayBufferToUtf8(decryptedPayloadBuf));
    assert.equal(parsedForB.kind, 'media');
    assert.equal(parsedForB.media.fileName, 'vacation_photo.png');
    assert.equal(parsedForB.media.mimeType, 'image/png');

    // User B verifies SHA-256 + decrypts attachment ciphertext
    const recipientImageBytes = await decryptDownloadedMedia(
      encMedia.ciphertext,
      parsedForB.media
    );
    assert.deepEqual(recipientImageBytes, originalImageBytes);

    // Image classification + preview source routing match image preview on User B
    const visualMeta = classifyAttachment(
      parsedForB.media.mimeType,
      parsedForB.media.fileName
    );
    assert.equal(visualMeta.isImage, true);
    assert.equal(
      resolveImagePreviewSourceMode({
        rawUrl: '/messages/attachments/att-1',
        resolvedUrl: 'https://api.example.com/messages/attachments/att-1',
        hasE2eeMedia: true,
        preloadedLocalUri: null,
      }),
      'e2ee'
    );

    // User A decrypts its own self-envelope (reopen / app restart path)
    const selfPlain = gcm(storeA.selfKey, selfIv).decrypt(selfCipher);
    const parsedForA = JSON.parse(arrayBufferToUtf8(selfPlain.buffer));
    assert.equal(parsedForA.media.sha256Base64, mediaDescriptor.sha256Base64);

    // Follow-up message before B replies still carries type 3 (PreKeyWhisperMessage)
    const followUpText = await cipherA.encrypt(
      utf8ToArrayBuffer(
        JSON.stringify({ kind: 'text', text: 'Encrypted caption follow-up', sentAt: '2026-12-17T07:51:00.000Z' })
      )
    );
    const decryptedTextBuf =
      followUpText.type === 3
        ? await cipherB.decryptPreKeyWhisperMessage(
            base64ToBinaryString(binaryStringToBase64(followUpText.body)),
            'binary'
          )
        : await cipherB.decryptWhisperMessage(
            base64ToBinaryString(binaryStringToBase64(followUpText.body)),
            'binary'
          );
    const parsedText = JSON.parse(arrayBufferToUtf8(decryptedTextBuf));
    assert.equal(parsedText.kind, 'text');
    assert.equal(parsedText.text, 'Encrypted caption follow-up');

    // User B replies to A, then A sends a second encrypted image (WhisperMessage type 1)
    const replyFromB = await cipherB.encrypt(
      utf8ToArrayBuffer(JSON.stringify({ kind: 'text', text: 'Got your photo!', sentAt: '2026-12-17T07:51:30.000Z' }))
    );
    const decryptedReplyBuf =
      replyFromB.type === 3
        ? await cipherA.decryptPreKeyWhisperMessage(base64ToBinaryString(binaryStringToBase64(replyFromB.body)), 'binary')
        : await cipherA.decryptWhisperMessage(base64ToBinaryString(binaryStringToBase64(replyFromB.body)), 'binary');
    assert.equal(JSON.parse(arrayBufferToUtf8(decryptedReplyBuf)).text, 'Got your photo!');

    const secondEnc = await encryptMediaForUpload(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]));
    const secondPayload = {
      kind: 'media',
      media: {
        keyBase64: secondEnc.keyBase64,
        ivBase64: secondEnc.ivBase64,
        sha256Base64: secondEnc.sha256Base64,
        fileName: 'second.jpg',
        mimeType: 'image/jpeg',
        byteSize: 7,
      },
      sentAt: '2026-12-17T07:52:00.000Z',
    };
    const secondEnv = await cipherA.encrypt(utf8ToArrayBuffer(JSON.stringify(secondPayload)));
    assert.equal(secondEnv.type, 1); // Ratchet advanced -> WhisperMessage
    const secondDecBuf = await cipherB.decryptWhisperMessage(
      base64ToBinaryString(binaryStringToBase64(secondEnv.body)),
      'binary'
    );
    const secondParsed = JSON.parse(arrayBufferToUtf8(secondDecBuf));
    const secondPlain = await decryptDownloadedMedia(secondEnc.ciphertext, secondParsed.media);
    assert.deepEqual(secondPlain, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]));

    // Tampered ciphertext triggers SHA-256 failure
    const tampered = new Uint8Array(encMedia.ciphertext);
    tampered[0] ^= 0xff;
    await assert.rejects(
      () => decryptDownloadedMedia(tampered, parsedForB.media),
      /SHA-256 mismatch/
    );
  });

  it('routes E2EE images safely without plaintext fallback and preserves captionless E2EE metadata across merges', () => {
    // E2EE image never falls back to 'remote' plaintext <Image>
    assert.equal(
      resolveImagePreviewSourceMode({
        rawUrl: '/messages/attachments/att-2',
        resolvedUrl: null,
        hasE2eeMedia: true,
        preloadedLocalUri: 'file:///cache/dec_att-2_photo.jpg',
      }),
      'e2ee'
    );
    assert.equal(
      resolveImagePreviewSourceMode({
        rawUrl: 'file:///local/picked.jpg',
        resolvedUrl: null,
        hasE2eeMedia: true,
      }),
      'local'
    );

    const decryptedCaptionless = {
      id: 'msg-100',
      conversationId: 'conv-1',
      senderId: 'user-a',
      replyToId: null,
      content: '',
      messageType: 'image',
      isEncrypted: true,
      decryptionError: null,
      e2eeMedia: {
        keyBase64: 'k==',
        ivBase64: 'iv==',
        sha256Base64: 'h==',
        fileName: 'secret.jpg',
        mimeType: 'image/jpeg',
        byteSize: 4096,
      },
      attachment: {
        id: 'att-100',
        fileName: 'secret.jpg',
        mimeType: 'image/jpeg',
        byteSize: 4096,
        url: '/messages/attachments/att-100',
      },
      status: 'delivered',
      createdAt: '2026-12-17T07:50:00.000Z',
      updatedAt: '2026-12-17T07:50:00.000Z',
      deletedAt: null,
    };

    // Simulate a server re-fetch or failed re-decrypt lacking e2eeMedia and carrying raw .enc attachment metadata
    const staleUpdate = {
      ...decryptedCaptionless,
      content: '',
      decryptionError: 'Decryption timed out. It will retry automatically.',
      e2eeMedia: undefined,
      attachment: {
        id: 'att-100',
        fileName: 'secret.jpg.enc',
        mimeType: 'application/octet-stream',
        byteSize: 4128,
        url: '/messages/attachments/att-100',
      },
      status: 'read',
    };

    const merged = mergeEncryptedMessageRecord(decryptedCaptionless, staleUpdate);
    assert.equal(merged.decryptionError, null);
    assert.equal(merged.status, 'read');
    assert.equal(merged.e2eeMedia?.keyBase64, 'k==');
    assert.equal(merged.attachment?.mimeType, 'image/jpeg');
    assert.equal(merged.attachment?.fileName, 'secret.jpg');

    // Deletion must clear preserved media cleanly
    const deleted = mergeEncryptedMessageRecord(decryptedCaptionless, {
      ...staleUpdate,
      deletedAt: '2026-12-17T07:52:00.000Z',
      attachment: null,
      e2eeMedia: null,
      content: 'This message was deleted',
    });
    assert.equal(deleted.attachment, null);
    assert.equal(deleted.e2eeMedia, null);
    assert.equal(deleted.content, 'This message was deleted');
  });
});
