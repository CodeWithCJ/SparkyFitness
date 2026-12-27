/**
 * What this browser already showed, kept per person so a shared browser never
 * mixes them. Storage that is blocked or full only means it shows again.
 */
const greetingKey = (userId: string) => `sparky.seasonalGreeting.${userId}`;
const reviewCardKey = (userId: string) =>
  `sparky.yearInReviewDismissed.${userId}`;

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Shown again next time.
  }
}

// Per tab, so the splash greets each time the app is opened, not on a reload.
export function wasGreetingShown(userId: string, day: string): boolean {
  try {
    return window.sessionStorage.getItem(greetingKey(userId)) === day;
  } catch {
    return false;
  }
}

export function markGreetingShown(userId: string, day: string): void {
  try {
    window.sessionStorage.setItem(greetingKey(userId), day);
  } catch {
    // Shown again on the next load.
  }
}

const autoReviewKey = (userId: string) =>
  `sparky.yearInReviewAutoShown.${userId}`;

export const wasReviewAutoShown = (userId: string, year: number) =>
  read(autoReviewKey(userId)) === String(year);
export const markReviewAutoShown = (userId: string, year: number) =>
  write(autoReviewKey(userId), String(year));
export const wasReviewCardDismissed = (userId: string, year: number) =>
  read(reviewCardKey(userId)) === String(year);
export const dismissReviewCard = (userId: string, year: number) =>
  write(reviewCardKey(userId), String(year));
