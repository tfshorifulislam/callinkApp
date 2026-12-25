import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  fetchBlockedUsersList,
  unblockUserAndRefresh,
} from '../src/services/api/blocked-users.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSource(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeUser(id, name = `User ${id}`, username = `user_${id}`) {
  return {
    id,
    name,
    username,
    avatarUrl: `https://example.com/avatar-${id}.png`,
    bio: '',
    online: false,
    lastSeen: null,
  };
}

describe('Block Users management', () => {
  it('handles an empty blocked-users list', async () => {
    let calls = 0;
    const result = await fetchBlockedUsersList({
      getBlockedUsers: async () => {
        calls += 1;
        return [];
      },
    });

    assert.equal(calls, 1);
    assert.deepEqual(result, { ok: true, users: [] });
  });

  it('returns populated blocked-users list', async () => {
    const blocked = [
      makeUser('u1', 'Alice Rahman', 'alice'),
      makeUser('u2', 'Bob Karim', 'bob'),
    ];

    const result = await fetchBlockedUsersList({
      getBlockedUsers: async () => blocked,
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.users.length, 2);
      assert.equal(result.users[0].name, 'Alice Rahman');
      assert.equal(result.users[0].username, 'alice');
      assert.equal(
        result.users[0].avatarUrl,
        'https://example.com/avatar-u1.png'
      );
    }
  });

  it('unblocks a user via existing API and refreshes the list', async () => {
    const user1 = makeUser('u1', 'Alice Rahman', 'alice');
    const user2 = makeUser('u2', 'Bob Karim', 'bob');
    const callOrder = [];
    let current = [user1, user2];

    const result = await unblockUserAndRefresh('u1', current, {
      unblockUser: async (userId) => {
        callOrder.push(`unblock:${userId}`);
        current = current.filter((u) => u.id !== userId);
      },
      getBlockedUsers: async () => {
        callOrder.push('refresh');
        return current;
      },
    });

    assert.deepEqual(callOrder, ['unblock:u1', 'refresh']);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.deepEqual(result.users, [user2]);
      assert.equal(result.refreshError, undefined);
    }
  });

  it('handles API errors when fetching the blocked-users list', async () => {
    const result = await fetchBlockedUsersList({
      getBlockedUsers: async () => {
        throw new Error('Network unavailable');
      },
    });

    assert.deepEqual(result, {
      ok: false,
      error: 'Network unavailable',
    });
  });

  it('handles API errors when unblocking a user without calling refresh', async () => {
    const user1 = makeUser('u1', 'Alice Rahman', 'alice');
    let refreshed = false;

    const result = await unblockUserAndRefresh('u1', [user1], {
      unblockUser: async () => {
        throw new Error('Failed to unblock user');
      },
      getBlockedUsers: async () => {
        refreshed = true;
        return [];
      },
    });

    assert.equal(refreshed, false);
    assert.deepEqual(result, {
      ok: false,
      error: 'Failed to unblock user',
    });
  });

  it('wires Dashboard option and Block Users screen to existing APIs without eager dashboard fetching', () => {
    const dashboardSrc = readSource('src/app/(app)/dashboard.tsx');
    assert.match(dashboardSrc, /accessibilityLabel="Block Users"/);
    assert.match(dashboardSrc, /router\.push\("\/block-users"\)/);
    assert.ok(
      !dashboardSrc.includes('getBlockedUsers'),
      'Dashboard must not fetch blocked users eagerly'
    );

    const layoutSrc = readSource('src/app/(app)/_layout.tsx');
    assert.match(
      layoutSrc,
      /<Stack\.Screen name="block-users" options=\{\{ animation: "fade" \}\} \/>/
    );

    const screenSrc = readSource('src/app/(app)/block-users.tsx');
    assert.match(screenSrc, /getBlockedUsers,\s*unblockUser/);
    assert.match(screenSrc, /AvatarBadge/);
    assert.match(screenSrc, /@\{item\.username\}/);
    assert.match(screenSrc, /Unblock/);
    assert.match(screenSrc, /ListSkeleton/);
    assert.match(screenSrc, /EmptyState/);
    assert.match(screenSrc, /No blocked users/);
  });
});
