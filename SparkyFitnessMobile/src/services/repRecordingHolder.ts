import { Directory, File, Paths } from 'expo-file-system';
import type { PoseFrame, RepExercise } from '@workspace/shared';

/**
 * The points from the last camera set or video, held in memory only so the
 * review screen can read them. Never written to disk unless exported.
 */
export interface HeldRecording {
  exerciseId?: string;
  exerciseName: string;
  exercise: RepExercise | null;
  frames: PoseFrame[];
  aspectRatio: number;
  confirmedReps: number | null;
  /** The picker's temporary copy of a chosen video, for watching it back. */
  videoUri?: string;
}

let held: HeldRecording | null = null;
const listeners = new Set<() => void>();

/** For `useSyncExternalStore`, so a screen never keeps a cleared recording. */
export const subscribeRecording = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Deletes the temporary copy; the person's own video is never touched. */
export const deleteVideoCopy = (uri: string | undefined): void => {
  if (!uri?.startsWith(Paths.cache.uri)) return;
  try {
    new File(uri).delete();
  } catch {
    // Already gone; the system clears the cache anyway.
  }
};

export const holdRecording = (recording: HeldRecording | null): void => {
  if (held?.videoUri !== recording?.videoUri) deleteVideoCopy(held?.videoUri);
  held = recording;
  listeners.forEach((listener) => listener());
};

export const releaseHeldVideo = (): void => {
  if (held?.videoUri) holdRecording({ ...held, videoUri: undefined });
};

export const heldRecording = (): HeldRecording | null => held;

/** Camera set videos left behind when the app was closed mid-review. */
export const removeLeftoverSetVideos = (): void => {
  try {
    for (const item of new Directory(Paths.cache).list()) {
      if (item instanceof File && item.name.startsWith('pose-set-')) {
        item.delete();
      }
    }
  } catch {
    // The system clears the cache in its own time.
  }
};
