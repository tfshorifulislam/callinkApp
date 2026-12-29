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

const backingStore = new Map();
let readDelayMs = 0;
let writeDelayMs = 0;
let indexReadCount = 0;
let indexWriteCount = 0;

globalThis.__secureStoreMock = {
  reset() {
    backingStore.clear();
    readDelayMs = 0;
    writeDelayMs = 0;
    indexReadCount = 0;
    indexWriteCount = 0;
  },
  setDelays({ readMs = 0, writeMs = 0 }) {
    readDelayMs = readMs;
    writeDelayMs = writeMs;
  },
  getCounts() {
    return { indexReadCount, indexWriteCount, size: backingStore.size };
  },
  getBackingMap() {
    return backingStore;
  },
};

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
      return { url: 'virtual:expo-secure-store-mock', shortCircuit: true };
    }
    if (specifier === 'expo-device') {
      return { url: 'virtual:expo-device-mock', shortCircuit: true };
    }
    if (specifier === 'expo-crypto') {
      return { url: 'virtual:expo-crypto-mock', shortCircuit: true };
    }
    if (specifier === 'expo-constants') {
      return { url: 'virtual:expo-constants-mock', shortCircuit: true };
    }
    if (specifier === 'react-native') {
      return { url: 'virtual:react-native-mock', shortCircuit: true };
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
    if (url === 'virtual:expo-secure-store-mock') {
      return {
        format: 'module',
        source: `
          const delay = (ms) => ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
          export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 0;
          export async function getItemAsync(k) {
            if (k.endsWith('._index')) {
              globalThis.__secureStoreMock._incIndexRead?.();
            }
            await delay(globalThis.__secureStoreMock._getReadDelay?.() ?? 0);
            return globalThis.__secureStoreMock.getBackingMap().get(k) ?? null;
          }
          export async function setItemAsync(k, v) {
            if (k.endsWith('._index')) {
              globalThis.__secureStoreMock._incIndexWrite?.();
            }
            await delay(globalThis.__secureStoreMock._getWriteDelay?.() ?? 0);
            globalThis.__secureStoreMock.getBackingMap().set(k, v);
          }
          export async function deleteItemAsync(k) {
            await delay(globalThis.__secureStoreMock._getWriteDelay?.() ?? 0);
            globalThis.__secureStoreMock.getBackingMap().delete(k);
          }
        `,
        shortCircuit: true,
      };
    }
    if (url === 'virtual:expo-device-mock') {
      return {
        format: 'module',
        source: `export const deviceName = 'TestPhone'; export const modelName = 'TestPhone';`,
        shortCircuit: true,
      };
    }
    if (url === 'virtual:expo-crypto-mock') {
      return {
        format: 'module',
        source: `
          import crypto from 'node:crypto';
          export function getRandomValues(arr) { return crypto.webcrypto.getRandomValues(arr); }
        `,
        shortCircuit: true,
      };
    }
    if (url === 'virtual:expo-constants-mock') {
      return {
        format: 'module',
        source: `export default { expoConfig: { hostUri: '127.0.0.1:8081' } };`,
        shortCircuit: true,
      };
    }
    if (url === 'virtual:react-native-mock') {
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

globalThis.__secureStoreMock._incIndexRead = () => { indexReadCount += 1; };
globalThis.__secureStoreMock._incIndexWrite = () => { indexWriteCount += 1; };
globalThis.__secureStoreMock._getReadDelay = () => readDelayMs;
globalThis.__secureStoreMock._getWriteDelay = () => writeDelayMs;

if (!globalThis.crypto) {
  globalThis.crypto = crypto.webcrypto;
}

const { SecureKvStore, CallinkMobileSignalStore } = await import(
  '../src/services/e2ee/signal-store.ts'
);
const {
  MobileE2eeManager,
  clearMobileE2eeManager,
  getMobileE2eeManager,
} = await import('../src/services/e2ee/e2ee-manager.ts');

describe('SecureKvStore memory, concurrency, and lifecycle', () => {
  it('deduplicates readIndex() and serializes/coalesces concurrent set() and remove() calls', async () => {
    globalThis.__secureStoreMock.reset();
    globalThis.__secureStoreMock.setDelays({ readMs: 10, writeMs: 8 });

    const kv = new SecureKvStore('user-1');

    // Fire 12 concurrent set() calls before index has ever been loaded.
    await Promise.all(
      Array.from({ length: 12 }, (_, i) => kv.set(`preKey.${i + 1}`, { k: i + 1 }))
    );

    const countsAfterSets = globalThis.__secureStoreMock.getCounts();
    assert.equal(countsAfterSets.indexReadCount, 1, 'readIndex should be deduplicated to 1 disk read');
    assert.ok(countsAfterSets.indexWriteCount < 12, 'concurrent index writes should coalesce');

    const rawIndex = backingStore.get('callink.e2ee.user-1._index');
    assert.ok(rawIndex, '_index should exist on disk');
    const parsedIndex = JSON.parse(rawIndex);
    assert.equal(parsedIndex.length, 12, 'all 12 concurrent keys must be present in _index');

    // Concurrent remove() + set()
    await Promise.all([
      kv.remove('preKey.1'),
      kv.remove('preKey.2'),
      kv.set('preKey.13', { k: 13 }),
    ]);

    const updatedIndex = JSON.parse(backingStore.get('callink.e2ee.user-1._index'));
    assert.equal(updatedIndex.includes('preKey.1'), false);
    assert.equal(updatedIndex.includes('preKey.2'), false);
    assert.equal(updatedIndex.includes('preKey.13'), true);
    assert.equal(updatedIndex.length, 11);
  });

  it('prevents an in-flight set() from restoring keys after clearAll() completes', async () => {
    globalThis.__secureStoreMock.reset();
    globalThis.__secureStoreMock.setDelays({ readMs: 5, writeMs: 25 });

    const kv = new SecureKvStore('user-race');
    await kv.set('identityKey', { pubKey: 'a', privKey: 'b' });

    // Start a set() and immediately trigger clearAll() while writeRaw is in flight.
    const inflightSet = kv.set('plain.race-msg', { text: 'secret' });
    await new Promise((r) => setTimeout(r, 5));
    await kv.clearAll();
    await inflightSet;

    assert.equal(await kv.get('plain.race-msg'), undefined);
    assert.equal(await kv.get('identityKey'), undefined);
    assert.equal(backingStore.has('callink.e2ee.user-race.plain.race-msg'), false);
    assert.equal(backingStore.has('callink.e2ee.user-race._index'), false);
  });

  it('bounds plain.* RAM cache via LRU while preserving critical protocol state in RAM and plain.* on disk', async () => {
    globalThis.__secureStoreMock.reset();

    const kv = new SecureKvStore('user-lru', { maxPlaintextCacheEntries: 3 });

    // Store critical Signal protocol keys + 4 plaintext keys.
    await kv.set('identityKey', { pubKey: 'pub', privKey: 'priv' });
    await kv.set('session.peer1.1', { r: 1 });
    await kv.set('plain.m1', { text: 'one' });
    await kv.set('plain.m2', { text: 'two' });
    await kv.set('plain.m3', { text: 'three' });
    // Touch m1 to refresh its LRU position, then insert m4 -> m2 should be evicted from RAM.
    assert.deepEqual(await kv.get('plain.m1'), { text: 'one' });
    await kv.set('plain.m4', { text: 'four' });

    // Delete m2 from backingStore to prove m2 was evicted from RAM while m1/m3/m4 & protocol keys remain in RAM.
    backingStore.delete('callink.e2ee.user-lru.plain.m2');
    backingStore.delete('callink.e2ee.user-lru.identityKey');
    backingStore.delete('callink.e2ee.user-lru.session.peer1.1');

    assert.equal(await kv.get('plain.m2'), undefined, 'm2 should have been evicted from RAM LRU');
    assert.deepEqual(await kv.get('plain.m1'), { text: 'one' }, 'm1 should remain in RAM LRU');
    assert.deepEqual(await kv.get('plain.m4'), { text: 'four' }, 'm4 should remain in RAM LRU');
    assert.deepEqual(await kv.get('identityKey'), { pubKey: 'pub', privKey: 'priv' }, 'identityKey must never be evicted from RAM');
    assert.deepEqual(await kv.get('session.peer1.1'), { r: 1 }, 'session must never be evicted from RAM');
  });

  it('prevents disposed E2EE managers from writing post-logout and releases RAM cache after pending ops', async () => {
    globalThis.__secureStoreMock.reset();

    const store = new CallinkMobileSignalStore('user-logout');
    await store.setDeviceId(7);
    await store.setSelfAesKeyBase64(Buffer.alloc(32, 1).toString('base64'));

    const manager = new MobileE2eeManager('user-logout', { store });
    await manager.cachePlaintext('msg-before', {
      kind: 'text',
      text: 'before logout',
      sentAt: new Date().toISOString(),
    });
    assert.ok(await store.getCachedPlaintext('msg-before'));

    // Dispose (logout)
    manager.dispose();
    assert.equal(manager.isDisposed(), true);

    // Post-logout cachePlaintext must be ignored
    await manager.cachePlaintext('msg-after', {
      kind: 'text',
      text: 'after logout',
      sentAt: new Date().toISOString(),
    });
    assert.equal(backingStore.has('callink.e2ee.user-logout.plain.msg-after'), false);

    // decryptEnvelopes on a disposed manager must reject immediately
    await assert.rejects(
      () => manager.decryptEnvelopes('peer', 1, [], 'msg-x'),
      /disposed/i
    );

    // clearMobileE2eeManager disposes the registered singleton
    const singleton = getMobileE2eeManager('user-singleton');
    assert.equal(singleton.isDisposed(), false);
    clearMobileE2eeManager('user-singleton');
    assert.equal(singleton.isDisposed(), true);
  });
});
