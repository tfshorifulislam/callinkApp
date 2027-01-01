import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  FeedTabState,
  appendFeedItems,
  getFeedInitKey,
} from '../src/services/api/feed-session.ts';
import {
  FEED_CACHE_SCOPES,
  getFeedCacheFileName,
  getFeedCacheMemoryExtra,
  normalizeFeedCacheScope,
} from '../src/services/cache/feed-cache-scope.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSource(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makePost(id, userId = 'user-a') {
  return {
    id,
    userId,
    type: 'text',
    textContent: `Post ${id}`,
    createdAt: '2026-12-24T10:00:00.000Z',
    updatedAt: '2026-12-24T10:00:00.000Z',
    reactionCount: 0,
    commentCount: 0,
    viewCount: 0,
    reactedByMe: false,
  };
}

function makeSnapshot(initKey, overrides = {}) {
  return {
    items: [],
    nextCursor: null,
    hasMore: false,
    error: null,
    ownOffline: false,
    loaded: true,
    initKey,
    blueskyCursor: null,
    blueskyHasMore: false,
    ...overrides,
  };
}

describe('Discover <-> Following tab switching', () => {
  it('keeps loaded Discover posts intact and restores them after visiting Following', () => {
    const userId = 'user-a';
    const tabs = new FeedTabState('discover');
    const discoverKey = getFeedInitKey(userId, 'discover', 0);
    const followingKey = getFeedInitKey(userId, 'following', 0);

    const discoverItems = [makePost('d1'), makePost('d2')];
    tabs.setLoadedInitKey('discover', discoverKey);
    tabs.saveSnapshot(
      'discover',
      makeSnapshot(discoverKey, {
        items: discoverItems,
        nextCursor: 'discover-page-2',
        hasMore: true,
      })
    );

    const toFollowing = tabs.activateTab('following');
    assert.equal(toFollowing.changed, true);
    assert.equal(toFollowing.previousTab, 'discover');
    assert.equal(toFollowing.restored, null);
    assert.equal(tabs.getSnapshot('discover')?.items.length, 2);

    const followingItems = [makePost('f1', 'user-b')];
    tabs.setLoadedInitKey('following', followingKey);
    tabs.saveSnapshot(
      'following',
      makeSnapshot(followingKey, {
        items: followingItems,
        nextCursor: 'following-page-2',
        hasMore: true,
      })
    );

    const backToDiscover = tabs.activateTab('discover');
    assert.equal(backToDiscover.changed, true);
    assert.deepEqual(
      backToDiscover.restored?.items.map((item) => item.id),
      ['d1', 'd2']
    );
    assert.equal(backToDiscover.restored?.nextCursor, 'discover-page-2');
    assert.equal(backToDiscover.restored?.hasMore, true);
    assert.equal(tabs.getSnapshot('following')?.nextCursor, 'following-page-2');
  });

  it('preserves each tab pagination cursor while the other tab loads more pages', () => {
    const userId = 'user-a';
    const tabs = new FeedTabState('discover');
    const discoverKey = getFeedInitKey(userId, 'discover', 0);
    const followingKey = getFeedInitKey(userId, 'following', 0);

    tabs.setLoadedInitKey('discover', discoverKey);
    const discover = tabs.getSession('discover');
    const discoverInitSeq = discover.beginFirstPageLoad(false);
    assert.equal(discover.markCursorBoundToSession(discoverInitSeq), true);
    assert.equal(discover.finishFirstPageLoad(discoverInitSeq), true);
    tabs.saveSnapshot(
      'discover',
      makeSnapshot(discoverKey, {
        items: [makePost('d1'), makePost('d2')],
        nextCursor: 'discover-page-2',
        hasMore: true,
      })
    );

    tabs.activateTab('following');
    tabs.setLoadedInitKey('following', followingKey);
    const following = tabs.getSession('following');
    const followingInitSeq = following.beginFirstPageLoad(false);
    assert.equal(following.markCursorBoundToSession(followingInitSeq), true);
    assert.equal(following.finishFirstPageLoad(followingInitSeq), true);

    const more = following.beginLoadMore();
    assert.equal(following.canCommitLoadMore(more.feedSeq, more.moreSeq), true);
    const followingItems = appendFeedItems(
      [makePost('f1', 'user-b')],
      [makePost('f2', 'user-b')]
    );
    assert.deepEqual(
      followingItems.map((item) => item.id),
      ['f1', 'f2']
    );
    following.finishLoadMore(more.moreSeq);
    tabs.saveSnapshot(
      'following',
      makeSnapshot(followingKey, {
        items: followingItems,
        nextCursor: 'following-page-3',
        hasMore: true,
      })
    );

    assert.equal(
      tabs.getSnapshot('discover')?.nextCursor,
      'discover-page-2'
    );
    assert.equal(discover.canStartLoadMore(true, 'discover-page-2'), true);

    const back = tabs.activateTab('discover');
    assert.equal(back.restored?.nextCursor, 'discover-page-2');
    assert.equal(tabs.getInitAction('discover', discoverKey, false), 'skip');
  });

  it('does not request page 1 again when returning to a loaded or in-flight tab', () => {
    const userId = 'user-a';
    const tabs = new FeedTabState('discover');
    const discoverKey = getFeedInitKey(userId, 'discover', 0);
    const followingKey = getFeedInitKey(userId, 'following', 0);

    tabs.setLoadedInitKey('discover', discoverKey);
    tabs.saveSnapshot('discover', makeSnapshot(discoverKey));
    assert.equal(tabs.getInitAction('discover', discoverKey, false), 'skip');

    const toFollowing = tabs.activateTab('following');
    assert.equal(toFollowing.restored, null);
    assert.equal(
      tabs.getInitAction('following', followingKey, false),
      'load'
    );

    tabs.setInFlightInitKey('following', followingKey);
    assert.equal(
      tabs.getInitAction('following', followingKey, false),
      'skip'
    );

    const back = tabs.activateTab('discover');
    assert.equal(back.session, tabs.getSession('discover'));
    assert.equal(tabs.getInitAction('discover', discoverKey, false), 'skip');

    assert.equal(tabs.getInitAction('discover', discoverKey, true), 'offline-cache');
    assert.equal(
      tabs.getInitAction('following', followingKey, true),
      'load'
    );

    // Unchanged refresh key: same tab activation is a no-op and keeps the epoch.
    const epochBefore = tabs.getEpoch();
    const noOp = tabs.activateTab('discover');
    assert.equal(noOp.changed, false);
    assert.equal(tabs.getEpoch(), epochBefore);

    // A new refresh key invalidates the loaded key for that tab only.
    const refreshedDiscoverKey = getFeedInitKey(userId, 'discover', 1);
    assert.equal(
      tabs.getInitAction('discover', refreshedDiscoverKey, false),
      'load'
    );
  });

  it('rejects stale page-1 and page-more responses after a tab switch even when sequence numbers collide', () => {
    const userId = 'user-a';
    const tabs = new FeedTabState('discover');

    // Discover starts pagination before the user switches tabs.
    const staleFirstPageTicket = tabs.beginRequest('discover');
    const discoverSession = staleFirstPageTicket.session;
    const stalePageSeq = discoverSession.beginFirstPageLoad(true);
    assert.equal(discoverSession.markCursorBoundToSession(stalePageSeq), true);
    assert.equal(discoverSession.finishFirstPageLoad(stalePageSeq), true);
    const staleMore = discoverSession.beginLoadMore();
    const staleMoreTicket = tabs.beginRequest('discover');

    // Following gets a fresh controller with identical numeric generations.
    tabs.activateTab('following');
    const followingSession = tabs.getSession('following');
    const followingSeq = followingSession.beginFirstPageLoad(true);
    assert.equal(followingSession.markCursorBoundToSession(followingSeq), true);
    assert.equal(followingSession.finishFirstPageLoad(followingSeq), true);
    const followingMore = followingSession.beginLoadMore();

    assert.equal(stalePageSeq, followingSeq);
    assert.deepEqual(staleMore, followingMore);
    // This is exactly why a session-only generation check is unsafe.
    assert.equal(
      followingSession.canCommitFirstPage(stalePageSeq),
      true
    );
    assert.equal(
      followingSession.canCommitLoadMore(staleMore.feedSeq, staleMore.moreSeq),
      true
    );

    // The activation ticket rejects both stale responses.
    assert.equal(tabs.isRequestCurrent(staleFirstPageTicket), false);
    assert.equal(tabs.isRequestCurrent(staleMoreTicket), false);
    const followingTicket = tabs.beginRequest('following');
    assert.equal(tabs.isRequestCurrent(followingTicket), true);

    // Returning to Discover still rejects responses from the old activation.
    tabs.activateTab('discover');
    assert.equal(tabs.isRequestCurrent(staleFirstPageTicket), false);
    assert.equal(tabs.isRequestCurrent(staleMoreTicket), false);
    assert.equal(tabs.isRequestCurrent(followingTicket), false);
  });

  it('keeps an independent feed session and cache scope for each tab', () => {
    const tabs = new FeedTabState('discover');
    assert.notEqual(tabs.getSession('discover'), tabs.getSession('following'));

    const discover = tabs.getSession('discover');
    const following = tabs.getSession('following');
    const discoverSeq = discover.beginFirstPageLoad(false);
    discover.markCursorBoundToSession(discoverSeq);
    discover.finishFirstPageLoad(discoverSeq);
    const followingSeq = following.beginFirstPageLoad(false);
    following.markCursorBoundToSession(followingSeq);
    following.finishFirstPageLoad(followingSeq);

    const discoverMore = discover.beginLoadMore();
    assert.equal(discover.isLoadingMore, true);
    assert.equal(following.isLoadingMore, false);
    assert.equal(following.canStartLoadMore(true, 'following-page-2'), true);
    assert.equal(discover.canCommitLoadMore(discoverMore.feedSeq, discoverMore.moreSeq), true);
    discover.finishLoadMore(discoverMore.moreSeq);

    assert.equal(normalizeFeedCacheScope('discover'), 'discover');
    assert.equal(normalizeFeedCacheScope('following'), 'following');
    assert.equal(normalizeFeedCacheScope(undefined), 'discover');
    assert.equal(normalizeFeedCacheScope('unexpected'), 'discover');
    assert.deepEqual([...FEED_CACHE_SCOPES], ['discover', 'following']);

    // Discover keeps the legacy filename/memory key; Following has its own.
    assert.equal(getFeedCacheFileName('user/a', 'discover'), 'feed_user_a.json');
    assert.equal(
      getFeedCacheFileName('user/a', 'following'),
      'feed_user_a_following.json'
    );
    assert.notEqual(
      getFeedCacheFileName('user/a', 'discover'),
      getFeedCacheFileName('user/a', 'following')
    );
    assert.equal(getFeedCacheMemoryExtra('discover'), undefined);
    assert.equal(getFeedCacheMemoryExtra('following'), 'following');
    assert.equal(getFeedCacheMemoryExtra('unexpected'), undefined);
  });

  it('wires the feed hook and cache layer to the per-tab coordinator and scoped cache', () => {
    const hookSrc = readSource('src/hooks/use-status-feed.ts');
    assert.match(hookSrc, /new FeedTabState(?:<StatusItem>)?\(feedFilter\)/);
    assert.match(hookSrc, /feedTabs\.saveSnapshot\(prevTab,/);
    assert.match(hookSrc, /feedTabs\.activateTab\(feedFilter\)/);
    assert.match(hookSrc, /setLoadingMore\(false\)/);
    assert.match(hookSrc, /feedTabs\.getInitAction\(/);
    assert.match(hookSrc, /feedTabs\.beginRequest\(feedFilter\)/);
    assert.match(hookSrc, /feedTabs\.isRequestCurrent\(request\)/);
    assert.match(
      hookSrc,
      /session\.finishLoadMore\(moreSeq\) && isCurrentRequest\(\)/
    );
    assert.match(hookSrc, /loadCachedFeed\(currentUserId, feedFilter\)/);
    assert.match(
      hookSrc,
      /saveCachedFeed\([\s\S]{0,220}?feedFilter,/
    );

    const cacheSrc = readSource('src/services/cache/offline-cache.ts');
    assert.match(cacheSrc, /for \(const scope of FEED_CACHE_SCOPES\)/);
    assert.match(cacheSrc, /getFeedCacheFileName\(userId, scope\)/);
    assert.match(cacheSrc, /getFeedCacheMemoryExtra\(scope\)/);
  });
});
