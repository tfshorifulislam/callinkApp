import { gcm } from '@noble/ciphers/aes.js';
import * as Crypto from 'expo-crypto';

import { ensureCryptoRandomValues } from './crypto-polyfill';
import { arrayBufferToBase64, base64ToArrayBuffer } from './encoding';

export type E2eeMediaDescriptor = {
  keyBase64: string;
  ivBase64: string;
  sha256Base64: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  durationMs?: number;
  isVoice?: boolean;
};

export type EncryptedMediaBytesResult = {
  ciphertext: Uint8Array;
  keyBase64: string;
  ivBase64: string;
  sha256Base64: string;
};

export function toExactUint8Array(data: Uint8Array): Uint8Array<ArrayBuffer> {
  if (
    data.buffer instanceof ArrayBuffer &&
    data.byteOffset === 0 &&
    data.byteLength === data.buffer.byteLength
  ) {
    return data as Uint8Array<ArrayBuffer>;
  }
  return new Uint8Array(data);
}

export async function encryptMediaBytes(
  plaintext: Uint8Array
): Promise<EncryptedMediaBytesResult> {
  ensureCryptoRandomValues();
  const keyBytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const exactPlaintext = toExactUint8Array(plaintext);
  const ciphertext = toExactUint8Array(gcm(keyBytes, iv).encrypt(exactPlaintext));
  const digestBuffer = await Crypto.digest(
    Crypto.CryptoDigestAlgorithm.SHA256,
    ciphertext as BufferSource
  );

  return {
    ciphertext,
    keyBase64: arrayBufferToBase64(keyBytes),
    ivBase64: arrayBufferToBase64(iv),
    sha256Base64: arrayBufferToBase64(digestBuffer),
  };
}

export async function decryptMediaBytes(
  ciphertext: Uint8Array,
  keyBase64: string,
  ivBase64: string,
  expectedSha256Base64?: string
): Promise<Uint8Array<ArrayBuffer>> {
  const exactCiphertext = toExactUint8Array(ciphertext);
  if (expectedSha256Base64) {
    const digestBuffer = await Crypto.digest(
      Crypto.CryptoDigestAlgorithm.SHA256,
      exactCiphertext as BufferSource
    );
    const actual = arrayBufferToBase64(digestBuffer);
    if (actual !== expectedSha256Base64) {
      throw new Error(
        'Encrypted media integrity check failed (SHA-256 mismatch).'
      );
    }
  }

  const keyBytes = new Uint8Array(base64ToArrayBuffer(keyBase64));
  const iv = new Uint8Array(base64ToArrayBuffer(ivBase64));
  return toExactUint8Array(gcm(keyBytes, iv).decrypt(exactCiphertext));
}
