import {
  forgetObserverScope,
  loadObserverScope,
  rememberObserverScope,
  type ObserverScope,
} from './observerScope';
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
  owner?: ObserverScope;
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
  owner?: ObserverScope
): Promise<boolean> {
  if (forceDisabledRecordTypes.has(metric.recordType)) {
    return false;
  }
  if (forceEnabledRecordTypes.has(metric.recordType)) {
    return true;
  }
  return (
    (await loadHealthPreference<boolean>(
      owner?.importKey(metric.preferenceKey) ?? metric.preferenceKey,
      'permission'
    )) === true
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
// Retry incomplete local setup on the next successful profile verification.
let retryRegistration = false;
// Native delivery survives a React unmount. Only a successful native clear
// can retire a failed cleanup, even if the observer generation has changed.
let retryNativeCleanup = false;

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

// A native failure for one type must not prevent the other types from
// registering. Only enable failures belong to a particular observer setup.
async function updateDelivery(
  id: string,
  frequency: NativeUpdateFrequency | undefined,
  generation: number
): Promise<void> {
  try {
    const type = id as ObjectTypeIdentifier;
    const success =
      frequency === undefined
        ? await disableBackgroundDelivery(type)
        : await enableBackgroundDelivery(type, frequency);
    if (success === false) throw new Error('HealthKit returned false');
  } catch (error) {
    if (frequency === undefined) retryNativeCleanup = true;
    else if (generation === deliveryGeneration) retryRegistration = true;
    addLog(
      `[BackgroundDelivery] Failed to ${frequency === undefined ? 'disable' : 'enable'} for ${id}: ${getErrorMessage(error)}`,
      'ERROR'
    );
  }
}

export async function enableBackgroundDeliveryForMetric(
  recordType: string,
  owner?: ObserverScope
): Promise<void> {
  const generation = deliveryGeneration;
  const frequency = getBackgroundDeliveryFrequency(recordType);
  if (toUpdateFrequency(frequency) === null) {
    addLog(
      `[BackgroundDelivery] Skipping background delivery for ${recordType} (foreground-only)`,
      'DEBUG'
    );
  }

  const desiredFrequencies = await getEnabledIdentifierFrequencies({
    owner,
    forceEnabledRecordTypes: [recordType],
  });
  const identifiers = resolveHKIdentifiers(recordType);
  for (const id of identifiers) {
    if (generation !== deliveryGeneration || (owner && !owner.current()))
      return;
    const desiredFrequency = desiredFrequencies.get(id);
    if (desiredFrequency === undefined) continue;
    await updateDelivery(id, desiredFrequency, generation);
  }
}

export async function disableBackgroundDeliveryForMetric(
  recordType: string,
  owner?: ObserverScope
): Promise<void> {
  const generation = deliveryGeneration;
  const identifiers = resolveHKIdentifiers(recordType);
  const desiredFrequencies = await getEnabledIdentifierFrequencies({
    owner,
    forceDisabledRecordTypes: [recordType],
  });

  for (const id of identifiers) {
    if (generation !== deliveryGeneration || (owner && !owner.current()))
      return;
    const desiredFrequency = desiredFrequencies.get(id);
    await updateDelivery(id, desiredFrequency, generation);
  }
}

export async function setupBackgroundDeliveryForEnabledMetrics(
  generation?: number,
  owner?: ObserverScope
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
    await updateDelivery(id, freq, gen);
  }
}

/**
 * Read current metric preferences and (re-)subscribe to HealthKit observer
 * queries for all enabled metrics. Cleans up any existing subscriptions first.
 */
function rebuildSubscriptions(owner?: ObserverScope): void {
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
        owner?.importKey(metric.preferenceKey) ?? metric.preferenceKey,
        'permission'
      ).then((enabled) => {
        if (enabled !== true) return;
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
          if (generation === rebuildGeneration) retryRegistration = true;
          const message = getErrorMessage(error);
          addLog(
            `[BackgroundDelivery] Failed to subscribe to ${id}: ${message}`,
            'ERROR'
          );
        }
      }
    })
    .catch((error) => {
      if (generation === rebuildGeneration) retryRegistration = true;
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

// Keep setting up the current profile even if HealthKit failed to remove
// old delivery types. The next verification will retry the full reset.
async function clearBackgroundDelivery(): Promise<void> {
  try {
    if ((await disableAllBackgroundDelivery()) === false) {
      throw new Error('HealthKit returned false');
    }
    retryNativeCleanup = false;
  } catch (error) {
    retryNativeCleanup = true;
    addLog(
      `[BackgroundDelivery] Failed to disable all background delivery: ${getErrorMessage(error)}`,
      'ERROR'
    );
  }
}

/**
 * Use the screen's verified profile even when the network has gone away.
 * Serialize native updates with account resets. A bulk save can partially
 * succeed in either direction, so rebuild from the persisted settings.
 */
export function refreshSubscriptions(
  verified: WritebackAccount | null,
  change?: { recordType: string; enabled: boolean }
): void {
  // Offline opt-outs can remove observers restored at startup. The cached
  // scope is only for notifications and never authorizes a new import.
  if (!verified && change?.enabled) return;
  const owner = verified ?? activeScope;
  if (!storedCallback || !owner?.current()) return;
  rebuildSubscriptions(owner);
  const generation = deliveryGeneration;
  deliveryUpdates = deliveryUpdates
    .then(async () => {
      if (generation !== deliveryGeneration || !owner.current()) return;
      if (change) {
        const update = change.enabled
          ? enableBackgroundDeliveryForMetric
          : disableBackgroundDeliveryForMetric;
        await update(change.recordType, owner);
      } else {
        await clearBackgroundDelivery();
        await setupBackgroundDeliveryForEnabledMetrics(generation, owner);
      }
    })
    .catch((error) => {
      if (generation === deliveryGeneration) retryRegistration = true;
      addLog(
        `[BackgroundDelivery] Could not refresh delivery: ${getErrorMessage(error)}`,
        'ERROR'
      );
    });
}

let activeScope: ObserverScope | undefined;
let stopWatching: (() => void) | undefined;
let deliveryUpdates = Promise.resolve();

function resetObservers(clearNative = true) {
  ++deliveryGeneration;
  retryRegistration = false;
  ++rebuildGeneration;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = null;
  cleanupAllSubscriptions();
  if (!clearNative) return;
  // Finish any old enable call before disabling it, and finish disabling
  // before enabling delivery for the next profile.
  deliveryUpdates = deliveryUpdates.then(clearBackgroundDelivery);
}

export function startObservers(
  onDataAvailable: () => void,
  verified?: WritebackAccount
): void {
  if (stopWatching) stopObservers('unmount');
  storedCallback = onDataAvailable;
  const register = (owner: ObserverScope) => {
    if (
      !owner.current() ||
      (!retryRegistration &&
        !retryNativeCleanup &&
        activeScope?.current() &&
        owner.importKey('') === activeScope.importKey(''))
    )
      return;
    if (activeScope) resetObservers();
    activeScope = owner;
    const generation = deliveryGeneration;
    rebuildSubscriptions(owner);
    deliveryUpdates = deliveryUpdates
      .then(() => setupBackgroundDeliveryForEnabledMetrics(generation, owner))
      .catch((error) => {
        if (generation === deliveryGeneration) retryRegistration = true;
        addLog(
          `[BackgroundDelivery] Failed to setup background delivery: ${getErrorMessage(error)}`,
          'ERROR'
        );
      });
  };
  const onVerified = (owner: WritebackAccount) => {
    if (!owner.current()) return;
    if (
      !activeScope?.current() ||
      activeScope.importKey('') !== owner.importKey('')
    ) {
      void rememberObserverScope(owner);
    }
    register(owner);
  };
  const unsubscribe = subscribeAccountChanged(() => {
    activeScope = undefined;
    resetObservers();
    void forgetObserverScope();
    void writebackAccount();
  });
  const stopVerified = subscribeHealthAccountVerified(onVerified);
  stopWatching = () => {
    unsubscribe();
    stopVerified();
  };
  if (verified?.current()) {
    onVerified(verified);
    return;
  }

  // Restore the local notification subscription before waiting on a server
  // that may be offline. A newer verification, switch or stop takes priority.
  const generation = deliveryGeneration;
  void loadObserverScope().then((cached) => {
    if (generation !== deliveryGeneration || activeScope) return;
    if (cached === 'changed') {
      resetObservers();
      void forgetObserverScope();
    } else if (cached?.current()) {
      register(cached);
    }
    void writebackAccount();
  });
}

export function stopObservers(
  reason: 'disabled' | 'unmount' = 'disabled'
): void {
  stopWatching?.();
  stopWatching = undefined;
  activeScope = undefined;
  storedCallback = null;
  // Unmounting the JS tree does not turn off the user's background sync.
  resetObservers(reason === 'disabled');
  if (reason === 'disabled') void forgetObserverScope();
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
