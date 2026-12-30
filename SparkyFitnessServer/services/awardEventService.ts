import axios from 'axios';
import {
  BUNDLED_AWARD_EVENTS,
  readAwardEvents,
  type AwardEvent,
} from '@workspace/shared';
import achievementRepository from '../models/achievementRepository.js';
import {
  isAchievementsEnabled,
  isVersionCheckEnabled,
} from '../models/globalSettingsRepository.js';
import { log } from '../config/logging.js';

/**
 * Limited-time awards. The project publishes them as one JSON list, made and
 * checked by CI from the Markdown files in `awards/`; nothing about this
 * server or its people is sent. The admin's "Check for New Releases" switch
 * covers it like the announcement: off means no request to GitHub, and the
 * list that came with the release is used.
 */
const EVENTS_URL =
  'https://raw.githubusercontent.com/CodeWithCJ/SparkyFitness/main/awards/index.json';
const REFRESH_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;
const MAX_BYTES = 256 * 1024;

let nextRefresh = 0;

async function fetchEvents(): Promise<AwardEvent[] | null> {
  try {
    const { data } = await axios.get<unknown>(EVENTS_URL, {
      timeout: 5000,
      maxContentLength: MAX_BYTES,
      maxRedirects: 0,
      responseType: 'json',
      headers: { 'User-Agent': 'SparkyFitness-App' },
    });
    const events = readAwardEvents(data);
    if (!events)
      log('warn', '[ACHIEVEMENTS] The award events list was not understood.');
    return events;
  } catch (error) {
    log(
      'warn',
      `[ACHIEVEMENTS] Could not fetch award events: ${error instanceof Error ? error.message : String(error)}`
    );
    return null;
  }
}

/** Called every minute; asks GitHub a few times a day. */
export async function refreshAwardEvents(
  now: number = Date.now()
): Promise<void> {
  if (now < nextRefresh) return;
  if (!(await isAchievementsEnabled())) return;
  nextRefresh = now + RETRY_MS;
  try {
    await achievementRepository.saveEvents(
      readAwardEvents(BUNDLED_AWARD_EVENTS) ?? [],
      false
    );
    if (!(await isVersionCheckEnabled())) return;
    const events = await fetchEvents();
    if (!events) return;
    await achievementRepository.saveEvents(events, true);
    nextRefresh = now + REFRESH_MS;
  } catch (error) {
    // Scoring goes on with the events already stored.
    log('error', '[ACHIEVEMENTS] Saving award events failed:', error);
  }
}
