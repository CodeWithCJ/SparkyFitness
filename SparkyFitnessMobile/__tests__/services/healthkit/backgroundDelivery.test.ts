import AsyncStorage from '@react-native-async-storage/async-storage';
import { notifyAccountChanged } from '../../../src/offline/events';
import { writebackAccount } from '../../../src/services/shared/writebackAccount';
import { apiFetch } from '../../../src/services/api/apiClient';
let mockGeneration = 0;
let mockCredential = 'test';
let mockUrl = 'https://unit.test';
jest.mock('../../../src/services/api/apiClient', () => ({
  apiFetch: jest.fn(),
  normalizeUrl: (url: string) => url,
}));
jest.mock('../../../src/services/storage', () => ({
  getActiveServerConfig: async () => ({
    id: 'config',
    url: mockUrl,
    apiKey: mockCredential,
  }),
  serverConfigGeneration: () => mockGeneration,
  hasActiveServerConfigTransition: () => false,
}));
import {
  enableBackgroundDelivery as hkEnableBackgroundDelivery,
  disableBackgroundDelivery as hkDisableBackgroundDelivery,
  disableAllBackgroundDelivery,
  subscribeToChanges as hkSubscribeToChanges,
  UpdateFrequency,
} from '@kingstinct/react-native-healthkit';

import {
  enableBackgroundDeliveryForMetric,
  disableBackgroundDeliveryForMetric,
  setupBackgroundDeliveryForEnabledMetrics,
  subscribeToEnabledMetricChanges,
  cleanupAllSubscriptions,
  refreshSubscriptions,
  startObservers,
  stopObservers,
} from '../../../src/services/healthkit/backgroundDelivery';

jest.mock('../../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

const mockLoadHealthPreference = jest.fn();
jest.mock('../../../src/services/healthkit/preferences', () => ({
  loadHealthPreference: (...args: unknown[]) =>
    mockLoadHealthPreference(...args),
}));

const mockEnableBgDelivery = hkEnableBackgroundDelivery as jest.Mock;
const mockDisableBgDelivery = hkDisableBackgroundDelivery as jest.Mock;
const mockSubscribeToChanges = hkSubscribeToChanges as jest.Mock;

beforeEach(async () => {
  mockCredential = 'test';
  mockUrl = 'https://unit.test';
  await AsyncStorage.clear();
  jest.clearAllMocks();
  cleanupAllSubscriptions();
});

describe('enableBackgroundDeliveryForMetric', () => {
  it('uses UpdateFrequency.hourly for hourly-tier metrics (Steps)', async () => {
    await enableBackgroundDeliveryForMetric('Steps');

    expect(mockEnableBgDelivery).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierStepCount',
      UpdateFrequency.hourly
    );
  });

  it('uses UpdateFrequency.daily for daily-tier metrics (Weight)', async () => {
    await enableBackgroundDeliveryForMetric('Weight');

    expect(mockEnableBgDelivery).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierBodyMass',
      UpdateFrequency.daily
    );
  });

  it('skips background delivery entirely for none-tier metrics (WalkingSpeed)', async () => {
    await enableBackgroundDeliveryForMetric('WalkingSpeed');

    expect(mockEnableBgDelivery).not.toHaveBeenCalled();
  });

  it('defaults to daily for metrics without an explicit tier', async () => {
    // BloodGlucose has no explicit backgroundDeliveryFrequency, should default to daily
    await enableBackgroundDeliveryForMetric('BloodGlucose');

    expect(mockEnableBgDelivery).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierBloodGlucose',
      UpdateFrequency.daily
    );
  });

  it('preserves the most aggressive frequency for shared identifiers', async () => {
    mockLoadHealthPreference.mockImplementation((key: string) => {
      if (key === 'syncTotalCaloriesEnabled') return Promise.resolve(true);
      return Promise.resolve(false);
    });

    await enableBackgroundDeliveryForMetric('BasalMetabolicRate');

    expect(mockEnableBgDelivery).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierBasalEnergyBurned',
      UpdateFrequency.hourly
    );
  });
});

