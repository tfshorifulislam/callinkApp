import type { SpaceSummary } from '@/types/chat';

type SpacePickerCallback = (space: SpaceSummary) => void;

let pendingCallback: SpacePickerCallback | null = null;

export function setPendingSpacePickerCallback(cb: SpacePickerCallback | null): void {
  pendingCallback = cb;
}

export function consumePendingSpacePickerCallback(space: SpaceSummary): void {
  const cb = pendingCallback;
  pendingCallback = null;
  if (cb) {
    cb(space);
  }
}
