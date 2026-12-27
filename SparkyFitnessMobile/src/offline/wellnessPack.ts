/**
 * The part of the offline pack for medications, mood, measurements and
 * symptoms (#4263): the last week, saved under the keys the screens read.
 * It asks the server directly, so it never saves a copy back onto itself.
 */
import {
  fetchCustomCategories,
  fetchCustomMeasurementsByDate,
  fetchLatestCheckInMeasurementsOnOrBefore,
  fetchLatestManualCustomEntriesOnOrBefore,
  fetchMeasurements,
} from '../services/api/measurementsApi';
import {
  getSiteSuggestion,
  listEntries,
  listInjections,
  listMedications,
  listPens,
  listTitration,
} from '../services/api/medicationsApi';
import {
  fetchCustomMoods,
  fetchMoodCheckinsForDate,
} from '../services/api/moodApi';
import {
  fetchOngoingEpisodes,
  fetchSymptomDefinitions,
  fetchSymptomEntriesDetailed,
  fetchSymptomFreeDays,
} from '../services/api/symptomsApi';
import {
  fetchJournalEntries,
  fetchJournalPrompts,
  fetchJournalStats,
} from '../services/api/journalApi';
import { JOURNAL_RECENT_KEY } from './journalOffline';
import { fetchFeatureChoices } from '../services/api/featureChoicesApi';
import { ApiError } from '../services/api/errors';
import { addLog } from '../services/LogService';
import { addDays, getTodayDate } from '../utils/dateUtils';
import { accountGeneration } from './accountGeneration';
import { getCacheRow, putCacheRows } from './cacheStore';
import { featureChoiceWrites, writeUnlessChanged } from './featureChoiceWrites';
import { CACHE_COLLECTIONS, SINGLE_DOCUMENT_KEY } from './collections';
import type { OfflineDb } from './types';
import { DOSE_HISTORY_KEY, WELLNESS_PACK_KEY } from './wellnessReads';

const DAYS = 7;
/** Doses are kept longer, so adherence and the calendar work offline. */
const DOSE_DAYS = 90;
const FRESH_MS = 6 * 60 * 60 * 1000;

/** True when the health logs have not all been saved recently. */
export async function wellnessRefreshDue(
  db: OfflineDb,
  serverConfigId: string
): Promise<boolean> {
  const marker = await getCacheRow(
    db,
    serverConfigId,
    CACHE_COLLECTIONS.pack,
    WELLNESS_PACK_KEY
  );
  const saved = marker?.payload as
    { completedAt?: number; complete?: boolean } | undefined;
  return !saved?.complete || Date.now() - (saved.completedAt ?? 0) > FRESH_MS;
}

