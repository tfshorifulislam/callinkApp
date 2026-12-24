import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  isHomeCacheScope,
  MAX_MEDIA_CACHE_BYTES,
  MAX_SHARED_CACHE_BYTES,
  METADATA_RESERVE_BYTES,
  selectEvictedMediaKeys,
} from '../src/services/cache/cache-budget.ts';
import { ConnectivityStore } from '../src/services/network/connectivity-store.ts';
import { shouldShowFullScreenOffline } from '../src/services/network/offline-routing.ts';

describe('Offline Behavior — Home-only 300 MB cache, full-screen offline & recovery', () => {
  it('enforces a 300 MB global cache limit across Home/Status data', () => {
    assert.equal(MAX_SHARED_CACHE_BYTES, 300 * 1024 * 1024);
    assert.equal(
      MAX_MEDIA_CACHE_BYTES,
      300 * 1024 * 1024 - METADATA_RESERVE_BYTES
    );
    assert.equal(isHomeCacheScope('status'), true);
    assert.equal(isHomeCacheScope('shared'), true);
    assert.equal(isHomeCacheScope('chat'), false);
  });

  it('evicts expired and least-recently-used entries when exceeding 300 MB budget', () => {
    const now = 1_000_000;
    const entries = [
      {
        key: 'status-old',
        scope: 'status',
        sizeBytes: 120 * 1024 * 1024,
        lastAccessedAt: 100,
        expiresAt: null,
      },
      {
        key: 'status-expired',
        scope: 'status',
        sizeBytes: 80 * 1024 * 1024,
        lastAccessedAt: 500,
        expiresAt: now - 1,
      },
      {
        key: 'status-recent',
        scope: 'status',
        sizeBytes: 90 * 1024 * 1024,
        lastAccessedAt: 900,
        expiresAt: null,
      },
    ];

    // Total = 290 MB. Adding 50 MB must evict expired first, then oldest LRU.
    const evicted = selectEvictedMediaKeys({
      entries,
      incomingBytes: 50 * 1024 * 1024,
      now,
    });

    assert.deepEqual(evicted, ['status-expired']);

    // Adding 150 MB must evict both expired and oldest LRU, keeping status-recent.
    const evictedMultiple = selectEvictedMediaKeys({
      entries,
      incomingBytes: 150 * 1024 * 1024,
      now,
    });
    assert.deepEqual(evictedMultiple, ['status-expired', 'status-old']);
  });

  it('keeps Home/Status accessible offline and shows full-screen offline on every other page', () => {
    // Home / Status feed stays accessible offline
    assert.equal(
      shouldShowFullScreenOffline({
        isOffline: true,
        pathname: '/',
        activeTab: 'status',
        hasViewingUser: false,
      }),
      false
    );

    // Every other Home tab and viewingUser shows full-screen offline
    for (const tab of ['chat', 'contacts', 'profile']) {
      assert.equal(
        shouldShowFullScreenOffline({
          isOffline: true,
          pathname: '/',
          activeTab: tab,
          hasViewingUser: false,
        }),
        true
      );
    }
    assert.equal(
      shouldShowFullScreenOffline({
        isOffline: true,
        pathname: '/',
        activeTab: 'status',
        hasViewingUser: true,
      }),
      true
    );

    // Every other route shows full-screen offline
    for (const route of [
      '/chat/123',
      '/notifications',
      '/settings',
      '/mutual',
      '/status-search',
      '/dashboard',
      '/verified-profile',
    ]) {
      assert.equal(
        shouldShowFullScreenOffline({
          isOffline: true,
          pathname: route,
        }),
        true
      );
    }
  });

  it('restores normal pages automatically when internet returns and ignores Socket.IO-only disconnects', async () => {
    const store = new ConnectivityStore();
    store.setProbeFn(async () => true);

    store.setDeviceOnline(true);
    store.setSocketConnected(true);
    assert.equal(
      shouldShowFullScreenOffline({
        isOffline: store.getSnapshot().isOffline,
        pathname: '/chat/123',
      }),
      false
    );

    // Temporary Socket.IO disconnect does NOT trigger offline screen
    store.setSocketConnected(false);
    assert.equal(store.getSnapshot().isOffline, false);
    assert.equal(
      shouldShowFullScreenOffline({
        isOffline: store.getSnapshot().isOffline,
        pathname: '/settings',
      }),
      false
    );

    // Device offline triggers full-screen offline on non-Home pages
    store.setDeviceOnline(false);
    assert.equal(store.getSnapshot().isOffline, true);
    assert.equal(
      shouldShowFullScreenOffline({
        isOffline: store.getSnapshot().isOffline,
        pathname: '/settings',
      }),
      true
    );
    assert.equal(
      shouldShowFullScreenOffline({
        isOffline: store.getSnapshot().isOffline,
        pathname: '/',
        activeTab: 'status',
      }),
      false
    );

    // Internet returns -> automatically restores pages
    store.setDeviceOnline(true);
    assert.equal(store.getSnapshot().isOffline, false);
    assert.equal(
      shouldShowFullScreenOffline({
        isOffline: store.getSnapshot().isOffline,
        pathname: '/settings',
      }),
      false
    );

    store.resetForTests();
  });
});
