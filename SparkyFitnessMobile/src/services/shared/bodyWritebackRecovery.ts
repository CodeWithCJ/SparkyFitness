import { addLog } from '../LogService';
import { hasLegacyExports } from './writebackTracking';
import { loadActiveWritebackMetrics } from './healthPermissionSets';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isDayString } from '@workspace/shared';
import type { PreferenceFunctions } from './preferences';
import type { WritebackAccount } from './writebackAccount';
import {
  bodySlotEmpty,
  bodySignatureKey,
  bodyValueForDay,
  checkInRowsByDate,
  type BodyWritebackMetricId,
} from './bodyWriteback';
import { MAX_WRITEBACK_DAYS } from './writebackDates';
import { addDays } from '../../utils/dateUtils';
import type { CheckInMeasurementRange } from '../../types/measurements';
import { fetchMeasurementsRange } from '../api/measurementsApi';

type RetryScope = { metrics: Set<string>; row?: CheckInMeasurementRange };
export type BodyWritebackScope = 'sync' | 'targeted' | RetryScope;

// Read the whole bounded body window even when yesterday's run succeeded.
// Only a normal sync looks for late arrivals. Explicit dates and recovery
// keep their exact range. Only first arrivals can reuse the discovery read.
export async function loadBodyRows(scope: BodyWritebackScope, dates: string[]) {
  if (typeof scope === 'object' && scope.row)
    return new Map([[dates[0], scope.row]]);
  const end = dates[dates.length - 1];
  const start = scope === 'sync' ? addDays(end, -MAX_WRITEBACK_DAYS) : dates[0];
  const rows = await fetchMeasurementsRange(start, end);
  if (!Array.isArray(rows) || rows.some((row) => !isDayString(row?.entry_date)))
    throw new Error('Invalid check-in range');
  return checkInRowsByDate(rows);
}

// A single broken day holds the cursor but must not block other pending days.
// Quota exhaustion and account changes stop the whole run.
export type WritebackOutcome = 'complete' | 'failed' | 'stop';

// A duplicate check can fail before the previous export is touched.
// Keep its signature so reverting an edit can cancel the retry without
// recreating a record the user may have removed from Health Connect.
export const DEFERRED_BODY_PREFIX = 'deferred:';

// Recheck consent after the fetch and duplicate check. Only an untracked
// first reading needs a new retry marker if that read fails. Tomorrow it
// may be outside the rolling window. A real opt-out must leave tracking alone.
export async function beginBodyExport(
  account: WritebackAccount,
  {
    loadHealthPreference,
    saveHealthPreference,
  }: Pick<PreferenceFunctions, 'loadHealthPreference' | 'saveHealthPreference'>,
  preferenceKey: string | undefined,
  signatureKey: string,
  firstReading: boolean
): Promise<boolean> {
  if (preferenceKey) {
    let enabled: boolean | null;
    try {
      enabled = await loadHealthPreference<boolean>(
        account.key(preferenceKey),
        'permission'
      );
    } catch (error) {
      if (firstReading && account.current())
        await saveHealthPreference(signatureKey, '');
      throw error;
    }
    if (enabled !== true) return false;
  }
  // Invalidate the previous signature before touching any native records.
  account.check();
  await saveHealthPreference(signatureKey, '');
  return true;
}

function needsRetry(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const value: unknown = JSON.parse(raw);
    return (
      value === '' ||
      (typeof value === 'string' && value.startsWith(DEFERRED_BODY_PREFIX))
    );
  } catch {
    // Corrupt storage is not evidence of an unfinished export.
    return false;
  }
}

// A broken retry index must hold the cursor without preventing unrelated
// ordinary writes. An account change still stops the entire run.
export async function prepareBodyRetries(
  ...args: Parameters<typeof planBodyRetries>
) {
  try {
    return await planBodyRetries(...args);
  } catch {
    args[0].check();
    addLog(
      '[Writeback] Could not prepare body measurement retries. Keeping the sync cursor for the next run.',
      'ERROR'
    );
    return async (): Promise<WritebackOutcome> => 'failed';
  }
}

