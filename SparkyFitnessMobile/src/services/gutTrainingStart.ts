import AsyncStorage from '@react-native-async-storage/async-storage';

import { currentServerId } from './notificationServerScope';

// The weeks of the gut-training build-up are counted from the day the person
// first saw it for this race. A start that moved with today would restart the
// build-up every day, so the day is kept; a different race starts it afresh.
// It is kept per server, so a second account with the same race date does not
// inherit the first one's start (the older unscoped record is ignored).
const GUT_TRAINING_START_KEY_PREFIX = '@SparkyFitness/gutTrainingStart:';

interface StoredStart {
  raceDay: string;
  startDay: string;
}

/** The day this race's build-up began, remembering today if it is new. */
export async function getGutTrainingStartDay(
  raceDay: string,
  today: string
): Promise<string> {
  const serverId = await currentServerId();
  // Without a server there is no one to keep the day for.
  if (!serverId) return today;
  const key = `${GUT_TRAINING_START_KEY_PREFIX}${serverId}`;
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw) {
      const stored = JSON.parse(raw) as Partial<StoredStart>;
      if (
        stored.raceDay === raceDay &&
        typeof stored.startDay === 'string' &&
        stored.startDay <= today
      ) {
        return stored.startDay;
      }
    }
  } catch {
    // an unreadable record just means starting from today
  }
  try {
    await AsyncStorage.setItem(
      key,
      JSON.stringify({ raceDay, startDay: today } satisfies StoredStart)
    );
  } catch {
    // the build-up still shows; it will be offered from today again next time
  }
  return today;
}