describe('setupBackgroundDeliveryForEnabledMetrics', () => {
  it('registers hourly metrics with hourly and daily metrics with daily', async () => {
    // Enable Steps (hourly) and Weight (daily)
    mockLoadHealthPreference.mockImplementation((key: string) => {
      if (key === 'syncStepsEnabled') return Promise.resolve(true);
      if (key === 'syncWeightEnabled') return Promise.resolve(true);
      return Promise.resolve(false);
    });

    await setupBackgroundDeliveryForEnabledMetrics();

    expect(mockEnableBgDelivery).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierStepCount',
      UpdateFrequency.hourly
    );
    expect(mockEnableBgDelivery).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierBodyMass',
      UpdateFrequency.daily
    );
  });

  it('skips none-tier metrics entirely', async () => {
    // Enable only WalkingSpeed (none tier)
    mockLoadHealthPreference.mockImplementation((key: string) => {
      if (key === 'syncWalkingSpeedEnabled') return Promise.resolve(true);
      return Promise.resolve(false);
    });

    await setupBackgroundDeliveryForEnabledMetrics();

    expect(mockEnableBgDelivery).not.toHaveBeenCalled();
  });

  it('uses the most aggressive frequency when metrics share an HK identifier', async () => {
    // TotalCaloriesBurned (hourly) and BasalMetabolicRate (none) both map to
    // HKQuantityTypeIdentifierBasalEnergyBurned. Hourly from TotalCalories should win.
    mockLoadHealthPreference.mockImplementation((key: string) => {
      if (key === 'syncTotalCaloriesEnabled') return Promise.resolve(true);
      if (key === 'syncBasalMetabolicRateEnabled') return Promise.resolve(true);
      return Promise.resolve(false);
    });

    await setupBackgroundDeliveryForEnabledMetrics();

    expect(mockEnableBgDelivery).toHaveBeenCalledTimes(1);
    expect(mockEnableBgDelivery).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierBasalEnergyBurned',
      UpdateFrequency.hourly
    );
  });

  it('does not register anything when no metrics are enabled', async () => {
    mockLoadHealthPreference.mockResolvedValue(false);

    await setupBackgroundDeliveryForEnabledMetrics();

    expect(mockEnableBgDelivery).not.toHaveBeenCalled();
  });
});

describe('disableBackgroundDeliveryForMetric', () => {
  it('disables delivery when no other enabled metric needs the identifier', async () => {
    // All metrics disabled
    mockLoadHealthPreference.mockResolvedValue(false);

    await disableBackgroundDeliveryForMetric('Steps');

    expect(mockDisableBgDelivery).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierStepCount'
    );
  });

  it('disables the identifier when the only remaining metric sharing it has none frequency', async () => {
    // BasalMetabolicRate (none) is still enabled after TotalCaloriesBurned is disabled.
    // Since none-tier metrics do not register delivery, the identifier has no remaining
    // active tier and should be fully disabled.
    mockLoadHealthPreference.mockImplementation((key: string) => {
      if (key === 'syncBasalMetabolicRateEnabled') return Promise.resolve(true);
      return Promise.resolve(false);
    });

    await disableBackgroundDeliveryForMetric('TotalCaloriesBurned');

    expect(mockDisableBgDelivery).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierBasalEnergyBurned'
    );
    expect(mockEnableBgDelivery).not.toHaveBeenCalled();
  });

  it('disables when the only remaining metric using the identifier has none frequency', async () => {
    // CyclingCadence is enabled but has 'none' frequency — should not keep the identifier
    mockLoadHealthPreference.mockImplementation((key: string) => {
      if (key === 'syncCyclingCadenceEnabled') return Promise.resolve(true);
      return Promise.resolve(false);
    });

    // CyclingCadence maps to HKQuantityTypeIdentifierCyclingCadence
    // If we disable another metric that mapped to the same identifier,
    // the none-tier metric should not prevent disabling.
    // But CyclingCadence has a unique identifier, so let's just verify
    // that a none-tier metric doesn't block disabling of its own identifier.
    await disableBackgroundDeliveryForMetric('CyclingCadence');

    // CyclingCadence has 'none' frequency, so even though it's "enabled",
    // it shouldn't be in stillNeeded. The identifier should be disabled.
    expect(mockDisableBgDelivery).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierCyclingCadence'
    );
  });
});

