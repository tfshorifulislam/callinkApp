import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import {
  STATUS_VIEW_BATCH_SIZE,
  StatusViewBatchCoordinator,
  clearSessionSubmittedViewsForTests,
  emitStatusViewIncrements,
  extractCountedPostIds,
  formatCompactCount,
  normalizeBatchViewResponse,
  subscribeStatusViewCounts,
  subscribeStatusViewIncrements,
} from '../src/services/api/status-views.ts';

function makePost(id, userId = 'author-2') {
  return {
    id,
    userId,
    type: 'text',
    textContent: `Post ${id}`,
    backgroundColor: null,
    imageUrl: null,
    visibility: 'public',
    expiresAt: '2026-12-30T00:00:00.000Z',
    createdAt: '2026-12-23T00:00:00.000Z',
    viewCount: 0,
    author: {
      id: userId,
      name: 'User',
      username: 'user',
      avatarUrl: null,
    },
  };
}

function makeRangePosts(count, prefix = 'post', userId = 'author-2') {
  return Array.from({ length: count }, (_, idx) =>
    makePost(`${prefix}-${idx + 1}`, userId)
  );
}

function createMemoryDiskStorage(initial = null) {
  let rawJson = initial ? JSON.stringify(initial) : null;
  const writes = [];
  return {
    adapter: {
      load: async () => (rawJson ? JSON.parse(rawJson) : null),
      save: async (snapshot) => {
        const cloned = JSON.parse(JSON.stringify(snapshot));
        writes.push(cloned);
        rawJson = JSON.stringify(cloned);
      },
    },
    read: () => (rawJson ? JSON.parse(rawJson) : null),
    writes,
  };
}

