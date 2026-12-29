type SaveListener = (payload: { statusId: string; savedByMe: boolean }) => void;

const listeners = new Set<SaveListener>();

export function subscribeStatusSaveState(listener: SaveListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitStatusSaveState(statusId: string, savedByMe: boolean): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener({ statusId, savedByMe });
    } catch {
      // Listener errors must never disrupt save state propagation.
    }
  }
}