describe('rebuildSubscriptions race condition', () => {
  it('discards a stale rebuild when a newer one is triggered', async () => {
    // First rebuild: slow — preferences resolve after a delay
    let resolveFirst!: () => void;
    const firstPromise = new Promise<void>((r) => {
      resolveFirst = r;
    });

    mockLoadHealthPreference.mockImplementation((key: string) => {
      if (key === 'syncStepsEnabled') {
        return firstPromise.then(() => true);
      }
      return firstPromise.then(() => false);
    });

    const callback = jest.fn();
    const mockRemove = jest.fn();
    mockSubscribeToChanges.mockReturnValue({ remove: mockRemove });

    // Start first rebuild (subscriptions are created async)
    subscribeToEnabledMetricChanges(callback);

    // Before the first rebuild finishes, trigger a second rebuild
    // with preferences that resolve immediately
    mockLoadHealthPreference.mockResolvedValue(false);
    subscribeToEnabledMetricChanges(callback);

    // Let the second rebuild complete
    await Promise.resolve();

    // Now resolve the first (stale) rebuild
    resolveFirst();
    await Promise.resolve();
    // Flush microtask queue
    await new Promise((r) => setTimeout(r, 0));

    // The first rebuild should have been discarded — subscribeToChanges
    // should NOT have been called for the stale rebuild's Steps identifier.
    // The second rebuild had no enabled metrics, so no subscriptions at all.
    expect(mockSubscribeToChanges).not.toHaveBeenCalled();
  });

  it('only the latest rebuild registers subscriptions', async () => {
    mockLoadHealthPreference.mockImplementation((key: string) => {
      if (key === 'syncHeartRateEnabled') return Promise.resolve(true);
      return Promise.resolve(false);
    });

    const callback = jest.fn();
    const mockRemove = jest.fn();
    mockSubscribeToChanges.mockReturnValue({ remove: mockRemove });

    subscribeToEnabledMetricChanges(callback);

    // Let the rebuild complete
    await new Promise((r) => setTimeout(r, 0));

    // Heart rate should be subscribed
    expect(mockSubscribeToChanges).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierHeartRate',
      expect.any(Function)
    );
  });
});

// HealthKit keeps these delivery types independently of the JS subscriptions.
function trackNativeDelivery() {
  const native = new Set<string>();
  mockEnableBgDelivery.mockImplementation(async (type: string) => {
    native.add(type);
    return true;
  });
  jest.mocked(disableAllBackgroundDelivery).mockImplementation(async () => {
    native.clear();
    return true;
  });
  return native;
}

