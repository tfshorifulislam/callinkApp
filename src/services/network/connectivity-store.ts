export interface ConnectivitySnapshot {
  deviceOnline: boolean | null;
  backendReachable: boolean;
  socketConnected: boolean;
  /** True only when device has no internet OR backend is confirmed unreachable. */
  isOffline: boolean;
}

type ConnectivityListener = (snapshot: ConnectivitySnapshot) => void;

const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 15_000, 30_000] as const;

export function getRetryDelayMs(attempt: number): number {
  const index = Math.min(Math.max(0, attempt), RETRY_DELAYS_MS.length - 1);
  return RETRY_DELAYS_MS[index];
}

export class ConnectivityStore {
  private deviceOnline: boolean | null = null;
  private backendReachable = true;
  private socketConnected = false;

  private requestEpoch = 0;
  private lastSuccessEpoch = 0;

  private retryAttempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private probeInFlight: Promise<boolean> | null = null;
  private probeFn: (() => Promise<boolean>) | null = null;

  private readonly listeners = new Set<ConnectivityListener>();

  setProbeFn(fn: (() => Promise<boolean>) | null): void {
    this.probeFn = fn;
  }

  getSnapshot(): ConnectivitySnapshot {
    const isOffline = this.deviceOnline === false || !this.backendReachable;
    return {
      deviceOnline: this.deviceOnline,
      backendReachable: this.backendReachable,
      socketConnected: this.socketConnected,
      isOffline,
    };
  }

  subscribe(listener: ConnectivityListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private scheduleRetry(): void {
    if (!this.probeFn || this.retryTimer !== null) return;
    if (this.deviceOnline === false) return;

    const delayMs = getRetryDelayMs(this.retryAttempt);
    this.retryAttempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.probeBackendReachability();
    }, delayMs);
  }

  beginRequest(): number {
    this.requestEpoch += 1;
    return this.requestEpoch;
  }

  recordSuccess(epoch: number): void {
    if (epoch > this.lastSuccessEpoch) {
      this.lastSuccessEpoch = epoch;
    }
    this.retryAttempt = 0;
    this.clearRetryTimer();

    if (!this.backendReachable) {
      this.backendReachable = true;
      this.emit();
    }
  }

  recordFailure(epoch: number, options: { isTimeout?: boolean; isNetworkFailure?: boolean }): void {
    if (!options.isNetworkFailure || options.isTimeout) {
      return;
    }
    // Ignore stale failures from requests that started before a newer success.
    if (epoch < this.lastSuccessEpoch) {
      return;
    }

    const changed = this.backendReachable;
    this.backendReachable = false;
    if (changed) {
      this.emit();
    }
    this.scheduleRetry();
  }

  setDeviceOnline(nextOnline: boolean): void {
    const prevOnline = this.deviceOnline;
    if (prevOnline === nextOnline) return;

    this.deviceOnline = nextOnline;
    if (!nextOnline) {
      this.clearRetryTimer();
      this.emit();
      return;
    }

    // Device regained connectivity: clear stale offline state if backend wasn't
    // explicitly unreachable, and probe immediately if it was.
    this.retryAttempt = 0;
    this.emit();
    if (!this.backendReachable) {
      void this.probeBackendReachability();
    }
  }

  setSocketConnected(connected: boolean): void {
    if (this.socketConnected === connected) return;
    this.socketConnected = connected;
    // Socket.IO disconnects are tracked separately and never force isOffline.
    this.emit();
  }

  async probeBackendReachability(): Promise<boolean> {
    if (!this.probeFn) return this.backendReachable;
    if (this.deviceOnline === false) return false;
    if (this.probeInFlight) return this.probeInFlight;

    const epoch = this.beginRequest();
    this.probeInFlight = (async () => {
      try {
        const reachable = await this.probeFn!();
        if (reachable) {
          this.recordSuccess(epoch);
          return true;
        }
        this.recordFailure(epoch, { isNetworkFailure: true });
        return false;
      } catch {
        this.recordFailure(epoch, { isNetworkFailure: true });
        return false;
      } finally {
        this.probeInFlight = null;
      }
    })();

    return this.probeInFlight;
  }

  resetForTests(): void {
    this.clearRetryTimer();
    this.deviceOnline = null;
    this.backendReachable = true;
    this.socketConnected = false;
    this.requestEpoch = 0;
    this.lastSuccessEpoch = 0;
    this.retryAttempt = 0;
    this.probeInFlight = null;
    this.probeFn = null;
  }
}

export const connectivityStore = new ConnectivityStore();
