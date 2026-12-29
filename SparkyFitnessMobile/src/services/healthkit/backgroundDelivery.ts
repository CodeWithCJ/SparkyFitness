import { subscribeAccountChanged } from '../../offline/events';
import {
  subscribeHealthAccountVerified,
  writebackAccount,
  type WritebackAccount,
} from '../shared/writebackAccount';
import {
  enableBackgroundDelivery,
  disableBackgroundDelivery,
  disableAllBackgroundDelivery,
  subscribeToChanges,
  UpdateFrequency,
} from '@kingstinct/react-native-healthkit';
import type {
  ObjectTypeIdentifier,
  SampleTypeIdentifier,
} from '@kingstinct/react-native-healthkit';
import { addLog } from '../LogService';
import { HEALTHKIT_TYPE_MAP } from './index';
import { HEALTH_METRICS } from '../../HealthMetrics';
import type {
  BackgroundDeliveryFrequency,
  HealthMetric,
} from '../../HealthMetrics';
import { loadHealthPreference } from './preferences';
import { getErrorMessage } from '../../utils/errors';

function getBackgroundDeliveryFrequency(
  recordType: string
): BackgroundDeliveryFrequency {
  const metric = HEALTH_METRICS.find((m) => m.recordType === recordType);
  return metric?.backgroundDeliveryFrequency ?? 'daily';
}

type NativeUpdateFrequency =
  (typeof UpdateFrequency)[keyof typeof UpdateFrequency];

function toUpdateFrequency(
  frequency: BackgroundDeliveryFrequency
): NativeUpdateFrequency | null {
  if (frequency === 'none') return null;
  // UpdateFrequency.hourly (2) < UpdateFrequency.daily (3) — lower = more aggressive
  return frequency === 'hourly'
    ? UpdateFrequency.hourly
    : UpdateFrequency.daily;
}

async function getEnabledIdentifierFrequencies(options?: {
  owner?: WritebackAccount;
  forceEnabledRecordTypes?: string[];
  forceDisabledRecordTypes?: string[];
}): Promise<Map<string, NativeUpdateFrequency>> {
  const forceEnabledRecordTypes = new Set(
    options?.forceEnabledRecordTypes ?? []
  );
  const forceDisabledRecordTypes = new Set(
    options?.forceDisabledRecordTypes ?? []
  );
  const identifierFrequencies = new Map<string, NativeUpdateFrequency>();

  // Unscoped UI refreshes share the pending profile lookup, even on failure.
  const enabled = await Promise.all(
    HEALTH_METRICS.map((metric) =>
      isMetricEnabled(
        metric,
        forceEnabledRecordTypes,
        forceDisabledRecordTypes,
        options?.owner
      )
    )
  );
  for (const [index, metric] of HEALTH_METRICS.entries()) {
    if (!enabled[index]) continue;

    const frequency = metric.backgroundDeliveryFrequency ?? 'daily';
    const updateFreq = toUpdateFrequency(frequency);
    if (updateFreq === null) continue;

    for (const id of resolveHKIdentifiers(metric.recordType)) {
      const existing = identifierFrequencies.get(id);
      if (existing === undefined || updateFreq < existing) {
        identifierFrequencies.set(id, updateFreq);
      }
    }
  }

  return identifierFrequencies;
}

async function isMetricEnabled(
  metric: HealthMetric,
  forceEnabledRecordTypes: Set<string>,
  forceDisabledRecordTypes: Set<string>,
  owner?: WritebackAccount
): Promise<boolean> {
  if (forceDisabledRecordTypes.has(metric.recordType)) {
    return false;
  }
  if (forceEnabledRecordTypes.has(metric.recordType)) {
    return true;
  }
  return Boolean(
    await loadHealthPreference<boolean>(
      owner?.importKey(metric.preferenceKey) ?? metric.preferenceKey
    )
  );
}

// Active observer subscriptions keyed by HK identifier
const subscriptions = new Map<string, { remove: () => void }>();

// Module-level state for subscription management
let storedCallback: (() => void) | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
// Incremented each time rebuildSubscriptions is called so that stale async
// rebuilds discard their results instead of registering orphaned observers.
let rebuildGeneration = 0;
// Same pattern for background delivery registration — bumped by
// startObservers/stopObservers so in-flight enableBackgroundDelivery
// calls are discarded after teardown.
let deliveryGeneration = 0;

/**
 * Resolve a metric recordType to the set of real HK identifiers it maps to.
 * BloodPressure expands to systolic + diastolic; the 'BloodPressure' sentinel is skipped.
 * Multiple recordTypes may map to the same HK identifier (e.g. Workout/ExerciseSession/ExerciseRoute
 * all → HKWorkoutTypeIdentifier), so callers should deduplicate when batching.
 */
