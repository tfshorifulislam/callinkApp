import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { resolveAndroidAudioRoute } from '../src/services/calls/audio-routing-helpers.ts';

describe('resolveAndroidAudioRoute', () => {
  it('defaults to earpiece when speaker is off and no headset/bluetooth is connected', () => {
    assert.equal(
      resolveAndroidAudioRoute(false, ['earpiece', 'speaker']),
      'earpiece'
    );
    assert.equal(resolveAndroidAudioRoute(false, []), 'earpiece');
  });

  it('prefers bluetooth over wired headset and earpiece when speaker is off', () => {
    assert.equal(
      resolveAndroidAudioRoute(false, ['earpiece', 'speaker', 'headset', 'bluetooth']),
      'bluetooth'
    );
    assert.equal(
      resolveAndroidAudioRoute(false, ['earpiece', 'speaker', 'headset']),
      'headset'
    );
  });

  it('selects speaker when speaker is toggled on', () => {
    assert.equal(
      resolveAndroidAudioRoute(true, ['earpiece', 'speaker', 'bluetooth']),
      'speaker'
    );
  });
});
