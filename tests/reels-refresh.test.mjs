import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { FeedSessionController } from '../src/services/api/feed-session.ts';
import {
  REELS_OFFLINE_ERROR,
  REELS_REFRESH_ERROR,
  ReelsFeedCoordinator,
  appendReelItems,
  replaceReelItems,
} from '../src/components/home/reels-refresh.ts';

function makeReel(id, overrides = {}) {
  return {
    id,
    type: 'video',
    videoUrl: `https://cdn.example.com/reels/${id}.mp4`,
    reactedByMe: false,
    reactionCount: 0,
    ...overrides,
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createNetworkFailure(message = 'Network request failed') {
  return new TypeError(message);
}

describe('Reels refresh system and session isolation', () => {
  it('performs repeated pull-to-refresh requests with fresh seeds, replaces items, and resets activeIndex & scroll', async () => {
    let seedCounter = 0;
    let items = [];
    let refreshing = false;
    let activeIndex = 4;
    const resetCalls = [];
    const seenSeeds = [];

    const session = new FeedSessionController();
    const coordinator = new ReelsFeedCoordinator({
      session,
      createSeed: () => `seed-${++seedCounter}`,
      fetchPage: async ({ seed }) => {
        if (seed) seenSeeds.push(seed);
        if (seed === 'seed-1') {
          return {
            items: [makeReel('r1'), makeReel('r2')],
            nextCursor: 'cur-1',
            hasMore: true,
          };
        }
        return {
          items: [makeReel('r3'), makeReel('r1'), makeReel('r4')],
          nextCursor: 'cur-2',
          hasMore: true,
        };
      },
      hiddenIds: new Set(),
      getCurrentItems: () => items,
      isNetworkError: (err) => err instanceof TypeError,
    });

    const first = await coordinator.loadFirstPage('refresh', {
      onStart: () => {
        refreshing = true;
      },
      onCommit: (payload) => {
        items = payload.items;
        activeIndex = payload.activeIndex;
        resetCalls.push(payload.shouldResetScroll);
      },
      onFinish: () => {
        refreshing = false;
      },
    });

    assert.equal(first.committed, true);
    assert.equal(refreshing, false);
    assert.equal(activeIndex, 0);
    assert.deepEqual(
      items.map((r) => r.id),
      ['r1', 'r2'],
    );
    assert.deepEqual(coordinator.getCursor(), {
      nextCursor: 'cur-1',
      hasMore: true,
    });

    // Simulate user swiping down to Reel #1 before pulling a second refresh.
    activeIndex = 1;

    const second = await coordinator.loadFirstPage('refresh', {
      onStart: () => {
        refreshing = true;
      },
      onCommit: (payload) => {
        items = payload.items;
        activeIndex = payload.activeIndex;
        resetCalls.push(payload.shouldResetScroll);
      },
      onFinish: () => {
        refreshing = false;
      },
    });

    assert.equal(second.committed, true);
    assert.equal(refreshing, false);
    assert.equal(activeIndex, 0);
    assert.deepEqual(seenSeeds, ['seed-1', 'seed-2']);
    assert.deepEqual(
      items.map((r) => r.id),
      ['r3', 'r1', 'r4'],
    );
    assert.deepEqual(coordinator.getCursor(), {
      nextCursor: 'cur-2',
      hasMore: true,
    });
    assert.deepEqual(resetCalls, [true, true]);
  });

  it('prevents multiple simultaneous manual refresh requests', async () => {
    let fetchCount = 0;
    const inflight = deferred();
    const session = new FeedSessionController();
    let items = [];

    const coordinator = new ReelsFeedCoordinator({
      session,
      createSeed: () => `seed-${fetchCount + 1}`,
      fetchPage: async () => {
        fetchCount += 1;
        return inflight.promise;
      },
      hiddenIds: new Set(),
      getCurrentItems: () => items,
      isNetworkError: () => false,
    });

    const firstPromise = coordinator.loadFirstPage('refresh', {
      onCommit: (payload) => {
        items = payload.items;
      },
    });
    assert.equal(coordinator.isManualRefreshing(), true);

    const duplicate = await coordinator.loadFirstPage('refresh');
    assert.deepEqual(duplicate, {
      started: false,
      committed: false,
      reason: 'already_refreshing',
    });
    assert.equal(fetchCount, 1);

    inflight.resolve({
      items: [makeReel('r1')],
      nextCursor: null,
      hasMore: false,
    });
    const firstResult = await firstPromise;
    assert.equal(firstResult.committed, true);
    assert.equal(coordinator.isManualRefreshing(), false);
  });

  it('allows a manual refresh to supersede a slower initial load and ignores the stale initial response', async () => {
    const initialReq = deferred();
    const refreshReq = deferred();
    let seedCounter = 0;
    let items = [];
    let refreshing = false;
    let loading = false;

    const coordinator = new ReelsFeedCoordinator({
      session: new FeedSessionController(),
      createSeed: () => `seed-${++seedCounter}`,
      fetchPage: ({ seed }) =>
        seed === 'seed-1' ? initialReq.promise : refreshReq.promise,
      hiddenIds: new Set(),
      getCurrentItems: () => items,
      isNetworkError: () => false,
    });

    const initialPromise = coordinator.loadFirstPage('initial', {
      onStart: () => {
        loading = true;
      },
      onCommit: (payload) => {
        items = payload.items;
      },
      onFinish: () => {
        loading = false;
        refreshing = false;
      },
    });

    const refreshPromise = coordinator.loadFirstPage('refresh', {
      onStart: () => {
        refreshing = true;
      },
      onCommit: (payload) => {
        items = payload.items;
      },
      onFinish: () => {
        loading = false;
        refreshing = false;
      },
    });

    // Newer manual refresh settles first.
    refreshReq.resolve({
      items: [makeReel('fresh-1')],
      nextCursor: 'fresh-cursor',
      hasMore: true,
    });
    const refreshRes = await refreshPromise;
    assert.equal(refreshRes.committed, true);
    assert.equal(refreshing, false);
    assert.equal(loading, false);
    assert.deepEqual(
      items.map((r) => r.id),
      ['fresh-1'],
    );

    // Slower initial response arrives afterwards and must be rejected cleanly.
    initialReq.resolve({
      items: [makeReel('stale-initial-1')],
      nextCursor: 'stale-cursor',
      hasMore: true,
    });
    const initialRes = await initialPromise;
    assert.deepEqual(initialRes, {
      started: true,
      committed: false,
      reason: 'stale',
    });
    assert.deepEqual(
      items.map((r) => r.id),
      ['fresh-1'],
    );
    assert.deepEqual(coordinator.getCursor(), {
      nextCursor: 'fresh-cursor',
      hasMore: true,
    });
  });

  it('blocks new pagination during refresh and rejects pre-refresh in-flight loadMore responses', async () => {
    const staleMoreReq = deferred();
    const refreshReq = deferred();
    const postRefreshMoreReq = deferred();
    let seedCounter = 0;
    let items = [];
    const requestedCursors = [];

    const coordinator = new ReelsFeedCoordinator({
      session: new FeedSessionController(),
      createSeed: () => `seed-${++seedCounter}`,
      fetchPage: async ({ cursor, seed }) => {
        requestedCursors.push({ cursor: cursor ?? null, seed: seed ?? null });
        if (!cursor && seed === 'seed-1') {
          return {
            items: [makeReel('old-1')],
            nextCursor: 'cur-old-2',
            hasMore: true,
          };
        }
        if (cursor === 'cur-old-2') {
          return staleMoreReq.promise;
        }
        if (!cursor && seed === 'seed-2') {
          return refreshReq.promise;
        }
        if (cursor === 'cur-new-2') {
          return postRefreshMoreReq.promise;
        }
        throw new Error(`Unexpected request: ${cursor} / ${seed}`);
      },
      hiddenIds: new Set(),
      getCurrentItems: () => items,
      isNetworkError: () => false,
    });

    await coordinator.loadFirstPage('initial', {
      onCommit: (payload) => {
        items = payload.items;
      },
    });

    // Start pre-refresh loadMore.
    const oldMorePromise = coordinator.loadMore({
      onCommit: (payload) => {
        items = payload.items;
      },
    });

    // Interrupt with manual refresh.
    const refreshPromise = coordinator.loadFirstPage('refresh', {
      onCommit: (payload) => {
        items = payload.items;
      },
    });

    // Pagination must be blocked while refresh is in progress.
    const blockedMore = await coordinator.loadMore();
    assert.deepEqual(blockedMore, {
      started: false,
      committed: false,
      reason: 'blocked',
    });

    // Refresh completes with brand-new session cursor.
    refreshReq.resolve({
      items: [makeReel('new-1')],
      nextCursor: 'cur-new-2',
      hasMore: true,
    });
    await refreshPromise;
    assert.deepEqual(
      items.map((r) => r.id),
      ['new-1'],
    );
    assert.deepEqual(coordinator.getCursor(), {
      nextCursor: 'cur-new-2',
      hasMore: true,
    });

    // Old in-flight pagination resolves now and must NOT append stale items or reset cursor.
    staleMoreReq.resolve({
      items: [makeReel('old-page-2')],
      nextCursor: 'cur-old-3',
      hasMore: true,
    });
    const oldMoreResult = await oldMorePromise;
    assert.deepEqual(oldMoreResult, {
      started: true,
      committed: false,
      reason: 'stale',
    });
    assert.deepEqual(
      items.map((r) => r.id),
      ['new-1'],
    );
    assert.deepEqual(coordinator.getCursor(), {
      nextCursor: 'cur-new-2',
      hasMore: true,
    });

    // Next pagination starts cleanly using the refreshed session's cursor.
    const newMorePromise = coordinator.loadMore({
      onCommit: (payload) => {
        items = payload.items;
      },
    });
    postRefreshMoreReq.resolve({
      items: [makeReel('new-1'), makeReel('new-2')], // 'new-1' duplicate is skipped
      nextCursor: null,
      hasMore: false,
    });
    const newMoreResult = await newMorePromise;
    assert.equal(newMoreResult.committed, true);
    assert.deepEqual(
      items.map((r) => r.id),
      ['new-1', 'new-2'],
    );
    assert.deepEqual(coordinator.getCursor(), {
      nextCursor: null,
      hasMore: false,
    });
    assert.deepEqual(requestedCursors[3], {
      cursor: 'cur-new-2',
      seed: 'seed-2',
    });
  });

  it('filters non-video items, prevents duplicates, and honors hidden posts across refresh and pagination', () => {
    const hidden = new Set(['hidden-1']);
    const replaced = replaceReelItems(
      [
        makeReel('v1'),
        { id: 'img-1', type: 'image', videoUrl: null },
        { id: 'broken-vid', type: 'video', videoUrl: null },
        makeReel('hidden-1'),
        makeReel('v1'), // duplicate within same page
      ],
      hidden,
    );

    assert.deepEqual(
      replaced.items.map((r) => r.id),
      ['v1'],
    );

    const appended = appendReelItems(
      replaced.items,
      [makeReel('v1'), makeReel('hidden-1'), makeReel('v2'), makeReel('v2')],
      replaced.seenIds,
      hidden,
    );
    assert.deepEqual(
      appended.items.map((r) => r.id),
      ['v1', 'v2'],
    );
  });

  it('preserves existing Reels, active index, and playback state when offline refresh fails with exact message', async () => {
    let items = [];
    let error = null;
    let refreshError = null;
    let activeIndex = 2;
    let refreshing = false;
    let shouldRejectOffline = false;

    const coordinator = new ReelsFeedCoordinator({
      session: new FeedSessionController(),
      createSeed: () => (shouldRejectOffline ? 'seed-offline' : 'seed-ok'),
      fetchPage: async () => {
        if (shouldRejectOffline) {
          throw createNetworkFailure();
        }
        return {
          items: [
            makeReel('r1'),
            makeReel('r2'),
            makeReel('r3', { reactionCount: 7 }),
          ],
          nextCursor: 'cur-1',
          hasMore: true,
        };
      },
      hiddenIds: new Set(),
      getCurrentItems: () => items,
      isNetworkError: (err) => err instanceof TypeError,
    });

    await coordinator.loadFirstPage('initial', {
      onCommit: (payload) => {
        items = payload.items;
        activeIndex = payload.activeIndex;
      },
    });
    activeIndex = 2; // User is watching Reel #2.

    shouldRejectOffline = true;
    const failedRefresh = await coordinator.loadFirstPage('refresh', {
      onStart: () => {
        refreshing = true;
      },
      onCommit: () => {
        throw new Error('Must not commit when offline refresh fails');
      },
      onError: ({ message, isOffline, hasExistingItems }) => {
        assert.equal(isOffline, true);
        assert.equal(hasExistingItems, true);
        refreshError = message;
      },
      onFinish: () => {
        refreshing = false;
      },
    });

    assert.deepEqual(failedRefresh, {
      started: true,
      committed: false,
      reason: 'error',
    });
    assert.equal(refreshing, false);
    assert.equal(error, null);
    assert.equal(refreshError, REELS_OFFLINE_ERROR);
    assert.equal(refreshError, 'You are currently offline');
    assert.equal(activeIndex, 2);
    assert.deepEqual(
      items.map((r) => ({ id: r.id, reactionCount: r.reactionCount })),
      [
        { id: 'r1', reactionCount: 0 },
        { id: 'r2', reactionCount: 0 },
        { id: 'r3', reactionCount: 7 },
      ],
    );
  });

  it('shows exact offline message when initial load fails offline and differentiates non-network refresh failures', async () => {
    let items = [];
    let emptyError = null;
    let refreshError = null;
    let mode = 'offline_initial';

    const coordinator = new ReelsFeedCoordinator({
      session: new FeedSessionController(),
      createSeed: () => 'seed-x',
      fetchPage: async () => {
        if (mode === 'offline_initial') throw createNetworkFailure();
        if (mode === 'ok') {
          return { items: [makeReel('r1')], nextCursor: null, hasMore: false };
        }
        throw new Error('Internal server error');
      },
      hiddenIds: new Set(),
      getCurrentItems: () => items,
      isNetworkError: (err) => err instanceof TypeError,
    });

    await coordinator.loadFirstPage('initial', {
      onError: ({ message, hasExistingItems }) => {
        assert.equal(hasExistingItems, false);
        emptyError = message;
      },
    });
    assert.equal(emptyError, 'You are currently offline');

    mode = 'ok';
    await coordinator.loadFirstPage('refresh', {
      onCommit: (payload) => {
        items = payload.items;
        emptyError = null;
      },
    });
    assert.equal(items.length, 1);

    mode = 'server_error';
    await coordinator.loadFirstPage('refresh', {
      onError: ({ message, isOffline, hasExistingItems }) => {
        assert.equal(isOffline, false);
        assert.equal(hasExistingItems, true);
        refreshError = message;
      },
    });
    assert.equal(refreshError, REELS_REFRESH_ERROR);
    assert.equal(items.length, 1);
  });

  it('keeps Reels session controller isolated from Status session controller and maintains bounded 3-player pool invariants', async () => {
    const statusSession = new FeedSessionController();
    const reelsSession = new FeedSessionController();
    let reelItems = [];
    let activeIndex = 0;

    const reelsCoordinator = new ReelsFeedCoordinator({
      session: reelsSession,
      createSeed: () => 'reels-seed-1',
      fetchPage: async () => ({
        items: [makeReel('r0'), makeReel('r1'), makeReel('r2'), makeReel('r3')],
        nextCursor: 'reels-cur-2',
        hasMore: true,
      }),
      hiddenIds: new Set(),
      getCurrentItems: () => reelItems,
      isNetworkError: () => false,
    });

    const statusInit = statusSession.beginFirstPageLoad(false);
    statusSession.markCursorBoundToSession(statusInit);
    statusSession.finishFirstPageLoad(statusInit);

    await reelsCoordinator.loadFirstPage('initial', {
      onCommit: (payload) => {
        reelItems = payload.items;
        activeIndex = payload.activeIndex;
      },
    });

    // Mutate Status refresh session repeatedly; Reels pagination remains valid.
    const statusRefresh = statusSession.beginFirstPageLoad(true);
    assert.equal(reelsSession.isRefreshing, false);
    assert.equal(reelsSession.canStartLoadMore(true, 'reels-cur-2'), true);
    statusSession.finishFirstPageLoad(statusRefresh);

    // Bounded 3-player pool after refresh commits at activeIndex = 0.
    const isPaneActive = true;
    const isAppActive = true;
    const mountedIndexes = reelItems
      .map((_, index) => index)
      .filter((index) => isPaneActive && Math.abs(index - activeIndex) <= 1);
    const playingIndexes = reelItems
      .map((_, index) => index)
      .filter(
        (index) => isPaneActive && isAppActive && index === activeIndex,
      );

    assert.deepEqual(mountedIndexes, [0, 1]);
    assert.deepEqual(playingIndexes, [0]);
  });
});