function resolveHKIdentifiers(recordType: string): string[] {
  if (recordType === 'BloodPressure') {
    return [
      HEALTHKIT_TYPE_MAP['BloodPressureSystolic'],
      HEALTHKIT_TYPE_MAP['BloodPressureDiastolic'],
    ].filter(Boolean);
  }

  // Nutrition has no single observable HK type — HEALTHKIT_TYPE_MAP['Nutrition'] is the
  // writeback sentinel 'Nutrition', not a real type the native call would accept. Observe
  // DietaryEnergyConsumed as a best-effort trigger: most foods include energy, so a new
  // food typically trips it promptly. This is an optimization, NOT correctness — macro-only
  // foods with no energy won't fire it and are instead caught by the daily delivery and the
  // next foreground/manual sync (which use Nutrition's rolling lookback window).
  if (recordType === 'Nutrition') {
    return ['HKQuantityTypeIdentifierDietaryEnergyConsumed'];
  }

  const identifier = HEALTHKIT_TYPE_MAP[recordType];
  if (!identifier || identifier === 'BloodPressure') {
    return [];
  }
  return [identifier];
}

export async function enableBackgroundDeliveryForMetric(
  recordType: string
): Promise<void> {
  const frequency = getBackgroundDeliveryFrequency(recordType);
  if (toUpdateFrequency(frequency) === null) {
    addLog(
      `[BackgroundDelivery] Skipping background delivery for ${recordType} (foreground-only)`,
      'DEBUG'
    );
  }

  const desiredFrequencies = await getEnabledIdentifierFrequencies({
    forceEnabledRecordTypes: [recordType],
  });
  const identifiers = resolveHKIdentifiers(recordType);
  for (const id of identifiers) {
    const desiredFrequency = desiredFrequencies.get(id);
    if (desiredFrequency === undefined) {
      continue;
    }

    try {
      await enableBackgroundDelivery(
        id as ObjectTypeIdentifier,
        desiredFrequency
      );
    } catch (error) {
      const message = getErrorMessage(error);
      addLog(
        `[BackgroundDelivery] Failed to enable for ${id}: ${message}`,
        'ERROR'
      );
    }
  }
}

export async function disableBackgroundDeliveryForMetric(
  recordType: string
): Promise<void> {
  const identifiers = resolveHKIdentifiers(recordType);
  const desiredFrequencies = await getEnabledIdentifierFrequencies({
    forceDisabledRecordTypes: [recordType],
  });

  for (const id of identifiers) {
    const desiredFrequency = desiredFrequencies.get(id);
    if (desiredFrequency !== undefined) {
      addLog(
        `[BackgroundDelivery] Keeping delivery for ${id}: still needed by another enabled metric`,
        'DEBUG'
      );
      try {
        await enableBackgroundDelivery(
          id as ObjectTypeIdentifier,
          desiredFrequency
        );
      } catch (error) {
        const message = getErrorMessage(error);
        addLog(
          `[BackgroundDelivery] Failed to update frequency for ${id}: ${message}`,
          'ERROR'
        );
      }
      continue;
    }
    try {
      await disableBackgroundDelivery(id as ObjectTypeIdentifier);
    } catch (error) {
      const message = getErrorMessage(error);
      addLog(
        `[BackgroundDelivery] Failed to disable for ${id}: ${message}`,
        'ERROR'
      );
    }
  }
}

export async function setupBackgroundDeliveryForEnabledMetrics(
  generation?: number,
  owner?: WritebackAccount
): Promise<void> {
  const gen = generation ?? deliveryGeneration;
  const identifierFrequencies = await getEnabledIdentifierFrequencies({
    owner,
  });

  if (gen !== deliveryGeneration || (owner && !owner.current())) {
    addLog(
      `[BackgroundDelivery] Discarding stale delivery setup (generation ${gen}, current ${deliveryGeneration})`,
      'DEBUG'
    );
    return;
  }

  addLog(
    `[BackgroundDelivery] Registering background delivery for ${identifierFrequencies.size} HK types`,
    'DEBUG'
  );

  for (const [id, freq] of identifierFrequencies) {
    if (gen !== deliveryGeneration || (owner && !owner.current())) {
      addLog(
        `[BackgroundDelivery] Aborting delivery registration mid-loop (generation ${gen}, current ${deliveryGeneration})`,
        'DEBUG'
      );
      return;
    }
    try {
      await enableBackgroundDelivery(id as ObjectTypeIdentifier, freq);
    } catch (error) {
      const message = getErrorMessage(error);
      addLog(
        `[BackgroundDelivery] Failed to enable for ${id}: ${message}`,
        'ERROR'
      );
    }
  }
}

/**
 * Read current metric preferences and (re-)subscribe to HealthKit observer
 * queries for all enabled metrics. Cleans up any existing subscriptions first.
 */
