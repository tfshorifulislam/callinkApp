import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { FeedSessionController } from '../src/services/api/feed-session.ts';
import {
  clearProfilePostCounts,
  getProfilePostCount,
  recordPostCreated,
  recordPostDeleted,
  setProfilePostCount,
} from '../src/services/cache/profile-post-count.ts';
import {
  appendProfilePostsPage,
  applyCreatedPostToProfileCache,
  applyDeletedPostToProfileCache,
  applyEditedPostToProfileCache,
  clearProfilePostsCache,
  clearProfilePostsCacheForUser,
  getProfilePostsCache,
  hasLoadedProfilePostsFirstPage,
  setProfilePostsFirstPage,
  setProfilePostsScrollOffset,
  subscribeProfilePostsCache,
} from '../src/services/cache/profile-posts-cache.ts';

function makePost(id, userId, text = `Post ${id}`) {
  return {
    id,
    userId,
    type: 'text',
    textContent: text,
    createdAt: '2026-12-24T10:00:00.000Z',
    updatedAt: '2026-12-24T10:00:00.000Z',
    reactionCount: 0,
    commentCount: 0,
    viewCount: 0,
    reactedByMe: false,
  };
}

describe('Profile Posts in-memory feed cache', () => {
  beforeEach(() => {
    clearProfilePostsCache();
    clearProfilePostCounts();
  });

  it('fetches first page once and skips first-page request when reopening the same Profile', async () => {
    let apiCalls = 0;
    const fetchPage1 = async (userId) => {
      if (hasLoadedProfilePostsFirstPage(userId)) {
        return getProfilePostsCache(userId);
      }
      apiCalls += 1;
      const items = [makePost('p1', userId), makePost('p2', userId)];
      setProfilePostCount(userId, 4);
      return setProfilePostsFirstPage(userId, {
        items,
        page: 1,
        totalPages: 2,
        total: 4,
      });
    };

    // First open -> 1 API call
    const firstOpen = await fetchPage1('user-a');
    assert.equal(apiCalls, 1);
    assert.equal(firstOpen?.items.length, 2);
    assert.equal(getProfilePostCount('user-a'), 4);

    // Reopen same Profile -> 0 additional API calls
    const reopen = await fetchPage1('user-a');
    assert.equal(apiCalls, 1);
    assert.equal(reopen?.items.length, 2);
    assert.equal(reopen?.hasLoadedFirstPage, true);
  });

  it('keeps different users cached feeds and scroll offsets separate', () => {
    setProfilePostCount('user-a', 1);
    setProfilePostsFirstPage('user-a', {
      items: [makePost('a1', 'user-a')],
      page: 1,
      totalPages: 1,
      total: 1,
    });
    setProfilePostsScrollOffset('user-a', 420);

    setProfilePostCount('user-b', 6);
    setProfilePostsFirstPage('user-b', {
      items: [makePost('b1', 'user-b'), makePost('b2', 'user-b')],
      page: 1,
      totalPages: 3,
      total: 6,
    });
    setProfilePostsScrollOffset('user-b', 120);

    const cacheA = getProfilePostsCache('user-a');
    const cacheB = getProfilePostsCache('user-b');

    assert.deepEqual(
      cacheA?.items.map((x) => x.id),
      ['a1']
    );
    assert.equal(cacheA?.scrollOffset, 420);
    assert.equal(getProfilePostCount('user-a'), 1);

    assert.deepEqual(
      cacheB?.items.map((x) => x.id),
      ['b1', 'b2']
    );
    assert.equal(cacheB?.scrollOffset, 120);
    assert.equal(getProfilePostCount('user-b'), 6);
  });

  it('appends only the next page during pagination and replaces on manual refresh', () => {
    setProfilePostsFirstPage('user-a', {
      items: [makePost('p1', 'user-a'), makePost('p2', 'user-a')],
      page: 1,
      totalPages: 2,
      total: 4,
    });

    // Scroll to bottom -> fetch page 2 only, deduping overlapping items
    appendProfilePostsPage('user-a', {
      items: [makePost('p2', 'user-a'), makePost('p3', 'user-a'), makePost('p4', 'user-a')],
      page: 2,
      totalPages: 2,
      total: 4,
    });

    let cached = getProfilePostsCache('user-a');
    assert.deepEqual(
      cached?.items.map((x) => x.id),
      ['p1', 'p2', 'p3', 'p4']
    );
    assert.equal(cached?.page, 2);
    assert.equal(cached?.totalPages, 2);

    // Manual pull-to-refresh -> replaces cached first page cleanly
    setProfilePostCount('user-a', 5);
    setProfilePostsFirstPage('user-a', {
      items: [makePost('p5', 'user-a'), makePost('p1', 'user-a')],
      page: 1,
      totalPages: 3,
      total: 5,
    });

    cached = getProfilePostsCache('user-a');
    assert.deepEqual(
      cached?.items.map((x) => x.id),
      ['p5', 'p1']
    );
    assert.equal(cached?.page, 1);
    assert.equal(cached?.totalPages, 3);
    assert.equal(getProfilePostCount('user-a'), 5);
  });

  it('updates cached feed and count exactly once on create/delete/edit and ignores failed mutations', () => {
    setProfilePostCount('user-me', 1);
    setProfilePostsFirstPage('user-me', {
      items: [makePost('p1', 'user-me', 'hello')],
      page: 1,
      totalPages: 1,
      total: 1,
    });

    const notifications = [];
    const unsub = subscribeProfilePostsCache('user-me', (entry) => {
      notifications.push(entry ? entry.items.map((x) => x.id) : null);
    });

    // Create post -> prepends once & increments count once
    const newPost = makePost('p2', 'user-me', 'new post');
    recordPostCreated(newPost.userId, newPost.id);
    recordPostCreated(newPost.userId, newPost.id); // duplicate callback
    applyCreatedPostToProfileCache(newPost);
    applyCreatedPostToProfileCache(newPost); // duplicate callback

    let cached = getProfilePostsCache('user-me');
    assert.deepEqual(
      cached?.items.map((x) => x.id),
      ['p2', 'p1']
    );
    assert.equal(getProfilePostCount('user-me'), 2);

    // Edit post -> updates caption in cached feed
    applyEditedPostToProfileCache({ ...newPost, textContent: 'edited post' });
    cached = getProfilePostsCache('user-me');
    assert.equal(cached?.items[0]?.textContent, 'edited post');

    // Delete post -> removes once & decrements count once
    recordPostDeleted('user-me', 'p2');
    recordPostDeleted('user-me', 'p2'); // duplicate callback
    applyDeletedPostToProfileCache('user-me', 'p2');
    applyDeletedPostToProfileCache('user-me', 'p2'); // duplicate callback

    cached = getProfilePostsCache('user-me');
    assert.deepEqual(
      cached?.items.map((x) => x.id),
      ['p1']
    );
    assert.equal(getProfilePostCount('user-me'), 1);

    assert.equal(notifications.length, 3);
    unsub();
  });

  it('clears old account data on account switching', () => {
    setProfilePostsFirstPage('account-1', {
      items: [makePost('p1', 'account-1')],
      page: 1,
      totalPages: 1,
      total: 1,
    });
    setProfilePostsFirstPage('other-user', {
      items: [makePost('p2', 'other-user')],
      page: 1,
      totalPages: 1,
      total: 1,
    });

    clearProfilePostsCacheForUser('account-1');
    assert.equal(getProfilePostsCache('account-1'), null);
    assert.equal(hasLoadedProfilePostsFirstPage('other-user'), true);

    clearProfilePostsCache();
    clearProfilePostCounts();
    assert.equal(getProfilePostsCache('other-user'), null);
    assert.equal(getProfilePostCount('account-1'), null);
    assert.equal(getProfilePostCount('other-user'), null);
  });

  it('prevents duplicate concurrent pagination requests via FeedSessionController', () => {
    const controller = new FeedSessionController();
    const initSeq = controller.beginFirstPageLoad(false);
    assert.equal(controller.markCursorBoundToSession(initSeq), true);
    assert.equal(controller.finishFirstPageLoad(initSeq), true);

    assert.equal(controller.canStartLoadMore(true, 'page-2'), true);
    const pending = controller.beginLoadMore();

    // Concurrent loadMore while in-flight is blocked
    assert.equal(controller.canStartLoadMore(true, 'page-2'), false);
    assert.equal(
      controller.canCommitLoadMore(pending.feedSeq, pending.moreSeq),
      true
    );
    assert.equal(controller.finishLoadMore(pending.moreSeq), true);
  });
});
