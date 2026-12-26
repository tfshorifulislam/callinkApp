import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';

import { waitForSocketConnected } from '../src/services/socket-helpers.ts';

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