describe('restoring HealthKit observers at startup', () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const profile = jest.mocked(apiFetch);
  const steps = 'HKQuantityTypeIdentifierStepCount';
  const weight = 'HKQuantityTypeIdentifierBodyMass';
  const enabled = new Set<string>();
  const verify = async (id: string) => {
    profile.mockResolvedValueOnce({ id });
    return (await writebackAccount())!;
  };

  beforeEach(async () => {
    enabled.clear();
    mockSubscribeToChanges.mockReturnValue({ remove: jest.fn() });
    mockLoadHealthPreference.mockImplementation(async (key: string) =>
      enabled.has(key)
    );
    const owner = await verify('A');
    enabled.add(owner.importKey('syncStepsEnabled'));
    startObservers(jest.fn(), owner);
    await flush();
    stopObservers('unmount');
    await flush();
    jest.clearAllMocks();
  });

  afterEach(async () => {
    stopObservers();
    await flush();
  });

  it('removes a restored observer after an offline opt-out without another profile lookup', async () => {
    const remove = jest.fn();
    mockSubscribeToChanges.mockReturnValue({ remove });
    profile.mockRejectedValueOnce(new Error('offline'));
    startObservers(jest.fn());
    await flush();
    expect(mockEnableBgDelivery).toHaveBeenCalledWith(
      steps,
      UpdateFrequency.hourly
    );
    jest.clearAllMocks();
    enabled.clear();
    refreshSubscriptions(null, { recordType: 'Steps', enabled: false });
    await flush();
    expect(remove).toHaveBeenCalled();
    expect(mockDisableBgDelivery).toHaveBeenCalledWith(steps);
    expect(mockSubscribeToChanges).not.toHaveBeenCalled();
    expect(profile).not.toHaveBeenCalled();
  });

  it('registers offline without clearing delivery and avoids duplicate subscriptions on reconnect', async () => {
    profile.mockRejectedValueOnce(new Error('offline'));
    startObservers(jest.fn());
    await flush();
    expect(mockSubscribeToChanges).toHaveBeenCalledWith(
      steps,
      expect.any(Function)
    );
    expect(mockEnableBgDelivery).toHaveBeenCalledWith(
      steps,
      UpdateFrequency.hourly
    );
    expect(disableAllBackgroundDelivery).not.toHaveBeenCalled();
    await verify('A');
    await flush();
    expect(mockSubscribeToChanges).toHaveBeenCalledTimes(1);
    expect(mockEnableBgDelivery).toHaveBeenCalledTimes(1);
    expect(disableAllBackgroundDelivery).not.toHaveBeenCalled();
  });

  it.each([
    ['bulk', 'before unmount'],
    ['bulk', 'after unmount'],
    ['single', 'after unmount'],
  ] as const)(
    'retries %s cleanup after remount when HealthKit reports failure %s',
    async (kind, when) => {
      const owner = await verify('A');
      const clear = jest.mocked(disableAllBackgroundDelivery);
      const native = trackNativeDelivery();
      let finish!: (success: boolean) => void;
      const pending = new Promise<boolean>((resolve) => {
        finish = resolve;
      });
      if (kind === 'bulk') clear.mockReturnValueOnce(pending);
      else mockDisableBgDelivery.mockReturnValueOnce(pending);
      try {
        startObservers(jest.fn(), owner);
        await flush();
        expect([...native]).toEqual([steps]);
        enabled.clear();
        enabled.add(owner.importKey('syncWeightEnabled'));
        refreshSubscriptions(
          owner,
          kind === 'single'
            ? { recordType: 'Steps', enabled: false }
            : undefined
        );
        await flush();

        // HealthKit can finish removing the old types on either side of
        // React teardown. Neither timing should lose the failed cleanup.
        if (when === 'after unmount') stopObservers('unmount');
        finish(false);
        await flush();
        if (when === 'before unmount') stopObservers('unmount');

        profile.mockRejectedValueOnce(new Error('offline'));
        startObservers(jest.fn());
        await flush();
        const clearsBeforeRetry = kind === 'bulk' ? 1 : 0;
        expect(clear).toHaveBeenCalledTimes(clearsBeforeRetry);
        expect([...native]).toEqual([steps, weight]);

        await verify('A');
        await flush();
        expect([...native]).toEqual([weight]);
        await verify('A');
        await flush();
        expect(clear).toHaveBeenCalledTimes(clearsBeforeRetry + 1);
      } finally {
        clear.mockReset().mockResolvedValue(true);
        mockEnableBgDelivery.mockReset().mockResolvedValue(true);
      }
    }
  );

  it('replaces cached observers when live verification identifies another profile', async () => {
    const other = await verify('B');
    enabled.add(other.importKey('syncWeightEnabled'));
    let finish!: () => void;
    profile.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ id: 'B' });
      })
    );
    startObservers(jest.fn());
    await flush();
    expect(mockSubscribeToChanges).toHaveBeenCalledWith(
      steps,
      expect.any(Function)
    );
    finish();
    await flush();
    expect(disableAllBackgroundDelivery).toHaveBeenCalledTimes(1);
    expect(mockSubscribeToChanges).toHaveBeenLastCalledWith(
      weight,
      expect.any(Function)
    );
  });

  it.each(['credential', 'address'] as const)(
    'does not reuse the same saved connection after a change of %s',
    async (change) => {
      if (change === 'credential') mockCredential = 'replacement';
      else mockUrl = 'https://other.test';
      profile.mockRejectedValueOnce(new Error('offline'));
      startObservers(jest.fn());
      await flush();
      expect(mockSubscribeToChanges).not.toHaveBeenCalled();
      expect(mockEnableBgDelivery).not.toHaveBeenCalled();
      expect(disableAllBackgroundDelivery).toHaveBeenCalledTimes(1);
    }
  );

  it('does not repopulate the cache after background sync is disabled mid-save', async () => {
    const owner = await verify('A');
    startObservers(jest.fn(), owner);
    stopObservers();
    await flush();
    jest.clearAllMocks();
    profile.mockRejectedValueOnce(new Error('offline'));
    startObservers(jest.fn());
    await flush();
    expect(mockSubscribeToChanges).not.toHaveBeenCalled();
    expect(mockEnableBgDelivery).not.toHaveBeenCalled();
  });

  it('discards a pending restore if background sync is disabled', async () => {
    startObservers(jest.fn());
    stopObservers();
    await flush();
    expect(mockSubscribeToChanges).not.toHaveBeenCalled();
    expect(mockEnableBgDelivery).not.toHaveBeenCalled();
    expect(disableAllBackgroundDelivery).toHaveBeenCalledTimes(1);
    profile.mockRejectedValueOnce(new Error('offline'));
    startObservers(jest.fn());
    await flush();
    expect(mockSubscribeToChanges).not.toHaveBeenCalled();
  });
});

