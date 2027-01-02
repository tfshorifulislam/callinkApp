import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildProfileUpdatePayload,
  formatCooldownDate,
  isProfileFieldLocked,
  parseProfileUpdateError,
} from '../src/services/api/profile-cooldown.ts';

describe('Profile name and username cooldown helpers', () => {
  it('locks only fields whose nextEligibleAt is in the future', () => {
    const now = Date.parse('2026-12-26T10:00:00.000Z');

    assert.equal(isProfileFieldLocked('2027-01-02T10:00:00.000Z', now), true);
    assert.equal(isProfileFieldLocked('2026-12-26T10:00:00.000Z', now), false);
    assert.equal(isProfileFieldLocked('2026-12-20T10:00:00.000Z', now), false);
    assert.equal(isProfileFieldLocked(null, now), false);
    assert.equal(isProfileFieldLocked(undefined, now), false);
    assert.equal(isProfileFieldLocked('invalid-date', now), false);
  });

  it('formats valid cooldown dates and returns null for invalid inputs', () => {
    const formatted = formatCooldownDate('2027-01-02T10:00:00.000Z');
    assert.ok(formatted && formatted.includes('2027'));
    assert.equal(formatCooldownDate(null), null);
    assert.equal(formatCooldownDate('not-a-date'), null);
  });

  it('omits locked or unchanged fields so bio updates succeed during cooldowns', () => {
    const profile = {
      name: 'Alice',
      username: 'alice',
      bio: 'Old bio',
    };

    // Name locked, username unlocked & unchanged, bio changed
    assert.deepEqual(
      buildProfileUpdatePayload({
        profile,
        name: 'Alice',
        username: 'alice',
        bio: 'New bio',
        isNameLocked: true,
        isUsernameLocked: false,
      }),
      { bio: 'New bio' },
    );

    // Name locked, username unlocked & changed, bio unchanged
    assert.deepEqual(
      buildProfileUpdatePayload({
        profile,
        name: 'Bob',
        username: '@alice_new',
        bio: 'Old bio',
        isNameLocked: true,
        isUsernameLocked: false,
      }),
      { username: 'beesky.alice_new' },
    );

    // Both locked, bio changed
    assert.deepEqual(
      buildProfileUpdatePayload({
        profile,
        name: 'Bob',
        username: 'alice_new',
        bio: 'Updated bio',
        isNameLocked: true,
        isUsernameLocked: true,
      }),
      { bio: 'Updated bio' },
    );
  });

  it('extracts 429 cooldown code, message, and details.nextEligibleAt from RTK Query errors', () => {
    const parsedNameErr = parseProfileUpdateError({
      status: 429,
      data: {
        success: false,
        error: {
          code: 'NAME_UPDATE_COOLDOWN',
          message: 'Name can only be changed once every 7 days.',
          details: {
            nextEligibleAt: '2027-01-02T10:00:00.000Z',
          },
        },
      },
    });

    assert.deepEqual(parsedNameErr, {
      status: 429,
      code: 'NAME_UPDATE_COOLDOWN',
      message: 'Name can only be changed once every 7 days.',
      nextEligibleAt: '2027-01-02T10:00:00.000Z',
    });

    const parsedUsernameErr = parseProfileUpdateError({
      status: 429,
      data: {
        code: 'USERNAME_UPDATE_COOLDOWN',
        message: 'Username can only be changed once every 30 days.',
        details: {
          nextEligibleAt: '2027-01-25T10:00:00.000Z',
        },
      },
    });

    assert.deepEqual(parsedUsernameErr, {
      status: 429,
      code: 'USERNAME_UPDATE_COOLDOWN',
      message: 'Username can only be changed once every 30 days.',
      nextEligibleAt: '2027-01-25T10:00:00.000Z',
    });
  });
});
