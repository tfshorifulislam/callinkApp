import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import {
  ConnectivityStore,
  getRetryDelayMs,
} from '../src/services/network/connectivity-store.ts';

describe('ConnectivityStore — false offline prevention & reconnection', () => {
  let store;

  beforeEach(() => {
    store = new ConnectivityStore();
  });

  it('keeps user online when Socket.IO disconnects temporarily', () => {
    store.setDeviceOnline(true);
    store.setSocketConnected(true);
    assert.equal(store.getSnapshot().isOffline, false);

    store.setSocketConnected(false);
    const snap = store.getSnapshot();
    assert.equal(snap.socketConnected, false);
    assert.equal(snap.deviceOnline, true);
    assert.equal(snap.backendReachable, true);
    assert.equal(snap.isOffline, false);
  });

  it('does not mark user offline on API request timeout', () => {
    store.setDeviceOnline(true);
    const epoch = store.beginRequest();
    store.recordFailure(epoch, { isTimeout: true, isNetworkFailure: true });

    const snap = store.getSnapshot();
    assert.equal(snap.backendReachable, true);
    assert.equal(snap.isOffline, false);
  });

  it('ignores stale network failures from requests older than a newer success', () => {
    store.setDeviceOnline(true);
    const staleEpoch = store.beginRequest();
    const newerEpoch = store.beginRequest();

    store.recordSuccess(newerEpoch);
    store.recordFailure(staleEpoch, { isTimeout: false, isNetworkFailure: true });

    const snap = store.getSnapshot();
    assert.equal(snap.backendReachable, true);
    assert.equal(snap.isOffline, false);
  });

  it('tracks device connectivity and backend reachability separately and recovers via probe', async () => {
    let probeCalls = 0;
    store.setProbeFn(async () => {
      probeCalls += 1;
      return true;
    });

    store.setDeviceOnline(false);
    assert.equal(store.getSnapshot().isOffline, true);

    store.setDeviceOnline(true);
    assert.equal(store.getSnapshot().isOffline, false);

    // Simulate genuine backend network failure while device is online
    const epoch = store.beginRequest();
    store.recordFailure(epoch, { isTimeout: false, isNetworkFailure: true });
    assert.equal(store.getSnapshot().backendReachable, false);
    assert.equal(store.getSnapshot().isOffline, true);

    const recovered = await store.probeBackendReachability();
    assert.equal(recovered, true);
    assert.equal(probeCalls, 1);
    assert.equal(store.getSnapshot().backendReachable, true);
    assert.equal(store.getSnapshot().isOffline, false);

    store.resetForTests();
  });

  it('uses bounded exponential backoff delays for retries', () => {
    assert.equal(getRetryDelayMs(0), 2000);
    assert.equal(getRetryDelayMs(1), 4000);
    assert.equal(getRetryDelayMs(2), 8000);
    assert.equal(getRetryDelayMs(3), 15000);
    assert.equal(getRetryDelayMs(10), 30000);
  });
});