it('recovers from offline startup and replaces both observers and delivery after profile changes', async () => {
  const profile = apiFetch as jest.Mock;
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const remove = jest.fn();
  mockSubscribeToChanges.mockReturnValue({ remove });
  const enabled = new Set<string>();
  mockLoadHealthPreference.mockImplementation(async (key: string) =>
    enabled.has(key)
  );
  const steps = 'HKQuantityTypeIdentifierStepCount';
  const weight = 'HKQuantityTypeIdentifierBodyMass';
  try {
    for (const [id, key] of [
      ['A', 'syncStepsEnabled'],
      ['B', 'syncWeightEnabled'],
    ]) {
      profile.mockResolvedValueOnce({ id });
      const owner = await writebackAccount();
      enabled.add(owner!.importKey(key));
    }
    profile.mockClear().mockRejectedValueOnce(new Error('offline'));
    startObservers(jest.fn());
    await flush();
    expect(profile).toHaveBeenCalledTimes(1);
    expect(mockSubscribeToChanges).not.toHaveBeenCalled();
    profile.mockResolvedValueOnce({ id: 'A' });
    await writebackAccount();
    await flush();
    expect(mockSubscribeToChanges).toHaveBeenCalledWith(
      steps,
      expect.any(Function)
    );
    expect(mockEnableBgDelivery).toHaveBeenCalledWith(
      steps,
      UpdateFrequency.hourly
    );
    for (const [id, identifier] of [
      ['B', weight],
      ['A', steps],
    ]) {
      jest.clearAllMocks();
      profile.mockResolvedValueOnce({ id });
      mockGeneration++;
      notifyAccountChanged();
      await flush();
      expect(profile).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalledTimes(1);
      expect(mockSubscribeToChanges).toHaveBeenCalledTimes(1);
      expect(mockSubscribeToChanges).toHaveBeenCalledWith(
        identifier,
        expect.any(Function)
      );
      expect(mockEnableBgDelivery).toHaveBeenCalledTimes(1);
      expect(mockEnableBgDelivery).toHaveBeenCalledWith(
        identifier,
        expect.anything()
      );
    }
  } finally {
    stopObservers();
  }
});

