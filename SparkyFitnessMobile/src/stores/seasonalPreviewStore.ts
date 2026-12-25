import { create } from 'zustand';
import type { Season } from '@workspace/shared';

/**
 * Dev Tools' way to see a holiday on any day. Not saved: a restart ends it.
 * `run` moves on with every start, so the splash plays again.
 */
export const useSeasonalPreviewStore = create<{
  season: Season | null;
  run: number;
  preview: (season: Season | null) => void;
}>((set) => ({
  season: null,
  run: 0,
  preview: (season) => set((state) => ({ season, run: state.run + 1 })),
}));