export async function refreshWellness(
  db: OfflineDb,
  serverConfigId: string,
  startedUnder: number
): Promise<void> {
  const today = getTodayDate();
  const days = Array.from({ length: DAYS }, (_, i) => addDays(today, -i));
  const oldest = days[days.length - 1];

  const put = async (collection: string, key: string, payload: unknown) => {
    if (accountGeneration() !== startedUnder) return;
    await putCacheRows(db, serverConfigId, collection, [{ key, payload }]);
  };
  /** The shape `keptRead` saves. */
  const keep = (collection: string, key: string, value: unknown) =>
    put(collection, key, { value });

  let kept = 0;
  let failed = 0;
  /** Collections a failed part may not have filled. */
  const missed: string[] = [];
  const part = async (
    name: string,
    collections: readonly string[],
    work: () => Promise<void>
  ) => {
    if (accountGeneration() !== startedUnder) return;
    try {
      await work();
      kept += 1;
    } catch (error) {
      missed.push(...collections);
      // An older server without this route will not have it next time either.
      if (!(error instanceof ApiError && error.statusCode === 404)) {
        failed += 1;
      }
      addLog(`[Offline] ${name} not refreshed: ${error}`, 'WARNING');
    }
  };

  await part('Feature choices', [], async () => {
    const readUnder = featureChoiceWrites();
    const choices = await fetchFeatureChoices();
    // A change saved during the read is newer than this answer.
    await writeUnlessChanged(readUnder, () =>
      keep(CACHE_COLLECTIONS.featureChoices, SINGLE_DOCUMENT_KEY, choices)
    );
  });
  await part(
    'Medications',
    [
      CACHE_COLLECTIONS.medications,
      CACHE_COLLECTIONS.medicationEntriesDay,
      CACHE_COLLECTIONS.injections,
      CACHE_COLLECTIONS.pens,
      CACHE_COLLECTIONS.titration,
      CACHE_COLLECTIONS.siteSuggestion,
    ],
    async () => {
      const all = await listMedications();
      await keep(CACHE_COLLECTIONS.medications, 'all', all);
      await keep(
        CACHE_COLLECTIONS.medications,
        'active',
        await listMedications({ activeOnly: true })
      );
      const since = addDays(today, -(DOSE_DAYS - 1));
      const doses = await listEntries({ fromDate: since, toDate: today });
      for (let day = today; day >= since; day = addDays(day, -1)) {
        await put(
          CACHE_COLLECTIONS.medicationEntriesDay,
          day,
          doses.filter((entry) => entry.entry_date.slice(0, 10) === day)
        );
      }
      await put(CACHE_COLLECTIONS.pack, DOSE_HISTORY_KEY, { since });
      for (const med of all.filter((m) => m.is_glp1 && m.is_active)) {
        await keep(
          CACHE_COLLECTIONS.injections,
          med.id,
          await listInjections(med.id)
        );
        await keep(CACHE_COLLECTIONS.pens, med.id, await listPens(med.id));
        await keep(
          CACHE_COLLECTIONS.titration,
          med.id,
          await listTitration(med.id)
        );
        await keep(
          CACHE_COLLECTIONS.siteSuggestion,
          med.id,
          await getSiteSuggestion(med.id)
        );
      }
    }
  );
  await part(
    'Mood',
    [CACHE_COLLECTIONS.moodOther, CACHE_COLLECTIONS.moodDay],
    async () => {
      await keep(
        CACHE_COLLECTIONS.moodOther,
        'customMoods',
        await fetchCustomMoods()
      );
      for (const day of days) {
        await keep(
          CACHE_COLLECTIONS.moodDay,
          day,
          await fetchMoodCheckinsForDate(day)
        );
      }
    }
  );
  await part(
    'Measurements',
    [
      CACHE_COLLECTIONS.measurementOther,
      CACHE_COLLECTIONS.checkInDay,
      CACHE_COLLECTIONS.customDay,
    ],
    async () => {
      await keep(
        CACHE_COLLECTIONS.measurementOther,
        'categories',
        await fetchCustomCategories()
      );
      await keep(
        CACHE_COLLECTIONS.measurementOther,
        `latest:${today}`,
        await fetchLatestCheckInMeasurementsOnOrBefore(today)
      );
      for (const day of days) {
        await keep(
          CACHE_COLLECTIONS.checkInDay,
          day,
          await fetchMeasurements(day)
        );
        await keep(
          CACHE_COLLECTIONS.customDay,
          day,
          await fetchCustomMeasurementsByDate(day)
        );
      }
    }
  );
  await part('Previous custom values', [], async () => {
    await keep(
      CACHE_COLLECTIONS.measurementOther,
      `latestCustom:${today}`,
      await fetchLatestManualCustomEntriesOnOrBefore(today)
    );
  });
  await part(
    'Symptoms',
    [
      CACHE_COLLECTIONS.symptomOther,
      CACHE_COLLECTIONS.symptomDay,
      CACHE_COLLECTIONS.symptomFreeDay,
    ],
    async () => {
      await keep(
        CACHE_COLLECTIONS.symptomOther,
        'definitions',
        await fetchSymptomDefinitions()
      );
      await keep(
        CACHE_COLLECTIONS.symptomOther,
        'ongoing',
        await fetchOngoingEpisodes()
      );
      for (const day of days) {
        await put(
          CACHE_COLLECTIONS.symptomDay,
          `${day}_${day}_0`,
          await fetchSymptomEntriesDetailed(day, day)
        );
      }
      await put(
        CACHE_COLLECTIONS.symptomFreeDay,
        `${oldest}_${today}`,
        await fetchSymptomFreeDays(oldest, today)
      );
    }
  );

  await part('Journal', [CACHE_COLLECTIONS.journal], async () => {
    await put(
      CACHE_COLLECTIONS.journal,
      JOURNAL_RECENT_KEY,
      await fetchJournalEntries({
        startDate: addDays(today, -365),
        endDate: addDays(today, 1),
        status: 'all',
        limit: 100,
      })
    );
    await keep(
      CACHE_COLLECTIONS.journal,
      'stats',
      await fetchJournalStats(today)
    );
    await keep(
      CACHE_COLLECTIONS.journal,
      'prompts',
      await fetchJournalPrompts()
    );
  });

  // With something saved, a day that starts offline reads as an empty one.
  if (kept > 0) {
    await put(CACHE_COLLECTIONS.pack, WELLNESS_PACK_KEY, {
      completedAt: Date.now(),
      complete: failed === 0,
      missed,
      since: oldest,
    });
  }
}