it('retries incomplete setup when the same profile is verified again', async () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const profile = jest.mocked(apiFetch);
  profile.mockResolvedValueOnce({ id: 'A' });
  const owner = await writebackAccount();
  const key = owner!.importKey('syncStepsEnabled');
  jest.clearAllMocks();
  mockSubscribeToChanges.mockReturnValue({ remove: jest.fn() });
  mockLoadHealthPreference.mockRejectedValue(new Error('storage unavailable'));
  try {
    startObservers(jest.fn(), owner!);
    await flush();
    expect(mockSubscribeToChanges).not.toHaveBeenCalled();
    expect(mockEnableBgDelivery).not.toHaveBeenCalled();
    expect(mockLoadHealthPreference).toHaveBeenCalledWith(key, 'permission');
    mockLoadHealthPreference.mockImplementation(
      async (name: string) => name === key
    );
    profile.mockResolvedValueOnce({ id: 'A' });
    await writebackAccount();
    await flush();
    expect(mockSubscribeToChanges).toHaveBeenCalledTimes(1);
    expect(mockEnableBgDelivery).toHaveBeenCalledTimes(1);
  } finally {
    stopObservers();
    await flush();
  }
});

it.each(['observer', 'rejected delivery', 'false delivery', 'toggle'] as const)(
  'retries failed native setup on the next verification and stops retrying after success (%s)',
  async (failure) => {
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    const verify = async () => {
      jest.mocked(apiFetch).mockResolvedValueOnce({ id: 'A' });
      return writebackAccount();
    };
    const owner = (await verify())!;
    const key = owner.importKey('syncStepsEnabled');
    let enabled = failure !== 'toggle';
    mockLoadHealthPreference.mockImplementation(
      async (name: string) => enabled && name === key
    );
    mockSubscribeToChanges.mockReturnValue({ remove: jest.fn() });
    mockEnableBgDelivery.mockResolvedValue(true);
    if (failure === 'observer') {
      mockSubscribeToChanges.mockImplementationOnce(() => {
        throw new Error('observer failed');
      });
    } else if (failure === 'false delivery') {
      mockEnableBgDelivery.mockResolvedValueOnce(false);
    } else {
      mockEnableBgDelivery.mockRejectedValueOnce(new Error('delivery failed'));
    }
    try {
      startObservers(jest.fn(), owner);
      await flush();
      if (!enabled) {
        enabled = true;
        refreshSubscriptions(owner, { recordType: 'Steps', enabled: true });
        await flush();
      }
      expect(mockSubscribeToChanges).toHaveBeenCalledTimes(1);
      expect(mockEnableBgDelivery).toHaveBeenCalledTimes(1);
      await verify();
      await flush();
      expect(mockSubscribeToChanges).toHaveBeenCalledTimes(2);
      expect(mockEnableBgDelivery).toHaveBeenCalledTimes(2);
      await verify();
      await flush();
      expect(mockSubscribeToChanges).toHaveBeenCalledTimes(2);
      expect(mockEnableBgDelivery).toHaveBeenCalledTimes(2);
    } finally {
      stopObservers();
      await flush();
    }
  }
);