// Both native writers invalidate the previous signature before deleting a
// record, then replace it only after saving and tracking its replacement.
// Use that durable state to find interrupted dates outside the normal overlap.
// Keep the normal window bounded and never replay unrelated diary metrics.
// Reserve first arrivals as soon as the range is known. Even an ordinary
// write can stop on quota before we reach historical days. Run the reserved
// work after the ordinary window so today's measurements retain priority.
async function planBodyRetries(
  account: WritebackAccount,
  platform: string,
  dates: string[],
  enabled: BodyWritebackMetricId[],
  retry: (day: string, scope: RetryScope) => Promise<WritebackOutcome>,
  load: PreferenceFunctions['loadHealthPreference'],
  recent: ReadonlyMap<string, CheckInMeasurementRange> | null = null
): Promise<() => Promise<WritebackOutcome>> {
  if (!enabled.length || !dates.length) return async () => 'complete';
  const prefix = platform + ':' + account.key('');
  const names = new Map(
    enabled.map((id) => [prefix + bodySignatureKey(id, ''), id])
  );
  const keys = await AsyncStorage.getAllKeys();
  const seen = new Set(keys);
  // The native writers skip records owned by an unknown pre-upgrade account.
  // Never reserve (or repeatedly retry) a slot they cannot process.
  const blockedByLegacy = async (
    metric: BodyWritebackMetricId,
    day: string
  ) => {
    const base = bodySignatureKey(metric, '').slice(0, -4);
    const handles = [base + 'Ids:' + day, base + 'Uuids:' + day].filter((key) =>
      seen.has(platform + ':' + key)
    );
    return handles.length > 0 && hasLegacyExports(platform, ...handles);
  };
  const oldest = addDays(dates[dates.length - 1], -MAX_WRITEBACK_DAYS);
  // An empty slot is the only safe baseline for discovering a first arrival.
  // Never backfill a pre-existing value or reset tracking left by a failure.
  // Use the same signature as the writers, so removal clears it too.
  if (recent) {
    const empty: [string, string][] = [];
    for (let day = oldest; day < dates[0]; day = addDays(day, 1)) {
      const row = recent.get(day);
      for (const [name, metric] of names) {
        const key = name + day;
        if (seen.has(key) || !bodySlotEmpty(metric, row)) continue;
        if (await blockedByLegacy(metric, day)) continue;
        const base = name.slice(0, -4);
        // Opting in again clears the old empty signature. The native writer
        // may have left an empty list, which owns no records. Treat any
        // other stored value (including damaged tracking) conservatively.
        const handles = [base + 'Ids:' + day, base + 'Uuids:' + day].filter(
          (handle) => seen.has(handle)
        );
        if (
          handles.length &&
          (await AsyncStorage.multiGet(handles)).some(([, raw]) => raw !== '[]')
        )
          continue;
        empty.push([key, JSON.stringify('none')]);
      }
    }
    if (empty.length) {
      account.check();
      await AsyncStorage.multiSet(empty);
    }
  }
  const candidates = keys.filter(
    (key) =>
      key.startsWith(prefix) &&
      names.has(key.slice(0, -10)) &&
      isDayString(key.slice(-10)) &&
      (key.slice(-10) < dates[0] ||
        (recent && key.slice(-10) <= dates[dates.length - 1]))
  );
  const incomplete = new Map<string, RetryScope>();
  const arrivals = new Map<string, BodyWritebackMetricId>();
  for (let i = 0; i < candidates.length; i += 200) {
    account.check();
    for (const [key, value] of await AsyncStorage.multiGet(
      candidates.slice(i, i + 200)
    )) {
      const day = key.slice(-10);
      const metric = names.get(key.slice(0, -10));
      if (!metric) continue;
      if (
        value === JSON.stringify('none') &&
        recent &&
        day >= oldest &&
        bodyValueForDay(metric, recent.get(day)) !== null
      ) {
        if (!(await blockedByLegacy(metric, day))) arrivals.set(key, metric);
      } else if (day < dates[0] && needsRetry(value)) {
        if (await blockedByLegacy(metric, day)) continue;
        // A pending replacement always needs a fresh read, even if another
        // metric just arrived on the same day.
        const scope = incomplete.get(day) ?? { metrics: new Set<string>() };
        scope.metrics.add(metric);
        incomplete.set(day, scope);
      }
    }
  }
  let outcome: WritebackOutcome = 'complete';
  if (arrivals.size) {
    // Opt-out may have happened during the range request. Turning 'none'
    // into pending would survive the empty-slot reset on a later opt-in.
    const { active, failed, unreadable } = await loadActiveWritebackMetrics(
      account,
      load,
      new Set(arrivals.values())
    );
    if (failed) outcome = 'failed';
    const reservations: [string, string][] = [];
    for (const [key, metric] of arrivals) {
      // An unavailable switch can recover after this date leaves discovery.
      // Reserve the retry only. A later run must still confirm consent.
      if (unreadable.has(metric)) {
        reservations.push([key, JSON.stringify('')]);
        continue;
      }
      if (!active.some((m) => m.id === metric)) continue;
      const day = key.slice(-10);
      // A long gap between syncs can bring day seven into the ordinary
      // window. Reserve it before quota can stop an earlier metric, but
      // leave the ordinary pass responsible for writing it exactly once.
      reservations.push([key, JSON.stringify('')]);
      if (day >= dates[0]) continue;
      const scope = incomplete.get(day) ?? {
        metrics: new Set<string>(),
        row: recent?.get(day),
      };
      scope.metrics.add(metric);
      incomplete.set(day, scope);
    }
    account.check();
    if (reservations.length) await AsyncStorage.multiSet(reservations);
  }
  return async () => {
    for (const [day, scope] of incomplete) {
      if (!account.current()) return 'stop';
      const result = await retry(day, scope);
      if (result === 'stop' || !account.current()) return 'stop';
      if (result === 'failed') outcome = 'failed';
    }
    return outcome;
  };
}
