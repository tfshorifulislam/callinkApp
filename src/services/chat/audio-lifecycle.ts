import { File } from 'expo-file-system';

/**
 * Deletes a temporary local audio recording file (e.g. `.m4a` from `AudioRecorder`)
 * safely on native platforms without throwing or touching remote URLs.
 */
export function deleteTempAudioFile(
  uri: string | null | undefined,
  deleteFn?: (targetUri: string) => void
): boolean {
  if (!uri || typeof uri !== 'string') return false;
  const trimmed = uri.trim();
  if (!trimmed || /^https?:\/\//i.test(trimmed)) return false;
  if (deleteFn) {
    try {
      deleteFn(trimmed);
      return true;
    } catch {
      return false;
    }
  }
  try {
    const file = new File(trimmed);
    if (file.exists) {
      file.delete();
      return true;
    }
  } catch {
    // Best-effort cleanup only.
  }
  return false;
}

/**
 * Lightweight active-audio coordinator ensuring at most one chat voice message
 * or audio attachment plays at a time, and allowing ChatRoomScreen to pause
 * playback on blur, unmount, or incoming call.
 */
export class ChatAudioPlaybackCoordinator {
  private activeToken: string | null = null;
  private pauseActive: (() => void) | null = null;
  private recordingLockToken: string | null = null;
  private lockListeners = new Set<(locked: boolean) => void>();

  claim(token: string, pauseFn: () => void): void {
    if (this.recordingLockToken !== null) {
      try {
        pauseFn();
      } catch {
        // Ignore stale player errors during pause.
      }
      return;
    }
    if (this.activeToken && this.activeToken !== token && this.pauseActive) {
      try {
        this.pauseActive();
      } catch {
        // Ignore stale player errors during pause.
      }
    }
    this.activeToken = token;
    this.pauseActive = pauseFn;
  }

  release(token: string): void {
    if (this.activeToken !== token) return;
    this.activeToken = null;
    this.pauseActive = null;
  }

  pauseAll(): void {
    const pauseFn = this.pauseActive;
    this.activeToken = null;
    this.pauseActive = null;
    if (pauseFn) {
      try {
        pauseFn();
      } catch {
        // Ignore stale player errors during pause.
      }
    }
  }

  getActiveToken(): string | null {
    return this.activeToken;
  }

  isRecordingLocked(): boolean {
    return this.recordingLockToken !== null;
  }

  acquireRecordingLock(token: string): void {
    const wasLocked = this.recordingLockToken !== null;
    this.recordingLockToken = token;
    this.pauseAll();
    if (!wasLocked) {
      for (const listener of this.lockListeners) {
        try {
          listener(true);
        } catch {
          // Ignore listener errors.
        }
      }
    }
  }

  releaseRecordingLock(token: string): void {
    if (this.recordingLockToken !== token) return;
    this.recordingLockToken = null;
    for (const listener of this.lockListeners) {
      try {
        listener(false);
      } catch {
        // Ignore listener errors.
      }
    }
  }

  subscribeRecordingLock(listener: (locked: boolean) => void): () => void {
    this.lockListeners.add(listener);
    return () => {
      this.lockListeners.delete(listener);
    };
  }
}

export const chatAudioCoordinator = new ChatAudioPlaybackCoordinator();
export const voiceCommentAudioCoordinator = new ChatAudioPlaybackCoordinator();
