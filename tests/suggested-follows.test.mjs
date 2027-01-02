import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';

import {
  SUGGESTED_FOLLOWS_BATCH_SIZE,
  clearSuggestedFollowsCache,
  getSuggestedFollowsCacheEntry,
  hasAttemptedSuggestedFollowsLoad,
  isSuggestedFollowsLoadInFlight,
  loadSuggestedFollowsBatch,
  markSuggestedFollowsFollowed,
  shouldFetchSuggestedFollowsBatch,
} from '../src/services/cache/suggested-follows-cache.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSource(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeItem(index, isFollowing = false) {
  const id = `suggested-${index}`;
  return {
    id,
    user: {
      id,
      name: `Suggested User ${index}`,
      username: `suggested${index}`,
      avatarUrl: null,
      bio: '',
      online: false,
      lastSeen: null,
    },
    isFollowing,
    followsMe: false,
    followStatus: isFollowing ? 'following' : 'follow',
    createdAt: '',
  };
}

function makePage(start, count = 12, hasMore = true) {
  return {
    items: Array.from({ length: count }, (_, offset) =>
      makeItem(start + offset)
    ),
    nextCursor: hasMore ? `cursor-${start + count}` : null,
    hasMore,
  };
}

describe('Suggested People to Follow batching and caching', () => {
  beforeEach(() => {
    clearSuggestedFollowsCache();
  });

  it('requests exactly 12 users and caps oversized responses', async () => {
    const calls = [];
    const page = makePage(1, 20);

    const entry = await loadSuggestedFollowsBatch({
      userId: 'user-a',
      feedSessionKey: 'feed-session-1',
      fetcher: async (params) => {
        calls.push(params);
        return page;
      },
    });

    assert.equal(SUGGESTED_FOLLOWS_BATCH_SIZE, 12);
    assert.deepEqual(calls, [{ cursor: null, limit: 12 }]);
    assert.equal(entry.items.length, 12);
    assert.equal(entry.items[0].user.id, 'suggested-1');
    assert.equal(entry.items[11].user.id, 'suggested-12');
    assert.equal(entry.nextCursor, 'cursor-21');
    assert.equal(entry.hasMore, true);
  });

  it('loads once per user and feed session and dedupes concurrent requests', async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      await Promise.resolve();
      return makePage(1, 12, false);
    };

    const [first, second] = await Promise.all([
      loadSuggestedFollowsBatch({
        userId: 'user-a',
        feedSessionKey: 'session-1',
        fetcher,
      }),
      loadSuggestedFollowsBatch({
        userId: 'user-a',
        feedSessionKey: 'session-1',
        fetcher,
      }),
    ]);
    assert.equal(calls, 1);
    assert.equal(first, second);

    const cached = await loadSuggestedFollowsBatch({
      userId: 'user-a',
      feedSessionKey: 'session-1',
      fetcher,
    });
    assert.equal(calls, 1);
    assert.equal(cached.items.length, 12);
    assert.equal(
      getSuggestedFollowsCacheEntry('user-a', 'session-1')?.items.length,
      12
    );

    await loadSuggestedFollowsBatch({
      userId: 'user-b',
      feedSessionKey: 'session-1',
      fetcher,
    });
    assert.equal(calls, 2);
    await loadSuggestedFollowsBatch({
      userId: 'user-a',
      feedSessionKey: 'session-2',
      fetcher,
    });
    assert.equal(calls, 3);
  });

  it('does not fetch again until the current 12-card batch is exhausted', async () => {
    let calls = 0;
    const cursors = [];
    const fetcher = async ({ cursor, limit }) => {
      calls += 1;
      cursors.push({ cursor, limit });
      return calls === 1 ? makePage(1, 12, true) : makePage(13, 12, false);
    };
    const args = {
      userId: 'user-a',
      feedSessionKey: 'session-1',
      fetcher,
    };

    const first = await loadSuggestedFollowsBatch(args);
    assert.equal(calls, 1);
    assert.equal(shouldFetchSuggestedFollowsBatch(first), false);

    for (let index = 0; index < 11; index += 1) {
      const item = first.items[index];
      const updated = markSuggestedFollowsFollowed(
        'user-a',
        'session-1',
        item.user.id,
        { isFollowing: true, status: 'following' }
      );
      assert.equal(updated?.items[index].isFollowing, true);
      assert.equal(shouldFetchSuggestedFollowsBatch(updated), false);

      const cached = await loadSuggestedFollowsBatch(args);
      assert.equal(cached.items.length, 12);
      assert.equal(calls, 1);
    }

    const last = first.items[11];
    const exhausted = markSuggestedFollowsFollowed(
      'user-a',
      'session-1',
      last.user.id,
      { isFollowing: true, status: 'following' }
    );
    assert.equal(shouldFetchSuggestedFollowsBatch(exhausted), true);

    const next = await loadSuggestedFollowsBatch(args);
    assert.equal(calls, 2);
    assert.deepEqual(cursors, [
      { cursor: null, limit: 12 },
      { cursor: 'cursor-13', limit: 12 },
    ]);
    assert.equal(next.items[0].user.id, 'suggested-13');
    assert.equal(next.items.length, 12);
    assert.equal(shouldFetchSuggestedFollowsBatch(next), false);
  });

  it('keeps each session batch isolated and only changes the followed user', async () => {
    const page = makePage(1, 12, true);
    await loadSuggestedFollowsBatch({
      userId: 'user-a',
      feedSessionKey: 'session-1',
      fetcher: async () => page,
    });
    await loadSuggestedFollowsBatch({
      userId: 'user-a',
      feedSessionKey: 'session-2',
      fetcher: async () => makePage(31, 12, true),
    });

    const before = getSuggestedFollowsCacheEntry('user-a', 'session-1');
    const updated = markSuggestedFollowsFollowed(
      'user-a',
      'session-1',
      'suggested-3',
      { isFollowing: true, status: 'following' }
    );
    const after = getSuggestedFollowsCacheEntry('user-a', 'session-1');
    const otherSession = getSuggestedFollowsCacheEntry('user-a', 'session-2');

    assert.equal(updated, after);
    assert.notEqual(before, after);
    assert.notEqual(before?.items[2], after?.items[2]);
    assert.equal(after?.items[2].isFollowing, true);
    assert.equal(after?.items[2].followStatus, 'following');
    for (let index = 0; index < 12; index += 1) {
      if (index === 2) continue;
      assert.equal(after?.items[index], before?.items[index]);
    }
    assert.equal(otherSession?.items[0].isFollowing, false);
    assert.equal(
      getSuggestedFollowsCacheEntry('user-b', 'session-1'),
      null
    );
  });

  it('records an attempted load without leaving in-flight state after failure', async () => {
    await assert.rejects(
      loadSuggestedFollowsBatch({
        userId: 'user-a',
        feedSessionKey: 'session-fail',
        fetcher: async () => {
          throw new Error('network down');
        },
      })
    );

    assert.equal(hasAttemptedSuggestedFollowsLoad('user-a', 'session-fail'), true);
    assert.equal(isSuggestedFollowsLoadInFlight('user-a', 'session-fail'), false);
    assert.equal(
      getSuggestedFollowsCacheEntry('user-a', 'session-fail'),
      null
    );
  });

  it('wires the API, hook, feed slot and UI to the optimized contract', () => {
    const apiSrc = readSource('src/services/api/follows.api.ts');
    assert.match(apiSrc, /SUGGESTED_FOLLOWS_BATCH_SIZE = 12/);
    assert.match(apiSrc, /'\/follows\/suggestions'/);
    assert.match(apiSrc, /query: \{ limit, cursor \}/);
    assert.match(apiSrc, /cache: 'no-store'/);
    assert.match(apiSrc, /items\.length >= SUGGESTED_FOLLOWS_BATCH_SIZE/);
    assert.doesNotMatch(apiSrc, /ORDER BY RANDOM/i);

    const hookSrc = readSource('src/hooks/use-suggested-follows.ts');
    assert.match(hookSrc, /followUser\(targetUserId\)/);
    assert.match(hookSrc, /showFollowErrorAlert\(err, false\)/);
    assert.match(hookSrc, /actingRef\.current\.has\(targetUserId\)/);
    assert.match(hookSrc, /markSuggestedFollowsFollowed/);
    assert.match(hookSrc, /shouldFetchSuggestedFollowsBatch/);
    assert.match(hookSrc, /hasAttemptedSuggestedFollowsLoad/);
    assert.doesNotMatch(hookSrc, /useFocusEffect|AppState|onScroll/);

    const panelSrc = readSource('src/components/feed/FeedPanel.tsx');
    assert.match(panelSrc, /SUGGESTED_FOLLOWS_AFTER_POST_COUNT = 10/);
    assert.match(panelSrc, /SuggestedPeopleToFollow/);
    assert.match(panelSrc, /\(index \+ 1\) % SUGGESTED_FOLLOWS_AFTER_POST_COUNT !== 0/);
    assert.match(panelSrc, /!isFeedMode \|\|[\s\S]*?hideFeedHeader \|\|/);

    const uiSrc = readSource(
      'src/components/feed/SuggestedPeopleToFollow.tsx'
    );
    assert.match(uiSrc, /Suggested People to Follow/);
    assert.match(uiSrc, /\{isFollowing \? "Following" : "Follow"\}/);
    assert.match(uiSrc, /AvatarBadge/);
    assert.match(uiSrc, /@\{user\.username\}/);
  });
});
