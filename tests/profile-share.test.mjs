import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildProfileShareUrl } from '../src/utils/profile-share.ts';

function parseParams(url) {
  return Object.fromEntries(new URL(url).searchParams);
}

describe('Profile share links', () => {
  it('builds an own-profile link with the owner ID and username', () => {
    const url = buildProfileShareUrl({
      userId: 'user_self',
      username: '@alice',
      name: 'Alice',
      avatarUrl: 'https://example.com/alice.png',
    });

    assert.ok(url?.startsWith('callink:///'));

    const params = parseParams(url);
    assert.equal(params.homeTab, 'profile');
    assert.equal(params.viewUserId, 'user_self');
    assert.equal(params.viewUsername, 'alice');
    assert.equal(params.viewName, 'Alice');
    assert.equal(params.viewAvatarUrl, 'https://example.com/alice.png');
    assert.match(params.viewUserAt, /^\d+$/);
  });

  it('builds another-user link with that user ID and username', () => {
    const url = buildProfileShareUrl({
      userId: 'user_other',
      username: 'bob',
    });

    assert.ok(url?.startsWith('callink:///'));
    assert.equal(parseParams(url).viewUserId, 'user_other');
    assert.equal(parseParams(url).viewUsername, 'bob');
  });

  it('omits an empty user ID and keeps the username', () => {
    const url = buildProfileShareUrl({ userId: '', username: 'bob' });
    const params = parseParams(url);

    assert.equal(params.viewUsername, 'bob');
    assert.equal(params.viewUserId, undefined);
  });

  it('omits a missing user ID and keeps the username', () => {
    const url = buildProfileShareUrl({ username: 'bob' });
    const params = parseParams(url);

    assert.equal(params.viewUsername, 'bob');
    assert.equal(params.viewUserId, undefined);
  });

  it('returns null when the username is empty', () => {
    assert.equal(
      buildProfileShareUrl({ userId: 'user_other', username: '   ' }),
      null,
    );
  });
});