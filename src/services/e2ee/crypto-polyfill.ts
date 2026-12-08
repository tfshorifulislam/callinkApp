import * as Crypto from 'expo-crypto';

export function ensureCryptoRandomValues(): void {
  const existingCrypto = globalThis.crypto as
    | (Crypto & { getRandomValues?: <T extends ArrayBufferView | null>(array: T) => T })
    | undefined;

  if (existingCrypto && typeof existingCrypto.getRandomValues === 'function') {
    return;
  }

  const target = (existingCrypto ?? {}) as Crypto & {
    getRandomValues: <T extends ArrayBufferView | null>(array: T) => T;
  };

  target.getRandomValues = <T extends ArrayBufferView | null>(array: T): T => {
    if (array === null) return array;
    const view = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    Crypto.getRandomValues(view);
    return array;
  };

  (globalThis as { crypto: typeof target }).crypto = target;
}
