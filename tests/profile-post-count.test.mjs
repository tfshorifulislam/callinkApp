import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import {
  clearProfilePostCountForUser,
  clearProfilePostCounts,
  extractProfilePostCount,
  getProfilePostCount,
  getProfilePostCountVersion,
  initProfilePostCountFromProfile,
  recordPostCreated,
  recordPostDeleted,
  rollbackPostCreated,
  rollbackPostDeleted,
  setProfilePostCount,
  subscribeProfilePostCount,
} from '../src/services/cache/profile-post-count.ts';

describe('Profile post count in-memory store', () => {
  beforeEach(() => {
    clearProfilePostCounts();
  });

  it('keeps own and other users counts isolated and available across unmount/reopen', () => {
    // Initialize own profile and another user's profile from pagination.total
    assert.equal(getProfilePostCount('user-me'), null);
    assert.equal(getProfilePostCount('user-other'), null);

    setProfilePostCount('user-me', 12);
    setProfilePostCount('user-other', 7);

    // Simulating ProfilePanel unmount & remount: no subscription active, count stays in RAM
    const seenMe = [];
    const unsubMe = subscribeProfilePostCount('user-me', (c) => seenMe.push(c));
    assert.equal(getProfilePostCount('user-me'), 12);
    assert.equal(getProfilePostCount('user-other'), 7);
    unsubMe();

    // Reopen again later: still immediately available without any count-only request
    assert.equal(getProfilePostCount('user-me'), 12);
    assert.equal(getProfilePostCount('user-other'), 7);
    assert.deepEqual(seenMe, []);
  });

  it('initializes from profile payload only when an authoritative count field exists', () => {
    // Absent on standard PublicUser/UserProfile payload -> returns false, stays null
    assert.equal(
      extractProfilePostCount({ id: 'u1', name: 'Alice', mutualCount: 4 }),
      null
    );
    assert.equal(
      initProfilePostCountFromProfile('u1', { id: 'u1', mutualCount: 4 }),
      false
    );
    assert.equal(getProfilePostCount('u1'), null);

    // Present on profile payload -> initializes immediately
    assert.equal(
      initProfilePostCountFromProfile('u2', { id: 'u2', postCount: 19 }),
      true
    );
    assert.equal(getProfilePostCount('u2'), 19);

    // Subsequent profile re-fetch does not overwrite an already-initialized count
    assert.equal(
      initProfilePostCountFromProfile('u2', { id: 'u2', postCount: 18 }),
      false
    );
    assert.equal(getProfilePostCount('u2'), 19);
  });

  it('increments and decrements exactly once per postId and handles duplicate callbacks', () => {
    setProfilePostCount('user-me', 5);
    const updates = [];
    const unsub = subscribeProfilePostCount('user-me', (c) => updates.push(c));

    // Create post: duplicate callbacks for the same postId increment only once
    assert.equal(recordPostCreated('user-me', 'post-101'), 6);
    assert.equal(recordPostCreated('user-me', 'post-101'), 6);

    // Delete post: duplicate callbacks for the same postId decrement only once
    assert.equal(recordPostDeleted('user-me', 'post-101'), 5);
    assert.equal(recordPostDeleted('user-me', 'post-101'), 5);

    // Never drops below 0
    setProfilePostCount('user-empty', 0);
    assert.equal(recordPostDeleted('user-empty', 'post-999'), 0);

    assert.deepEqual(updates, [6, 5]);
    unsub();
  });

  it('supports optimistic update rollback and ignores stale pagination totals', () => {
    setProfilePostCount('user-me', 10);
    const versionBeforeMutation = getProfilePostCountVersion('user-me');

    // Mutation bumps version
    assert.equal(recordPostCreated('user-me', 'post-200'), 11);

    // An older in-flight GET /statuses?userId=user-me resolving with stale total=10 is ignored
    assert.equal(
      setProfilePostCount('user-me', 10, { expectedVersion: versionBeforeMutation }),
      false
    );
    assert.equal(getProfilePostCount('user-me'), 11);

    // Rollback on failure reverts cleanly and allows retrying the same postId later
    assert.equal(rollbackPostCreated('user-me', 'post-200'), 10);
    assert.equal(recordPostCreated('user-me', 'post-200'), 11);

    assert.equal(recordPostDeleted('user-me', 'post-200'), 10);
    assert.equal(rollbackPostDeleted('user-me', 'post-200'), 11);

    // A fresh GET /statuses?userId=user-me started after the latest mutation commits cleanly
    const freshVersion = getProfilePostCountVersion('user-me');
    assert.equal(
      setProfilePostCount('user-me', 11, { expectedVersion: freshVersion }),
      true
    );
  });

  it('does not fabricate a count when uninitialized and clears all counts on account switch', () => {
    // Uninitialized user: create/delete before profile/posts load does not fabricate 1 or 0
    assert.equal(recordPostCreated('uninit-user', 'post-1'), null);
    assert.equal(getProfilePostCount('uninit-user'), null);

    setProfilePostCount('account-a', 25);
    setProfilePostCount('other-user', 4);

    const listenerValues = [];
    const unsub = subscribeProfilePostCount('account-a', (c) =>
      listenerValues.push(c)
    );

    // Account switch / logout clears all in-memory counts
    clearProfilePostCounts();
    assert.equal(getProfilePostCount('account-a'), null);
    assert.equal(getProfilePostCount('other-user'), null);
    assert.deepEqual(listenerValues, [null]);
    unsub();

    // Per-user clear only drops the targeted user
    setProfilePostCount('account-b', 3);
    setProfilePostCount('other-user-2', 8);
    clearProfilePostCountForUser('account-b');
    assert.equal(getProfilePostCount('account-b'), null);
    assert.equal(getProfilePostCount('other-user-2'), 8);
  });
});
