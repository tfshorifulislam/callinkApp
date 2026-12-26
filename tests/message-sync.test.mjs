import assert from 'node:assert/strict';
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
    if (specifier === 'expo-file-system') {
      return { url: 'virtual:expo-file-system', shortCircuit: true };
    }
    if (specifier.startsWith('expo-')) {
      return { url: 'virtual:expo-stub', shortCircuit: true };
    }
    if (specifier === 'react-native') {
      return { url: 'virtual:react-native', shortCircuit: true };
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL?.startsWith('file://')
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const targetBase = path.resolve(parentDir, specifier);
      for (const ext of ['.ts', '.tsx', '.js', '.mjs']) {
        const candidate = `${targetBase}${ext}`;
        if (fs.existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'virtual:expo-file-system') {
      return {
        format: 'module',
        source: 'export class Directory {}; export class File {}; export const Paths = { document: "" };',
        shortCircuit: true,
      };
    }
    if (url === 'virtual:expo-stub') {
      return {
        format: 'module',
        source: 'export default {}; export const CryptoDigestAlgorithm = { SHA256: "SHA-256" }; export async function digestStringAsync() { return "0".repeat(64); }',
        shortCircuit: true,
      };
    }
    if (url === 'virtual:react-native') {
      return {
        format: 'module',
        source: 'export const Platform = { OS: "android" };',
        shortCircuit: true,
      };
    }
    if (url.startsWith('file://') && (url.endsWith('.ts') || url.endsWith('.tsx'))) {
      const source = fs.readFileSync(fileURLToPath(url), 'utf8');
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
      });
      return { format: 'module', source: transpiled.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { mergeMessages } = await import('../src/services/cache/offline-cache.ts');

describe('Message synchronization mergeMessages', () => {
  it('merges socket bursts, REST history pages, and optimistic echoes without duplicates or omissions', () => {
    const m1 = {
      id: 'srv-1',
      conversationId: 'c1',
      senderId: 'user-a',
      content: 'First',
      messageType: 'text',
      status: 'sent',
      createdAt: '2026-12-26T10:00:01.000Z',
      updatedAt: '2026-12-26T10:00:01.000Z',
      deletedAt: null,
      replyToId: null,
    };
    const m2 = {
      id: 'srv-2',
      conversationId: 'c1',
      senderId: 'user-a',
      content: 'Second',
      messageType: 'text',
      status: 'sent',
      createdAt: '2026-12-26T10:00:02.000Z',
      updatedAt: '2026-12-26T10:00:02.000Z',
      deletedAt: null,
      replyToId: null,
    };
    const m3Optimistic = {
      id: 'temp-1',
      clientKey: 'cmid-3',
      clientMessageId: 'cmid-3',
      conversationId: 'c1',
      senderId: 'user-b',
      content: 'Third',
      messageType: 'text',
      status: 'sending',
      createdAt: '2026-12-26T10:00:03.000Z',
      updatedAt: '2026-12-26T10:00:03.000Z',
      deletedAt: null,
      replyToId: null,
    };
    const m3Server = {
      id: 'srv-3',
      clientMessageId: 'cmid-3',
      conversationId: 'c1',
      senderId: 'user-b',
      content: 'Third',
      messageType: 'text',
      status: 'sent',
      createdAt: '2026-12-26T10:00:03.500Z',
      updatedAt: '2026-12-26T10:00:03.500Z',
      deletedAt: null,
      replyToId: null,
    };

    let state = mergeMessages([], [m2, m3Optimistic]);
    state = mergeMessages(state, [m3Server]);
    state = mergeMessages(state, [m1, m2]);

    assert.deepEqual(
      state.map((m) => m.id),
      ['srv-1', 'srv-2', 'srv-3']
    );
  });

  it('orders same-millisecond messages deterministically by id matching backend (created_at, id) order', () => {
    const ts = '2026-12-26T10:00:05.000Z';
    const b = {
      id: '00000000-0000-4000-8000-000000000002',
      conversationId: 'c1',
      senderId: 'user-a',
      content: 'B',
      messageType: 'text',
      status: 'sent',
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
      replyToId: null,
    };
    const a = {
      id: '00000000-0000-4000-8000-000000000001',
      conversationId: 'c1',
      senderId: 'user-a',
      content: 'A',
      messageType: 'text',
      status: 'sent',
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
      replyToId: null,
    };

    const merged1 = mergeMessages([], [b, a]);
    const merged2 = mergeMessages([], [a, b]);
    assert.deepEqual(
      merged1.map((m) => m.id),
      [a.id, b.id]
    );
    assert.deepEqual(
      merged2.map((m) => m.id),
      [a.id, b.id]
    );
  });

  it('sends limit=15 by default and preserves before cursor in getMessages', async () => {
    const requestedUrls = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      requestedUrls.push(String(url));
      return new Response(
        JSON.stringify({
          success: true,
          data: [],
          pagination: {
            page: 1,
            limit: 15,
            total: 0,
            totalPages: 1,
            hasMore: false,
            nextCursor: null,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    try {
      const { getMessages } = await import('../src/services/api/messages.api.ts');
      await getMessages('conv-15');
      await getMessages('conv-15', { limit: 15, before: 'cur-123' });

      const firstUrl = new URL(requestedUrls[0]);
      assert.equal(firstUrl.searchParams.get('limit'), '15');
      assert.equal(firstUrl.searchParams.get('page'), '1');

      const secondUrl = new URL(requestedUrls[1]);
      assert.equal(secondUrl.searchParams.get('limit'), '15');
      assert.equal(secondUrl.searchParams.get('before'), 'cur-123');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('computes inverted scroll state without force-scrolling readers or firing older-load at offset 0', async () => {
    const {
      computeInvertedScrollState,
      INVERTED_NEAR_BOTTOM_THRESHOLD,
    } = await import('../src/components/message/chat/scroll-helpers.ts');

    assert.deepEqual(
      computeInvertedScrollState({
        contentOffsetY: 0,
        contentHeight: 2400,
        viewportHeight: 700,
        updateNearBottom: true,
      }),
      { isNearBottom: true, shouldLoadOlder: false }
    );

    assert.deepEqual(
      computeInvertedScrollState({
        contentOffsetY: INVERTED_NEAR_BOTTOM_THRESHOLD - 1,
        contentHeight: 2400,
        viewportHeight: 700,
        updateNearBottom: true,
      }),
      { isNearBottom: true, shouldLoadOlder: false }
    );

    assert.deepEqual(
      computeInvertedScrollState({
        contentOffsetY: INVERTED_NEAR_BOTTOM_THRESHOLD,
        contentHeight: 2400,
        viewportHeight: 700,
        updateNearBottom: true,
      }),
      { isNearBottom: false, shouldLoadOlder: false }
    );

    assert.deepEqual(
      computeInvertedScrollState({
        contentOffsetY: 1620,
        contentHeight: 2400,
        viewportHeight: 700,
        updateNearBottom: true,
      }),
      { isNearBottom: false, shouldLoadOlder: true }
    );

    assert.deepEqual(
      computeInvertedScrollState({
        contentOffsetY: 300,
        contentHeight: 2400,
        viewportHeight: 700,
        updateNearBottom: false,
      }),
      { shouldLoadOlder: false }
    );
  });

  it('configures chat FlatList with flex layout, autoscrollToTopThreshold, and conversation-switch offset reset', () => {
    const chatSource = fs.readFileSync(
      path.join(srcRoot, 'app', '(app)', 'chat', '[id].tsx'),
      'utf8'
    );
    assert.match(chatSource, /<FlatList[\s\S]*?inverted[\s\S]*?style=\{styles\.flex\}/);
    assert.match(
      chatSource,
      /maintainVisibleContentPosition=\{\{[\s\S]*?minIndexForVisible:\s*0,[\s\S]*?autoscrollToTopThreshold:\s*INVERTED_NEAR_BOTTOM_THRESHOLD/
    );
    assert.match(
      chatSource,
      /listRef\.current\?\.scrollToOffset\(\{\s*offset:\s*0,\s*animated:\s*false\s*\}\)/
    );
  });
});
