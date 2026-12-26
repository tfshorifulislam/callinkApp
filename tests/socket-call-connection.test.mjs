import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';

import {
  createSocketAuthProvider,
  waitForSocketConnected,
} from '../src/services/socket-helpers.ts';

class MockSocket extends EventEmitter {
  constructor(connected = false) {
    super();
    this.connected = connected;
  }
}

describe('waitForSocketConnected', () => {
  it('resolves true immediately when socket is already connected', async () => {
    const socket = new MockSocket(true);
    const result = await waitForSocketConnected(socket, 500);
    assert.equal(result, true);
  });

  it('waits for connect event when socket handshake is in flight', async () => {
    const socket = new MockSocket(false);
    setTimeout(() => {
      socket.connected = true;
      socket.emit('connect');
    }, 25);

    const result = await waitForSocketConnected(socket, 500);
    assert.equal(result, true);
    assert.equal(socket.listenerCount('connect'), 0);
  });

  it('resolves false and cleans up listener when connect times out', async () => {
    const socket = new MockSocket(false);
    const result = await waitForSocketConnected(socket, 30);
    assert.equal(result, false);
    assert.equal(socket.listenerCount('connect'), 0);
  });
});

describe('createSocketAuthProvider', () => {
  it('reuses a freshly seeded token and refreshes after TTL or invalidation', async () => {
    let clock = 1000;
    let fetches = 0;
    const provider = createSocketAuthProvider(
      async () => `tok-${++fetches}`,
      () => clock
    );

    provider.seed('initial-tok');
    assert.equal(await provider.getToken(), 'initial-tok');
    assert.equal(fetches, 0);

    // Advance past 60s freshness window -> fetches a new token
    clock += 61_000;
    assert.equal(await provider.getToken(), 'tok-1');
    assert.equal(fetches, 1);

    // Invalidate on auth connect_error -> forces fresh fetch immediately
    provider.invalidate();
    assert.equal(await provider.getToken(), 'tok-2');
    assert.equal(fetches, 2);
  });
});
