import * as Network from 'expo-network';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { API_BASE_URL } from '@/constants/api';
import {
  connectivityStore,
  type ConnectivitySnapshot,
} from './connectivity-store';

export type { ConnectivitySnapshot };
export { connectivityStore };

const PROBE_TIMEOUT_MS = 8_000;

function isDeviceStateOnline(state: Network.NetworkState): boolean {
  if (state.isConnected === false) return false;
  if (state.isInternetReachable === false) return false;
  return true;
}

async function runBackendReachabilityProbe(): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    // Any HTTP response (including 401/404) proves TCP/TLS/HTTP reachability.
    await fetch(`${API_BASE_URL}/auth/me`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

let initialized = false;
let onReconnectCallback: (() => void) | null = null;

export function registerSocketReconnectHandler(handler: (() => void) | null): void {
  onReconnectCallback = handler;
}

export async function refreshDeviceConnectivity(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    const online = isDeviceStateOnline(state);
    connectivityStore.setDeviceOnline(online);
    return online;
  } catch {
    return connectivityStore.getSnapshot().deviceOnline !== false;
  }
}

export function initializeConnectivityMonitoring(): void {
  if (initialized) return;
  initialized = true;

  connectivityStore.setProbeFn(runBackendReachabilityProbe);

  void refreshDeviceConnectivity();

  Network.addNetworkStateListener((state) => {
    const prevOnline = connectivityStore.getSnapshot().deviceOnline;
    const online = isDeviceStateOnline(state);
    connectivityStore.setDeviceOnline(online);
    if (online && prevOnline === false) {
      onReconnectCallback?.();
    }
  });

  AppState.addEventListener('change', (nextState) => {
    if (nextState !== 'active') return;
    void refreshDeviceConnectivity().then((online) => {
      if (!online) return;
      onReconnectCallback?.();
      if (!connectivityStore.getSnapshot().backendReachable) {
        void connectivityStore.probeBackendReachability();
      }
    });
  });
}

export function useConnectivity(): ConnectivitySnapshot {
  const [snapshot, setSnapshot] = useState<ConnectivitySnapshot>(() =>
    connectivityStore.getSnapshot()
  );

  useEffect(() => {
    initializeConnectivityMonitoring();
    return connectivityStore.subscribe(setSnapshot);
  }, []);

  return snapshot;
}
