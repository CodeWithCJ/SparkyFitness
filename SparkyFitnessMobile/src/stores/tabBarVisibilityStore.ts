import { create } from 'zustand';

/** Whether scrolling has hidden the tab bar. Not saved: every launch and tab change shows it. */
export const useTabBarVisibilityStore = create<{
  hidden: boolean;
  setHidden: (hidden: boolean) => void;
}>((set) => ({
  hidden: false,
  setHidden: (hidden) => set({ hidden }),
}));