function rebuildSubscriptions(owner?: WritebackAccount): void {
  cleanupAllSubscriptions();
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = null;

  const callback = storedCallback;
  if (!callback) return;

  const generation = ++rebuildGeneration;

  const identifiersToSubscribe = new Set<string>();
  const enabledChecks: Promise<void>[] = [];

  for (const metric of HEALTH_METRICS) {
    enabledChecks.push(
      loadHealthPreference<boolean>(
        owner?.importKey(metric.preferenceKey) ?? metric.preferenceKey
      ).then((enabled) => {
        if (!enabled) return;
        for (const id of resolveHKIdentifiers(metric.recordType)) {
          identifiersToSubscribe.add(id);
        }
      })
    );
  }

  const debouncedCallback = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      callback();
    }, 5000);
  };

  Promise.all(enabledChecks)
    .then(() => {
      // A newer rebuild was started while we were loading preferences —
      // discard these results to avoid registering orphaned observers.
      if (generation !== rebuildGeneration || (owner && !owner.current())) {
        addLog(
          `[BackgroundDelivery] Discarding stale rebuild (generation ${generation}, current ${rebuildGeneration})`,
          'DEBUG'
        );
        return;
      }

      addLog(
        `[BackgroundDelivery] Subscribing to changes for ${identifiersToSubscribe.size} HK types`,
        'DEBUG'
      );
      for (const id of identifiersToSubscribe) {
        try {
          const sub = subscribeToChanges(id as SampleTypeIdentifier, () => {
            if (generation !== rebuildGeneration) return;
            addLog(`[BackgroundDelivery] Change detected for ${id}`, 'DEBUG');
            debouncedCallback();
          });
          subscriptions.set(id, sub);
        } catch (error) {
          const message = getErrorMessage(error);
          addLog(
            `[BackgroundDelivery] Failed to subscribe to ${id}: ${message}`,
            'ERROR'
          );
        }
      }
    })
    .catch((error) => {
      const message = getErrorMessage(error);
      addLog(
        `[BackgroundDelivery] Failed to set up subscriptions: ${message}`,
        'ERROR'
      );
    });
}

/**
 * Subscribe to HealthKit observer queries for all enabled metrics.
 * When any observer fires (typically after phone unlock with new data),
 * waits for a debounce window then invokes `onDataAvailable` once.
 * Returns a cleanup function.
 */
export function subscribeToEnabledMetricChanges(
  onDataAvailable: () => void
): () => void {
  storedCallback = onDataAvailable;
  rebuildSubscriptions();

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = null;
    ++rebuildGeneration;
    cleanupAllSubscriptions();
    storedCallback = null;
  };
}

/**
 * Rebuild observer subscriptions from current metric preferences.
 * Call this after toggling metrics in Settings so that newly enabled
 * metrics start firing observers, and disabled ones stop.
 * No-op if subscribeToEnabledMetricChanges has not been called yet.
 */
export function refreshSubscriptions(): void {
  if (!storedCallback) return;
  rebuildSubscriptions();
}

let stopWatching: (() => void) | undefined;
let deliveryUpdates = Promise.resolve();

function resetObservers() {
  ++deliveryGeneration;
  ++rebuildGeneration;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = null;
  cleanupAllSubscriptions();
  // Finish any old enable call before disabling it, and finish disabling
  // before enabling delivery for the next profile.
  deliveryUpdates = deliveryUpdates
    .then(() => disableAllBackgroundDelivery())
    .then(() => undefined)
    .catch((error) => {
      addLog(
        `[BackgroundDelivery] Failed to disable all background delivery: ${getErrorMessage(error)}`,
        'ERROR'
      );
    });
}

export function startObservers(onDataAvailable: () => void): void {
  stopWatching?.();
  storedCallback = onDataAvailable;
  let active: WritebackAccount | undefined;
  const register = (owner: WritebackAccount) => {
    if (
      !owner.current() ||
      (active?.current() && owner.importKey('') === active.importKey(''))
    )
      return;
    if (active) resetObservers();
    active = owner;
    const generation = deliveryGeneration;
    rebuildSubscriptions(owner);
    deliveryUpdates = deliveryUpdates
      .then(() => setupBackgroundDeliveryForEnabledMetrics(generation, owner))
      .catch((error) => {
        addLog(
          `[BackgroundDelivery] Failed to setup background delivery: ${getErrorMessage(error)}`,
          'ERROR'
        );
      });
  };
  const reload = () => {
    active = undefined;
    resetObservers();
    // On failure stay unsubscribed until a sync or settings read verifies the account.
    void writebackAccount();
  };
  const unsubscribe = subscribeAccountChanged(reload);
  const stopVerified = subscribeHealthAccountVerified(register);
  stopWatching = () => {
    unsubscribe();
    stopVerified();
  };
  reload();
}

export function stopObservers(): void {
  stopWatching?.();
  stopWatching = undefined;
  storedCallback = null;
  resetObservers();
}

export function cleanupAllSubscriptions(): void {
  for (const [id, sub] of subscriptions) {
    try {
      sub.remove();
    } catch (error) {
      const message = getErrorMessage(error);
      addLog(
        `[BackgroundDelivery] Failed to remove subscription for ${id}: ${message}`,
        'ERROR'
      );
    }
  }
  subscriptions.clear();
}

export { disableAllBackgroundDelivery };
