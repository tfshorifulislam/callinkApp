const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function toUint8View(data: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

export function arrayBufferToBase64(data: ArrayBuffer | ArrayBufferView): string {
  const bytes = toUint8View(data);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;

    out += BASE64_CHARS[b0 >> 2];
    out += BASE64_CHARS[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? BASE64_CHARS[((b1 & 0x0f) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < bytes.length ? BASE64_CHARS[b2 & 0x3f] : '=';
  }
  return out;
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const clean = base64.replace(/=+$/, '').replace(/\s+/g, '');
  const byteLength = Math.floor((clean.length * 3) / 4);
  const bytes = new Uint8Array(byteLength);

  let byteIndex = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_CHARS.indexOf(clean[i]);
    const c1 = BASE64_CHARS.indexOf(clean[i + 1]);
    const c2 = i + 2 < clean.length ? BASE64_CHARS.indexOf(clean[i + 2]) : 0;
    const c3 = i + 3 < clean.length ? BASE64_CHARS.indexOf(clean[i + 3]) : 0;

    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      throw new Error('Invalid base64 string');
    }

    bytes[byteIndex++] = (c0 << 2) | (c1 >> 4);
    if (i + 2 < clean.length && byteIndex < byteLength) {
      bytes[byteIndex++] = ((c1 & 0x0f) << 4) | (c2 >> 2);
    }
    if (i + 3 < clean.length && byteIndex < byteLength) {
      bytes[byteIndex++] = ((c2 & 0x03) << 6) | c3;
    }
  }

  return bytes.buffer;
}

export function binaryStringToBase64(binary: string): string {
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i) & 0xff;
  }
  return arrayBufferToBase64(bytes.buffer);
}

export function base64ToBinaryString(base64: string): string {
  const bytes = new Uint8Array(base64ToArrayBuffer(base64));
  let out = '';
  const chunkSize = 0x4000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    out += String.fromCharCode(...slice);
  }
  return out;
}

export function utf8ToArrayBuffer(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer as ArrayBuffer;
}

export function arrayBufferToUtf8(data: ArrayBuffer | ArrayBufferView): string {
  return new TextDecoder().decode(toUint8View(data));
}