it.each(['switch', 'bulk'] as const)(
  'retries failed native cleanup after %s until only the current selections remain',
  async (reason) => {
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    const profile = jest.mocked(apiFetch);
    const clear = jest.mocked(disableAllBackgroundDelivery);
    const native = trackNativeDelivery();
    const steps = 'HKQuantityTypeIdentifierStepCount';
    const weight = 'HKQuantityTypeIdentifierBodyMass';
    const verify = async (id: string) => {
      profile.mockResolvedValueOnce({ id });
      return (await writebackAccount())!;
    };
    const first = await verify('A');
    const id = reason === 'switch' ? 'B' : 'A';
    const next = await verify(id);
    const enabled = new Set([first.importKey('syncStepsEnabled')]);
    mockLoadHealthPreference.mockImplementation(async (key: string) =>
      enabled.has(key)
    );
    mockSubscribeToChanges.mockReturnValue({ remove: jest.fn() });
    try {
      startObservers(jest.fn(), first);
      await flush();
      expect([...native]).toEqual([steps]);
      enabled.clear();
      enabled.add(next.importKey('syncWeightEnabled'));
      // A native failure can leave the previous types enabled even though
      // their JS observers are gone. A successful enable must not hide it.
      clear
        .mockClear()
        .mockResolvedValueOnce(false)
        .mockRejectedValueOnce(new Error('busy'));
      if (reason === 'switch') {
        profile.mockResolvedValueOnce({ id });
        mockGeneration++;
        notifyAccountChanged();
      } else {
        refreshSubscriptions(first);
      }
      await flush();
      expect(clear).toHaveBeenCalledTimes(1);
      expect([...native]).toEqual([steps, weight]);
      await verify(id);
      await flush();
      expect(clear).toHaveBeenCalledTimes(2);
      expect([...native]).toEqual([steps, weight]);
      await verify(id);
      await flush();
      expect(clear).toHaveBeenCalledTimes(3);
      expect([...native]).toEqual([weight]);
      await verify(id);
      await flush();
      expect(clear).toHaveBeenCalledTimes(3);
    } finally {
      stopObservers();
      await flush();
      clear.mockReset().mockResolvedValue(true);
      mockEnableBgDelivery.mockReset().mockResolvedValue(true);
    }
  }
);

it('uses the verified profile for offline toggles, shared identifiers and bulk reconciliation', async () => {
  const profile = jest.mocked(apiFetch);
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const owner = {
    current: () => true,
    check: () => {},
    key: (k: string) => k,
    importKey: (k: string) => 'wb:verified:' + k,
  };
  const shared = 'HKQuantityTypeIdentifierBasalEnergyBurned';
  const enabled = new Set([
    'wb:verified:syncTotalCaloriesEnabled',
    'wb:verified:syncStepsEnabled',
  ]);
  mockSubscribeToChanges.mockReturnValue({ remove: jest.fn() });
  mockLoadHealthPreference.mockImplementation(async (key: string) =>
    enabled.has(key)
  );
  jest.clearAllMocks();
  try {
    startObservers(jest.fn(), owner);
    await flush();
    expect(profile).not.toHaveBeenCalled();
    expect(mockEnableBgDelivery).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierStepCount',
      expect.anything()
    );
    jest.clearAllMocks();
    refreshSubscriptions(owner, {
      recordType: 'BasalMetabolicRate',
      enabled: false,
    });
    await flush();
    expect(mockEnableBgDelivery).toHaveBeenCalledWith(
      shared,
      expect.anything()
    );
    expect(mockDisableBgDelivery).not.toHaveBeenCalledWith(shared);
    expect(mockSubscribeToChanges).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierStepCount',
      expect.any(Function)
    );
    jest.clearAllMocks();
    enabled.delete('wb:verified:syncTotalCaloriesEnabled');
    refreshSubscriptions(owner);
    await flush();
    expect(mockEnableBgDelivery).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierStepCount',
      expect.anything()
    );
    expect(mockEnableBgDelivery).not.toHaveBeenCalledWith(
      shared,
      expect.anything()
    );
    expect(profile).not.toHaveBeenCalled();
  } finally {
    stopObservers();
    await flush();
  }
  jest.clearAllMocks();
  refreshSubscriptions(owner, { recordType: 'Steps', enabled: true });
  refreshSubscriptions(owner);
  await flush();
  expect(mockEnableBgDelivery).not.toHaveBeenCalled();
  expect(mockSubscribeToChanges).not.toHaveBeenCalled();
});
