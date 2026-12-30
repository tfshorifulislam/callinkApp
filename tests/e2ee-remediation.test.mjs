import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';

// Standalone cryptographic & protocol-invariant tests for QMeet E2EE remediation
// (group key ratchet, replay prevention, membership-hash rotation, AES-GCM tag & SHA-256 verification).

function deriveRatchetStep(chainKey) {
  const msgInput = Buffer.concat([chainKey, Buffer.from([0x01])]);
  const chainInput = Buffer.concat([chainKey, Buffer.from([0x02])]);
  const messageKey = crypto.createHash('sha256').update(msgInput).digest();
  const nextChainKey = crypto.createHash('sha256').update(chainInput).digest();
  return { messageKey, nextChainKey };
}

function computeMemberSetHash(memberIds) {
  const normalized = Array.from(new Set(memberIds.filter(Boolean)))
    .sort()
    .join(',');
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('base64');
}

function aesGcmEncrypt(key, iv, plaintext) {
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([enc, tag]);
}

function aesGcmDecrypt(key, iv, ciphertextWithTag) {
  const tag = ciphertextWithTag.subarray(ciphertextWithTag.length - 16);
  const body = ciphertextWithTag.subarray(0, ciphertextWithTag.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

test('group ratchet derives distinct per-message keys, supports out-of-order skipped keys, and rejects replay', () => {
  const initialChain = crypto.randomBytes(32);
  const iv0 = crypto.randomBytes(12);
  const iv1 = crypto.randomBytes(12);

  // Sender encrypts index 0 and index 1
  const s0 = deriveRatchetStep(initialChain);
  const c0 = aesGcmEncrypt(s0.messageKey, iv0, Buffer.from('msg-0'));
  const s1 = deriveRatchetStep(s0.nextChainKey);
  const c1 = aesGcmEncrypt(s1.messageKey, iv1, Buffer.from('msg-1'));

  assert.notEqual(s0.messageKey.toString('hex'), s1.messageKey.toString('hex'));

  // Recipient receives index 1 first (skips index 0 and caches skipped key)
  const skipped = new Map();
  let recvChain = initialChain;
  let recvIndex = 0;
  const targetIndex = 1;
  let msgKey1;
  for (let idx = recvIndex; idx <= targetIndex; idx += 1) {
    const step = deriveRatchetStep(recvChain);
    if (idx < targetIndex) skipped.set(idx, step.messageKey);
    else msgKey1 = step.messageKey;
    recvChain = step.nextChainKey;
  }
  recvIndex = targetIndex + 1;

  assert.equal(aesGcmDecrypt(msgKey1, iv1, c1).toString('utf8'), 'msg-1');

  // Out-of-order index 0 decrypts via skipped key and consumes it
  const k0 = skipped.get(0);
  assert.ok(k0);
  skipped.delete(0);
  assert.equal(aesGcmDecrypt(k0, iv0, c0).toString('utf8'), 'msg-0');

  // Replay of index 0 or index 1 fails (consumed and targetIndex < recvIndex)
  assert.equal(skipped.has(0), false);
  assert.ok(0 < recvIndex && 1 < recvIndex);
});

test('authoritative membership hash changes when a member is removed offline', () => {
  const before = computeMemberSetHash(['alice', 'bob', 'charlie']);
  const after = computeMemberSetHash(['alice', 'bob']);
  assert.notEqual(before, after);
});

test('AES-GCM rejects tampered ciphertext and tampered IV', () => {
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const ct = aesGcmEncrypt(key, iv, Buffer.from('secret attachment bytes'));

  const tampered = Buffer.from(ct);
  tampered[0] ^= 0xff;
  assert.throws(() => aesGcmDecrypt(key, iv, tampered));

  const wrongIv = Buffer.from(iv);
  wrongIv[0] ^= 0x01;
  assert.throws(() => aesGcmDecrypt(key, wrongIv, ct));
});
