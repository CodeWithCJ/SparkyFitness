import {
  getGrantedPermissions,
  readRecords,
} from 'react-native-health-connect';
import { loadHealthPreference } from '../../../src/services/healthconnect/preferences';
import {
  clipSkinTemperatureToSleep,
  enrichSleepSessions,
} from '../../../src/services/healthconnect';
import { transformHealthRecords } from '../../../src/services/healthconnect/dataTransformation';
import { postProcessRaw } from '../../../src/services/healthconnect/provider';
import { createTelemetryRunContext } from '../../../src/services/shared/telemetryBudget';
import { atLocalTime } from '../../helpers/localTime';

jest.mock('../../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

jest.mock('../../../src/services/healthconnect/preferences', () => ({
  loadHealthPreference: jest.fn(),
}));

const mockLoadPreference = loadHealthPreference as jest.Mock;
const setPreferences = (prefs: Record<string, boolean | null>) =>
  mockLoadPreference.mockImplementation(
    async (key: string) => prefs[key] ?? null
  );
const HRV_KEY = 'syncHeartRateVariabilityEnabled';
const RHR_KEY = 'syncRestingHeartRateEnabled';
const RESP_KEY = 'syncRespiratoryRateEnabled';
const SPO2_KEY = 'syncBloodOxygenSaturationEnabled';

const mockReadRecords = readRecords as jest.Mock;
const mockGetGrantedPermissions = getGrantedPermissions as jest.Mock;

const grant = (...recordTypes: string[]) =>
  mockGetGrantedPermissions.mockResolvedValue(
    recordTypes.map((recordType) => ({ accessType: 'read', recordType }))
  );
const readsOf = (recordType: string) =>
  mockReadRecords.mock.calls.filter(([type]) => type === recordType);

type ReadOutcome = { records: unknown[] } | Error;

const setReads = (outcomes: {
  HeartRateVariabilityRmssd?: ReadOutcome;
  RestingHeartRate?: ReadOutcome;
  RespiratoryRate?: ReadOutcome;
  OxygenSaturation?: ReadOutcome;
  SleepSession?: ReadOutcome;
}) => {
  mockReadRecords.mockImplementation(async (recordType: string) => {
    const outcome = outcomes[recordType as keyof typeof outcomes];
    if (outcome instanceof Error) throw outcome;
    return outcome ?? { records: [] };
  });
};

const hrv = (day: string, time: string, value: number) => ({
  time: atLocalTime(day, time),
  heartRateVariabilityMillis: value,
});
const rhr = (day: string, time: string, value: number) => ({
  time: atLocalTime(day, time),
  beatsPerMinute: value,
});

const mainSleep = () => ({
  startTime: atLocalTime('2026-10-14', '23:00'),
  endTime: atLocalTime('2026-10-15', '07:00'),
});
const nap = () => ({
  startTime: atLocalTime('2026-10-15', '13:00'),
  endTime: atLocalTime('2026-10-15', '13:20'),
});

const enrich = (records: unknown[]) =>
  enrichSleepSessions(records, createTelemetryRunContext()) as Promise<
    Record<string, unknown>[]
  >;

describe('enrichSleepSessions', () => {
  beforeEach(() => {
    mockReadRecords.mockReset();
    setPreferences({ [HRV_KEY]: true, [RHR_KEY]: true });
    grant('HeartRateVariabilityRmssd', 'RestingHeartRate');
  });

  test('uses the verified import scope for all sleep switches, without a second account lookup', async () => {
    const scope = 'wb:profile:';
    grant(
      'HeartRateVariabilityRmssd',
      'RestingHeartRate',
      'RespiratoryRate',
      'OxygenSaturation'
    );
    setPreferences({
      [scope + HRV_KEY]: true,
      [scope + RHR_KEY]: false,
      [scope + RESP_KEY]: true,
      [scope + SPO2_KEY]: false,
    });
    setReads({
      HeartRateVariabilityRmssd: { records: [hrv('2026-10-15', '02:00', 50)] },
      RespiratoryRate: {
        records: [{ time: atLocalTime('2026-10-15', '01:00'), rate: 14.5 }],
      },
    });
    mockLoadPreference.mockClear();
    const [night] = await postProcessRaw(
      { recordType: 'SleepSession' },
      [mainSleep()],
      createTelemetryRunContext(),
      scope
    );
    expect(mockLoadPreference.mock.calls.map(([key]) => key)).toEqual([
      scope + HRV_KEY,
      scope + RHR_KEY,
      scope + RESP_KEY,
      scope + SPO2_KEY,
    ]);
    expect(night).toHaveProperty('avg_overnight_hrv', 50);
    expect(night).toHaveProperty('average_respiration_value', 14.5);
    expect(readsOf('RestingHeartRate')).toHaveLength(0);
    expect(readsOf('OxygenSaturation')).toHaveLength(0);
  });

  test('averages only HRV readings inside the session window', async () => {
    setReads({
      HeartRateVariabilityRmssd: {
        records: [
          hrv('2026-10-15', '01:00', 40),
          hrv('2026-10-15', '03:00', 44),
          hrv('2026-10-15', '14:00', 90),
        ],
      },
    });
    const [session] = await enrich([mainSleep()]);
    expect(session.avg_overnight_hrv).toBe(42);
    expect(session.resting_heart_rate).toBeUndefined();
  });

  test('uses the latest resting heart rate on the wake day', async () => {
    setReads({
      RestingHeartRate: {
        records: [
          rhr('2026-10-15', '06:00', 60),
          rhr('2026-10-15', '09:00', 57),
        ],
      },
    });
    const [session] = await enrich([mainSleep()]);
    expect(session.resting_heart_rate).toBe(57);
  });

  test('puts the main sleep values on a nap from the same wake day', async () => {
    setReads({
      HeartRateVariabilityRmssd: {
        records: [
          hrv('2026-10-15', '01:00', 40),
          hrv('2026-10-15', '03:00', 44),
          hrv('2026-10-15', '13:10', 90),
        ],
      },
      RestingHeartRate: { records: [rhr('2026-10-15', '09:00', 57)] },
    });
    const result = await enrich([nap(), mainSleep()]);
    for (const session of result) {
      expect(session.avg_overnight_hrv).toBe(42);
      expect(session.resting_heart_rate).toBe(57);
    }
  });

  test('a failed HRV read leaves HRV unset but keeps resting heart rate', async () => {
    setReads({
      HeartRateVariabilityRmssd: new Error('permission denied'),
      RestingHeartRate: { records: [rhr('2026-10-15', '09:00', 57)] },
    });
    const [session] = await enrich([mainSleep()]);
    expect(session.avg_overnight_hrv).toBeUndefined();
    expect(session.resting_heart_rate).toBe(57);
    expect(readsOf('HeartRateVariabilityRmssd')).toHaveLength(1);
    expect(readsOf('RestingHeartRate')).toHaveLength(1);
  });

  test('returns records unchanged when both reads fail', async () => {
    setReads({
      HeartRateVariabilityRmssd: new Error('denied'),
      RestingHeartRate: new Error('denied'),
    });
    const input = [mainSleep()];
    const result = await enrich(input);
    expect(result).toEqual([mainSleep()]);
    expect(result[0]).not.toHaveProperty('avg_overnight_hrv');
    expect(result[0]).not.toHaveProperty('resting_heart_rate');
    expect(readsOf('HeartRateVariabilityRmssd')).toHaveLength(1);
    expect(readsOf('RestingHeartRate')).toHaveLength(1);
  });

  test('does not read a record type without a read grant', async () => {
    grant('SleepSession', 'RestingHeartRate');
    setReads({
      HeartRateVariabilityRmssd: { records: [hrv('2026-10-15', '02:00', 50)] },
      RestingHeartRate: { records: [rhr('2026-10-15', '09:00', 57)] },
    });
    const [session] = await enrich([mainSleep()]);
    expect(readsOf('HeartRateVariabilityRmssd')).toHaveLength(0);
    expect(session.avg_overnight_hrv).toBeUndefined();
    expect(session.resting_heart_rate).toBe(57);
  });

  test('skips both reads when permissions cannot be fetched', async () => {
    mockGetGrantedPermissions.mockRejectedValue(new Error('boom'));
    const [session] = await enrich([mainSleep()]);
    expect(mockReadRecords).not.toHaveBeenCalled();
    expect(session).not.toHaveProperty('avg_overnight_hrv');
  });

  test('does not read HRV when its sync toggle is off, but still attaches resting heart rate', async () => {
    setPreferences({ [HRV_KEY]: false, [RHR_KEY]: true });
    setReads({
      HeartRateVariabilityRmssd: { records: [hrv('2026-10-15', '02:00', 50)] },
      RestingHeartRate: { records: [rhr('2026-10-15', '09:00', 57)] },
    });
    const [session] = await enrich([mainSleep()]);
    expect(readsOf('HeartRateVariabilityRmssd')).toHaveLength(0);
    expect(session.avg_overnight_hrv).toBeUndefined();
    expect(session.resting_heart_rate).toBe(57);
  });

  test('does not read anything when both sync toggles are off or unset', async () => {
    setPreferences({ [HRV_KEY]: false });
    setReads({
      HeartRateVariabilityRmssd: { records: [hrv('2026-10-15', '02:00', 50)] },
      RestingHeartRate: { records: [rhr('2026-10-15', '09:00', 57)] },
    });
    const [session] = await enrich([mainSleep()]);
    expect(mockReadRecords).not.toHaveBeenCalled();
    expect(session).not.toHaveProperty('avg_overnight_hrv');
    expect(session).not.toHaveProperty('resting_heart_rate');
  });

  test('treats a failed preference read as off', async () => {
    mockLoadPreference.mockRejectedValue(new Error('storage down'));
    const [session] = await enrich([mainSleep()]);
    expect(mockReadRecords).not.toHaveBeenCalled();
    expect(session).not.toHaveProperty('avg_overnight_hrv');
  });

  describe('time limit', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('returns the records unchanged when the reads never resolve', async () => {
      mockReadRecords.mockImplementation(() => new Promise(() => {}));
      const pending = enrich([mainSleep()]);
      await jest.advanceTimersByTimeAsync(15_000);
      const result = await pending;
      expect(result).toEqual([mainSleep()]);
      expect(result[0]).not.toHaveProperty('avg_overnight_hrv');
    });

    test('keeps resting heart rate when only the HRV read hangs', async () => {
      grant('HeartRateVariabilityRmssd', 'RestingHeartRate');
      setPreferences({ [HRV_KEY]: true, [RHR_KEY]: true });
      mockReadRecords.mockImplementation((recordType: string) =>
        recordType === 'HeartRateVariabilityRmssd'
          ? new Promise(() => {})
          : Promise.resolve({ records: [rhr('2026-10-15', '06:30', 57)] })
      );
      const pending = enrich([mainSleep()]);
      await jest.advanceTimersByTimeAsync(15_000);
      const [session] = await pending;
      expect(session.resting_heart_rate).toBe(57);
      expect(session).not.toHaveProperty('avg_overnight_hrv');
    });
  });

  test('picks the session with the most asleep time as primary', async () => {
    const longMostlyAwake = {
      startTime: atLocalTime('2026-10-14', '22:00'),
      endTime: atLocalTime('2026-10-15', '06:00'),
      stages: [
        {
          startTime: atLocalTime('2026-10-14', '22:00'),
          endTime: atLocalTime('2026-10-15', '03:00'),
          stage: 1,
        },
        {
          startTime: atLocalTime('2026-10-15', '03:00'),
          endTime: atLocalTime('2026-10-15', '06:00'),
          stage: 4,
        },
      ],
    };
    const shorterMoreAsleep = {
      startTime: atLocalTime('2026-10-15', '06:30'),
      endTime: atLocalTime('2026-10-15', '11:30'),
      stages: [
        {
          startTime: atLocalTime('2026-10-15', '06:30'),
          endTime: atLocalTime('2026-10-15', '11:30'),
          stage: 5,
        },
      ],
    };
    setReads({
      HeartRateVariabilityRmssd: {
        records: [
          hrv('2026-10-15', '04:00', 30),
          hrv('2026-10-15', '08:00', 60),
        ],
      },
    });
    const result = await enrich([longMostlyAwake, shorterMoreAsleep]);
    expect(result[0].avg_overnight_hrv).toBe(60);
    expect(result[1].avg_overnight_hrv).toBe(60);
  });

  test('ignores a resting heart rate dated to the next local day', async () => {
    setReads({
      RestingHeartRate: {
        records: [
          rhr('2026-10-15', '09:00', 57),
          rhr('2026-10-16', '08:00', 50),
        ],
      },
    });
    const [session] = await enrich([mainSleep()]);
    expect(session.resting_heart_rate).toBe(57);
  });

  test('dates a sleep and its resting heart rate at the record offset, not the device zone', async () => {
    const plus9 = { totalSeconds: 32400 };
    setReads({
      RestingHeartRate: {
        records: [
          {
            time: '2026-10-15T01:00:00.000Z',
            zoneOffset: plus9,
            beatsPerMinute: 55,
          },
          {
            time: '2026-10-14T10:00:00.000Z',
            zoneOffset: plus9,
            beatsPerMinute: 61,
          },
        ],
      },
    });
    const [session] = await enrich([
      {
        startTime: '2026-10-14T13:00:00.000Z',
        endTime: '2026-10-14T22:00:00.000Z',
        endZoneOffset: plus9,
      },
    ]);
    expect(session.resting_heart_rate).toBe(55);
    // The mock ignores the range, so pin it: the read must reach a day past
    // each side of the wake day (the 15th) in device time, or a reading
    // dated at a distant offset is never fetched.
    const [, options] = readsOf('RestingHeartRate')[0] as [
      string,
      { timeRangeFilter: { startTime: string; endTime: string } },
    ];
    expect(options.timeRangeFilter.startTime).toBe(
      new Date(2026, 9, 14, 0, 0, 0, 0).toISOString()
    );
    expect(options.timeRangeFilter.endTime).toBe(
      new Date(2026, 9, 16, 23, 59, 59, 999).toISOString()
    );
  });

  test('falls back to the start offset, then the device day, when the end offset is missing', async () => {
    const plus9 = { totalSeconds: 32400 };
    setReads({
      RestingHeartRate: {
        records: [
          {
            time: '2026-10-15T01:00:00.000Z',
            zoneOffset: plus9,
            beatsPerMinute: 55,
          },
        ],
      },
    });
    const [session] = await enrich([
      {
        startTime: '2026-10-14T13:00:00.000Z',
        endTime: '2026-10-14T22:00:00.000Z',
        startZoneOffset: plus9,
      },
    ]);
    expect(session.resting_heart_rate).toBe(55);
  });

  test('a session without offsets still uses the device day', async () => {
    setReads({
      RestingHeartRate: {
        records: [
          rhr('2026-10-15', '09:00', 57),
          rhr('2026-10-14', '09:00', 99),
        ],
      },
    });
    const [session] = await enrich([mainSleep()]);
    expect(session.resting_heart_rate).toBe(57);
  });

  test('falls back to HRV within 3 hours of sleep when none falls strictly inside the window', async () => {
    const lateBed = {
      startTime: atLocalTime('2026-10-15', '00:56'),
      endTime: atLocalTime('2026-10-15', '08:44'),
    };
    setReads({
      HeartRateVariabilityRmssd: {
        records: [
          hrv('2026-10-15', '00:00', 10.7),
          hrv('2026-10-15', '14:00', 90),
        ],
      },
    });
    const [session] = await enrich([lateBed]);
    expect(session.avg_overnight_hrv).toBe(10.7);
  });

  test('attaches overnight respiratory rate and SpO2 when enabled and granted', async () => {
    setPreferences({
      [HRV_KEY]: true,
      [RHR_KEY]: true,
      [RESP_KEY]: true,
      [SPO2_KEY]: true,
    });
    grant(
      'HeartRateVariabilityRmssd',
      'RestingHeartRate',
      'RespiratoryRate',
      'OxygenSaturation'
    );
    setReads({
      RespiratoryRate: {
        records: [
          { time: atLocalTime('2026-10-15', '01:00'), rate: 14.5 },
          { time: atLocalTime('2026-10-15', '04:00'), rate: 15.9 },
          { time: atLocalTime('2026-10-15', '15:00'), rate: 22.0 },
        ],
      },
      OxygenSaturation: {
        records: [
          {
            time: atLocalTime('2026-10-15', '02:00'),
            percentage: { inPercent: 96.2 },
          },
          {
            time: atLocalTime('2026-10-15', '05:00'),
            percentage: 0.986,
          },
        ],
      },
    });
    const [session] = await enrich([mainSleep()]);
    expect(session.average_respiration_value).toBe(15.2);
    expect(session.lowest_respiration_value).toBe(14.5);
    expect(session.highest_respiration_value).toBe(15.9);
    expect(session.average_spo2_value).toBe(97.4);
    expect(session.lowest_spo2_value).toBe(96.2);
    expect(session.highest_spo2_value).toBe(98.6);
  });

  test('postProcessRaw enriches SleepSession records', async () => {
    setReads({
      HeartRateVariabilityRmssd: { records: [hrv('2026-10-15', '02:00', 50)] },
    });
    const result = (await postProcessRaw(
      { recordType: 'SleepSession' },
      [mainSleep()],
      createTelemetryRunContext()
    )) as Record<string, unknown>[];
    expect(result[0].avg_overnight_hrv).toBe(50);
  });

  test('clipSkinTemperatureToSleep filters out daytime deltas from wide-interval records', async () => {
    grant('SleepSession');
    setReads({
      SleepSession: {
        records: [
          {
            startTime: '2026-12-28T23:00:00Z',
            endTime: '2026-12-29T06:00:00Z',
          },
        ],
      },
    });
    const wideRecord = {
      startTime: '2026-12-28T06:00:00Z',
      endTime: '2026-12-29T06:00:00Z',
      baseline: { inCelsius: 34.0 },
      measurementLocation: 3,
      deltas: [
        { time: '2026-12-28T12:00:00Z', delta: { inCelsius: 2.0 } },
        { time: '2026-12-29T02:00:00Z', delta: { inCelsius: 0.0 } },
      ],
    };
    const [clipped] = (await postProcessRaw(
      { recordType: 'SkinTemperature' },
      [wideRecord],
      createTelemetryRunContext()
    )) as {
      deltas: { time: string; delta: { inCelsius: number } }[];
    }[];
    expect(clipped.deltas).toEqual([
      { time: '2026-12-29T02:00:00Z', delta: { inCelsius: 0.0 } },
    ]);

    // Without SleepSession permission, delta-bearing records are skipped so
    // daytime deltas cannot contaminate overnight recovery, while baseline-only
    // records without deltas pass through.
    const baselineOnly = {
      startTime: '2026-12-28T23:00:00Z',
      endTime: '2026-12-29T06:00:00Z',
      baseline: { inCelsius: 34.0 },
      measurementLocation: 3,
      deltas: [],
    };
    grant('SkinTemperature');
    const withoutSleepPerm = await clipSkinTemperatureToSleep(
      [wideRecord, baselineOnly],
      createTelemetryRunContext()
    );
    expect(withoutSleepPerm).toEqual([baselineOnly]);

    // When SleepSession is granted but the read fails, propagate the failure so
    // the sync engine holds its checkpoint instead of silently dropping records.
    grant('SkinTemperature', 'SleepSession');
    setReads({
      SleepSession: new Error('sleep read failed'),
    });
    await expect(
      clipSkinTemperatureToSleep(
        [wideRecord, baselineOnly],
        createTelemetryRunContext()
      )
    ).rejects.toThrow('sleep read failed');
  });

  test('clipSkinTemperatureToSleep selects an overlapping session with deltas and clears stale endZoneOffset', async () => {
    grant('SleepSession');
    setReads({
      SleepSession: {
        records: [
          {
            startTime: '2026-12-28T23:00:00Z',
            endTime: '2026-12-29T07:00:00Z',
          },
          {
            startTime: '2026-12-29T23:00:00Z',
            endTime: '2026-12-30T07:00:00Z',
          },
        ],
      },
    });
    const wideRecord = {
      startTime: '2026-12-29T00:00:00Z',
      endTime: '2026-12-30T00:00:00Z',
      endZoneOffset: { totalSeconds: -18000 },
      baseline: { inCelsius: 34.0 },
      measurementLocation: 3,
      deltas: [{ time: '2026-12-29T23:30:00Z', delta: { inCelsius: -0.2 } }],
    };
    const [clipped] = (await clipSkinTemperatureToSleep(
      [wideRecord],
      createTelemetryRunContext()
    )) as {
      endTime: string;
      endZoneOffset?: unknown;
      deltas: { time: string; delta: { inCelsius: number } }[];
    }[];
    expect(clipped).toBeDefined();
    expect(clipped.endTime).toBe('2026-12-30T07:00:00Z');
    expect(clipped.endZoneOffset).toBeUndefined();
    expect(clipped.deltas).toEqual([
      { time: '2026-12-29T23:30:00Z', delta: { inCelsius: -0.2 } },
    ]);
  });

  test('clipSkinTemperatureToSleep keeps deltas across all sleep blocks of the same night', async () => {
    grant('SleepSession');
    setReads({
      SleepSession: {
        records: [
          {
            startTime: '2026-12-29T00:00:00Z',
            endTime: '2026-12-29T03:00:00Z',
            endZoneOffset: { totalSeconds: 0 },
          },
          {
            startTime: '2026-12-29T04:00:00Z',
            endTime: '2026-12-29T08:00:00Z',
            endZoneOffset: { totalSeconds: 0 },
          },
          // Separate next night must stay isolated
          {
            startTime: '2026-12-30T00:00:00Z',
            endTime: '2026-12-30T07:00:00Z',
            endZoneOffset: { totalSeconds: 0 },
          },
        ],
      },
    });
    const record = {
      startTime: '2026-12-29T00:00:00Z',
      endTime: '2026-12-29T08:00:00Z',
      endZoneOffset: { totalSeconds: 0 },
      baseline: { inCelsius: 34.0 },
      measurementLocation: 3,
      deltas: [
        { time: '2026-12-29T01:00:00Z', delta: { inCelsius: -1.0 } },
        { time: '2026-12-29T05:00:00Z', delta: { inCelsius: 1.0 } },
      ],
    };

    const clipped = await clipSkinTemperatureToSleep(
      [record],
      createTelemetryRunContext()
    );
    const transformed = transformHealthRecords(clipped, {
      recordType: 'SkinTemperature',
      unit: 'celsius',
      type: 'skin_temperature',
    });
    expect(transformed).toHaveLength(1);
    expect(transformed[0]).toMatchObject({
      value: 34,
      deviation: 0,
      date: '2026-12-29',
    });

    // A delta-bearing record whose only delta lies in the awake gap (03:30)
    // emits a deletion-only reconciliation record so any previously stored
    // sample for that record is removed cleanly.
    const awakeGapOnly = {
      metadata: { id: 'hc-gap-1' },
      startTime: '2026-12-29T00:00:00Z',
      endTime: '2026-12-29T08:00:00Z',
      endZoneOffset: { totalSeconds: 0 },
      baseline: { inCelsius: 34.0 },
      measurementLocation: 3,
      deltas: [{ time: '2026-12-29T03:30:00Z', delta: { inCelsius: 1.5 } }],
    };
    const gapClipped = await clipSkinTemperatureToSleep(
      [awakeGapOnly],
      createTelemetryRunContext()
    );
    const gapTransformed = transformHealthRecords(gapClipped, {
      recordType: 'SkinTemperature',
      unit: 'celsius',
      type: 'skin_temperature',
    });
    expect(gapTransformed).toEqual([
      expect.objectContaining({
        type: 'skin_temperature',
        date: '2026-12-29',
        timestamp: '2026-12-29T08:00:00.000Z',
        site: 'wrist',
        source_id: 'hc-gap-1',
        remove: true,
      }),
    ]);

    // A non-overlapping awake-gap record (03:15-03:45) also emits a deletion-only
    // reconciliation record after a successful sleep read.
    const nonOverlappingGap = {
      metadata: { id: 'hc-gap-2' },
      startTime: '2026-12-29T03:15:00Z',
      endTime: '2026-12-29T03:45:00Z',
      endZoneOffset: { totalSeconds: 0 },
      baseline: { inCelsius: 34.0 },
      measurementLocation: 3,
      deltas: [{ time: '2026-12-29T03:30:00Z', delta: { inCelsius: 1.2 } }],
    };
    const nonOverlapClipped = await clipSkinTemperatureToSleep(
      [nonOverlappingGap],
      createTelemetryRunContext()
    );
    const nonOverlapTransformed = transformHealthRecords(nonOverlapClipped, {
      recordType: 'SkinTemperature',
      unit: 'celsius',
      type: 'skin_temperature',
    });
    expect(nonOverlapTransformed).toEqual([
      expect.objectContaining({
        type: 'skin_temperature',
        date: '2026-12-29',
        timestamp: '2026-12-29T03:45:00.000Z',
        site: 'wrist',
        source_id: 'hc-gap-2',
        remove: true,
      }),
    ]);
  });

  test('clipSkinTemperatureToSleep falls back to sleep startZoneOffset and records replaced timestamp/date', async () => {
    grant('SleepSession');
    setReads({
      SleepSession: {
        records: [
          {
            startTime: '2026-12-28T14:00:00Z',
            endTime: '2026-12-28T22:00:00Z',
            // Sleep has only startZoneOffset (UTC+09 -> local 2026-12-29 07:00)
            startZoneOffset: { totalSeconds: 32400 },
          },
        ],
      },
    });
    const wideRecord = {
      startTime: '2026-12-28T06:00:00Z',
      endTime: '2026-12-29T01:00:00Z',
      // Temperature record had unrelated UTC-05 startZoneOffset (local 2026-12-28 20:00)
      startZoneOffset: { totalSeconds: -18000 },
      baseline: { inCelsius: 34.0 },
      measurementLocation: 3,
      deltas: [
        { time: '2026-12-28T10:00:00Z', delta: { inCelsius: 2.0 } },
        { time: '2026-12-28T18:00:00Z', delta: { inCelsius: 0.2 } },
      ],
    };

    const clipped = await clipSkinTemperatureToSleep(
      [wideRecord],
      createTelemetryRunContext()
    );
    const transformed = transformHealthRecords(clipped, {
      recordType: 'SkinTemperature',
      unit: 'celsius',
      type: 'skin_temperature',
    });
    expect(transformed).toHaveLength(1);
    expect(transformed[0]).toMatchObject({
      date: '2026-12-29',
      timestamp: '2026-12-28T22:00:00.000Z',
      record_utc_offset_minutes: 540,
      value: 34.2,
      deviation: 0.2,
      replaced_timestamp: '2026-12-29T01:00:00.000Z',
      replaced_date: '2026-12-28',
    });
  });
});