describe('Unique Post Views Formatter, 100-Batch Queue, Persistence & Retries', () => {
  beforeEach(() => {
    clearSessionSubmittedViewsForTests();
  });

  it('formats view counts compactly without trailing zeros or unit overflow', () => {
    assert.equal(formatCompactCount(undefined), '0');
    assert.equal(formatCompactCount(0), '0');
    assert.equal(formatCompactCount(42), '42');
    assert.equal(formatCompactCount(999), '999');
    assert.equal(formatCompactCount(1000), '1K');
    assert.equal(formatCompactCount(1200), '1.2K');
    assert.equal(formatCompactCount(1299), '1.3K');
    assert.equal(formatCompactCount(1999), '2K');
    assert.equal(formatCompactCount(4000), '4K');
    assert.equal(formatCompactCount(10_000), '10K');
    assert.equal(formatCompactCount(100_000), '100K');
    assert.equal(formatCompactCount(999_999), '1M');
    assert.equal(formatCompactCount(1_000_000), '1M');
    assert.equal(formatCompactCount(1_250_000), '1.3M');
    assert.equal(formatCompactCount(10_000_000), '10M');
    assert.equal(formatCompactCount(1_000_000_000), '1B');
  });

  it('normalizes returned viewCounts from batch response payloads', () => {
    assert.deepEqual(
      normalizeBatchViewResponse({
        success: true,
        data: { viewCounts: { p1: 12, p2: 1200 } },
      }),
      { p1: 12, p2: 1200 }
    );
    assert.deepEqual(
      normalizeBatchViewResponse({
        data: {
          updated: [
            { postId: 'p1', viewCount: 5 },
            { id: 'p2', viewCount: 9 },
          ],
        },
      }),
      { p1: 5, p2: 9 }
    );
    assert.deepEqual(normalizeBatchViewResponse({ success: true, data: {} }), {});
  });

  it('accumulates 100 unique eligible IDs before flushing, excludes own posts, and prevents duplicates across screens', async () => {
    assert.equal(STATUS_VIEW_BATCH_SIZE, 100);
    const disk = createMemoryDiskStorage();
    const batches = [];
    const receivedUpdates = [];
    const unsub = subscribeStatusViewCounts((counts) => {
      receivedUpdates.push(counts);
    });

    const backendSubmit = async (postIds) => {
      batches.push(postIds);
      return { 'post-1': 11, 'post-100': 1200 };
    };

    const feedCoordinator = new StatusViewBatchCoordinator({
      currentUserId: 'viewer-1',
      dwellMs: 0,
      persistence: disk.adapter,
      submitBatch: backendSubmit,
    });

    const profileCoordinator = new StatusViewBatchCoordinator({
      currentUserId: 'viewer-1',
      dwellMs: 0,
      persistence: disk.adapter,
      submitBatch: backendSubmit,
    });

    // Own posts ignored; 96 posts viewed on feed, switching tabs keeps pending queue without flushing < 100
    feedCoordinator.updateVisibleItems([
      makePost('own-1', 'viewer-1'),
      makePost('own-2', 'viewer-1'),
      ...makeRangePosts(96, 'post', 'author-2'),
    ]);
    feedCoordinator.setPaneActive(false);

    // Profile sees overlapping + 3 more unique posts (total = 99 unique)
    profileCoordinator.updateVisibleItems([
      makePost('post-1', 'author-2'),
      makePost('post-2', 'author-2'),
      makePost('post-97', 'author-3'),
      makePost('post-98', 'author-3'),
      makePost('post-99', 'author-3'),
    ]);

    await new Promise((r) => setTimeout(r, 40));
    assert.equal(batches.length, 0);
    assert.equal(feedCoordinator.getPendingCount(), 99);
    assert.equal(disk.read()?.postIds.length, 99);

    // 100th unique post triggers exactly one batch request of 100 IDs
    profileCoordinator.updateVisibleItems([makePost('post-100', 'author-3')]);
    await new Promise((r) => setTimeout(r, 40));

    unsub();
    assert.equal(batches.length, 1);
    assert.equal(batches[0].length, 100);
    assert.deepEqual(receivedUpdates, [{ 'post-1': 11, 'post-100': 1200 }]);
    assert.deepEqual(disk.read()?.postIds, []);

    // Viewing any of those 100 again across Feed or Profile is skipped
    feedCoordinator.setPaneActive(true);
    feedCoordinator.updateVisibleItems(makeRangePosts(100, 'post', 'author-2'));
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(batches.length, 1);
    assert.equal(feedCoordinator.getPendingCount(), 0);

    feedCoordinator.dispose();
    profileCoordinator.dispose();
  });

  it('requires dwell threshold while pane is active and restores persisted IDs after unexpected restart', async () => {
    const disk = createMemoryDiskStorage();
    const batches = [];

    const firstSession = new StatusViewBatchCoordinator({
      currentUserId: 'viewer-1',
      dwellMs: 40,
      persistence: disk.adapter,
      submitBatch: async (postIds) => {
        batches.push(postIds);
        return {};
      },
    });

    // Hidden pane does not queue
    firstSession.setPaneActive(false);
    firstSession.updateVisibleItems([makePost('hidden-1')]);
    await new Promise((r) => setTimeout(r, 60));

    // Flick past quick-skip before 40ms dwell -> dropped; stayed posts -> queued
    firstSession.setPaneActive(true);
    firstSession.updateVisibleItems([makePost('quick-skip')]);
    await new Promise((r) => setTimeout(r, 15));
    firstSession.updateVisibleItems([makePost('kept-1'), makePost('kept-2')]);
    await new Promise((r) => setTimeout(r, 60));

    assert.equal(batches.length, 0);
    assert.deepEqual(disk.read()?.postIds, ['kept-1', 'kept-2']);

    // Simulate OS kill / abrupt restart before clean close or background
    clearSessionSubmittedViewsForTests();

    const restartedSession = new StatusViewBatchCoordinator({
      currentUserId: 'viewer-1',
      dwellMs: 0,
      persistence: disk.adapter,
      submitBatch: async (postIds) => {
        batches.push(postIds);
        return {};
      },
    });

    // Add 98 more unique posts (2 restored + 98 new = 100)
    restartedSession.updateVisibleItems(makeRangePosts(98, 'new'));
    await new Promise((r) => setTimeout(r, 50));
    restartedSession.dispose();

    assert.equal(batches.length, 1);
    assert.equal(batches[0].length, 100);
    assert.equal(batches[0][0], 'kept-1');
    assert.equal(batches[0][1], 'kept-2');
    assert.deepEqual(disk.read()?.postIds, []);
  });

  it('flushes partial 1-99 batches on background and on close, retains failed IDs until success, and retries safely', async () => {
    const disk = createMemoryDiskStorage();
    let failRequest = true;
    const batches = [];

    const coordinator = new StatusViewBatchCoordinator({
      currentUserId: 'viewer-1',
      dwellMs: 0,
      persistence: disk.adapter,
      submitBatch: async (postIds) => {
        batches.push(postIds);
        if (failRequest) {
          throw new Error('Network offline');
        }
        return { 'bg-1': 5, 'bg-2': 9 };
      },
    });

    coordinator.updateVisibleItems([makePost('bg-1'), makePost('bg-2')]);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(disk.read()?.postIds, ['bg-1', 'bg-2']);

    // Going to background flushes partial batch (< 100), which fails here
    coordinator.setAppActive(false);
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(batches.length, 1);
    assert.deepEqual(batches[0], ['bg-1', 'bg-2']);
    assert.deepEqual(disk.read(), {
      postIds: ['bg-1', 'bg-2'],
      retryPending: true,
    });

    // App restarts while failed partial batch was stored -> retries once active, keeping IDs on disk while in-flight
    clearSessionSubmittedViewsForTests();
    failRequest = false;
    let gate;
    const gatePromise = new Promise((r) => {
      gate = r;
    });
    const retriedBatches = [];
    const resumedSession = new StatusViewBatchCoordinator({
      currentUserId: 'viewer-1',
      dwellMs: 0,
      persistence: disk.adapter,
      submitBatch: async (postIds) => {
        retriedBatches.push(postIds);
        await gatePromise;
        return { 'bg-1': 5, 'bg-2': 9 };
      },
    });

    await new Promise((r) => setTimeout(r, 25));
    assert.equal(retriedBatches.length, 1);
    assert.deepEqual(retriedBatches[0], ['bg-1', 'bg-2']);
    assert.deepEqual(disk.read()?.postIds, ['bg-1', 'bg-2']);

    gate();
    await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(disk.read(), { postIds: [], retryPending: false });

    // Clean close (last coordinator unmount) with 3 partial IDs flushes immediately
    const closeBatches = [];
    const closingSession = new StatusViewBatchCoordinator({
      currentUserId: 'viewer-2',
      dwellMs: 0,
      persistence: createMemoryDiskStorage().adapter,
      submitBatch: async (postIds) => {
        closeBatches.push(postIds);
        return {};
      },
    });
    closingSession.updateVisibleItems(makeRangePosts(3, 'close'));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(closeBatches.length, 0);

    closingSession.dispose();
    await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(closeBatches, [['close-1', 'close-2', 'close-3']]);

    resumedSession.dispose();
  });

  it('prevents simultaneous duplicate batch requests under concurrent threshold and background triggers', async () => {
    const disk = createMemoryDiskStorage();
    let activeRequests = 0;
    let maxConcurrent = 0;
    const batches = [];

    const submitMock = async (postIds) => {
      activeRequests += 1;
      if (activeRequests > maxConcurrent) {
        maxConcurrent = activeRequests;
      }
      batches.push(postIds);
      await new Promise((r) => setTimeout(r, 25));
      activeRequests -= 1;
      return {};
    };

    const feedCoordinator = new StatusViewBatchCoordinator({
      currentUserId: 'viewer-1',
      dwellMs: 0,
      persistence: disk.adapter,
      submitBatch: submitMock,
    });

    const profileCoordinator = new StatusViewBatchCoordinator({
      currentUserId: 'viewer-1',
      dwellMs: 0,
      persistence: disk.adapter,
      submitBatch: submitMock,
    });

    // Queue 105 posts (chunk 1 = 100), then immediately background both coordinators for remaining 5
    feedCoordinator.updateVisibleItems(makeRangePosts(105, 'conc'));
    feedCoordinator.setAppActive(false);
    profileCoordinator.setAppActive(false);

    await new Promise((r) => setTimeout(r, 100));
    feedCoordinator.dispose();
    profileCoordinator.dispose();

    assert.equal(maxConcurrent, 1);
    assert.equal(batches.length, 2);
    assert.equal(batches[0].length, 100);
    assert.equal(batches[1].length, 5);
    assert.deepEqual(disk.read(), { postIds: [], retryPending: false });
  });

  it('extracts countedPostIds from backend batch response and notifies increment subscribers once', () => {
    assert.deepEqual(
      extractCountedPostIds({
        success: true,
        countedPostIds: ['reel-1', 'reel-2', 'reel-1'],
      }),
      ['reel-1', 'reel-2']
    );
    assert.deepEqual(extractCountedPostIds({ success: true }), []);

    const received = [];
    const unsub = subscribeStatusViewIncrements((ids) => {
      received.push(Array.from(ids));
    });
    emitStatusViewIncrements(['reel-1', 'reel-2']);
    unsub();
    emitStatusViewIncrements(['reel-3']);

    assert.deepEqual(received, [['reel-1', 'reel-2']]);
  });
});
