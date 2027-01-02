import { transformHealthRecords } from '../../../src/services/healthconnect/dataTransformation';
const account = {
  key: (name: string) => name,
  current: () => true,
  check: () => {},
};
import { AppState } from 'react-native';
import {
  getGrantedPermissions,
  insertRecords,
  deleteRecordsByUuids,
  readRecords,
} from 'react-native-health-connect';
import {
  loadHealthPreference,
  saveHealthPreference,
} from '../../../src/services/healthconnect/preferences';
import {
  bodyValueFromRecord,
  bodyValueToRecord,
  writeBodyMetricForDate,
} from '../../../src/services/healthconnect/bodyWriteback';
import type { CheckInMeasurementRange } from '../../../src/types/measurements';

jest.mock('react-native-health-connect', () => ({
  getGrantedPermissions: jest.fn().mockResolvedValue([
    { accessType: 'read', recordType: 'Weight' },
    { accessType: 'read', recordType: 'BodyWaterMass' },
  ]),
  insertRecords: jest.fn().mockResolvedValue([]),
  deleteRecordsByUuids: jest.fn().mockResolvedValue(undefined),
  readRecords: jest.fn().mockResolvedValue({ records: [] }),
  RecordingMethod: { RECORDING_METHOD_MANUAL_ENTRY: 3 },
}));
jest.mock('../../../src/services/healthconnect/preferences', () => ({
  loadHealthPreference: jest.fn(),
  saveHealthPreference: jest.fn(),
}));
jest.mock('../../../src/services/LogService', () => ({ addLog: jest.fn() }));

const mockInsert = insertRecords as jest.Mock;
const mockDelete = deleteRecordsByUuids as jest.Mock;
const mockRead = readRecords as jest.Mock;

let store: Record<string, unknown> = {};
beforeEach(() => {
  AppState.currentState = 'active';
  jest.clearAllMocks();
  store = {};
  (loadHealthPreference as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(key in store ? store[key] : null)
  );
  (saveHealthPreference as jest.Mock).mockImplementation(
    (key: string, value: unknown) => {
      store[key] = value;
      return Promise.resolve();
    }
  );
  mockRead.mockResolvedValue({ records: [] });
});

const DATE = '2026-06-01';
const AFTER = new Date(2026, 5, 2, 9);
const NOON = new Date(2026, 5, 1, 12);
const row = (
  fields: Partial<CheckInMeasurementRange>
): CheckInMeasurementRange => ({
  id: 'r1',
  user_id: 'u1',
  entry_date: DATE,
  updated_at: '2026-06-01T08:00:00Z',
  ...fields,
});

describe('bodyValueToRecord', () => {
  it('writes each type in Health Connect units', () => {
    expect(bodyValueToRecord('weight', DATE, 80, NOON, 1)).toMatchObject({
      recordType: 'Weight',
      time: NOON.toISOString(),
      weight: { value: 80, unit: 'kilograms' },
      metadata: { clientRecordId: `sparky-body-weight-${DATE}-1` },
    });
    expect(bodyValueToRecord('bodyFat', DATE, 22.5, NOON, 1)).toMatchObject({
      recordType: 'BodyFat',
      percentage: 22.5,
    });
    expect(bodyValueToRecord('height', DATE, 180, NOON, 1)).toMatchObject({
      recordType: 'Height',
      height: { value: 1.8, unit: 'meters' },
    });
    expect(bodyValueToRecord('boneMass', DATE, 3.1, NOON, 1)).toMatchObject({
      recordType: 'BoneMass',
      mass: { value: 3.1, unit: 'kilograms' },
    });
    expect(bodyValueToRecord('bodyWaterMass', DATE, 44, NOON, 1)).toMatchObject(
      { recordType: 'BodyWaterMass', mass: { value: 44, unit: 'kilograms' } }
    );
  });

  it('reads values back in check-in units', () => {
    expect(
      bodyValueFromRecord('height', { height: { inMeters: 1.8 } })
    ).toBeCloseTo(180);
    expect(bodyValueFromRecord('bodyFat', { percentage: 22.5 })).toBe(22.5);
    expect(bodyValueFromRecord('weight', { weight: { inKilograms: 80 } })).toBe(
      80
    );
  });
});

describe('writeBodyMetricForDate', () => {
  it('checks for the original water mass from another app even when the daily weight changed', async () => {
    mockRead.mockResolvedValue({
      records: [
        {
          time: NOON.toISOString(),
          mass: { inKilograms: 40 },
          metadata: { dataOrigin: 'org.example.scale' },
        },
      ],
    });
    await writeBodyMetricForDate(
      account,
      'bodyWaterMass',
      DATE,
      row({ weight: 82, body_water_percentage: 50, body_water_mass_kg: 40 }),
      1,
      true,
      AFTER
    );
    expect(mockRead).toHaveBeenCalledWith('BodyWaterMass', expect.anything());
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('leaves a previous water export alone for an unpaired percentage, but removes it on clear', async () => {
    const write = (fields: Partial<CheckInMeasurementRange>) =>
      writeBodyMetricForDate(
        account,
        'bodyWaterMass',
        DATE,
        row(fields),
        1,
        true,
        AFTER
      );
    await write({
      weight: 80,
      body_water_percentage: 50,
      body_water_mass_kg: 40,
    });
    await write({
      weight: 82,
      body_water_percentage: 50,
      body_water_mass_kg: 40,
    });
    await write({
      weight: 82,
      body_water_percentage: 50,
      body_water_mass_kg: null,
    });
    expect(mockInsert).toHaveBeenCalledWith([
      expect.objectContaining({ mass: { value: 40, unit: 'kilograms' } }),
    ]);
    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(mockDelete).not.toHaveBeenCalled();
    await write({
      weight: 82,
      body_water_percentage: null,
      body_water_mass_kg: null,
    });
    expect(mockDelete).toHaveBeenCalledTimes(1);
  });

  it('writes the day value once and skips an unchanged day', async () => {
    await writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 80 }),
      1,
      true,
      AFTER
    );
    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(store[`writebackBodyWeightIds:${DATE}`]).toEqual([
      `sparky-body-weight-${DATE}-1`,
    ]);

    await writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 80 }),
      2,
      true,
      AFTER
    );
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });

  it('replaces the earlier record when the value changes', async () => {
    await writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 80 }),
      1,
      true,
      AFTER
    );
    await writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 79.5 }),
      2,
      true,
      AFTER
    );
    expect(mockDelete).toHaveBeenCalledWith(
      'Weight',
      [],
      [`sparky-body-weight-${DATE}-1`]
    );
    expect(mockInsert).toHaveBeenLastCalledWith([
      expect.objectContaining({ weight: { value: 79.5, unit: 'kilograms' } }),
    ]);
  });

  it('writes again when a value is restored after a replacement failed', async () => {
    await writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 80 }),
      1,
      true,
      AFTER
    );
    mockInsert.mockRejectedValueOnce(new Error('insert failed'));
    await expect(
      writeBodyMetricForDate(
        account,
        'weight',
        DATE,
        row({ weight: 81 }),
        2,
        true,
        AFTER
      )
    ).rejects.toThrow('insert failed');
    // The 80 record was deleted and 81 never landed; restoring 80 must not be
    // taken for an unchanged day.
    mockInsert.mockClear();
    await writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 80 }),
      3,
      true,
      AFTER
    );
    expect(mockInsert).toHaveBeenCalledTimes(1);
    // An insert can fail after the native store commits. Retire its reserved
    // client ID as well as the original before restoring the value.
    expect(mockDelete).toHaveBeenCalledTimes(2);
    expect(mockDelete).toHaveBeenLastCalledWith(
      'Weight',
      [],
      [`sparky-body-weight-${DATE}-2`]
    );
  });

  it('removes the earlier record when the value is cleared', async () => {
    await writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 80 }),
      1,
      true,
      AFTER
    );
    await writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: null }),
      2,
      true,
      AFTER
    );
    expect(mockDelete).toHaveBeenCalledTimes(1);
    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(store[`writebackBodyWeightIds:${DATE}`]).toEqual([]);
  });

  it('skips a day another app already recorded with the same value', async () => {
    mockRead.mockResolvedValue({
      records: [
        {
          time: NOON.toISOString(),
          weight: { inKilograms: 80.02 },
          metadata: {},
        },
      ],
    });
    await writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 80 }),
      1,
      true,
      AFTER
    );
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it.each([
    ['2026-05-31T23:59:59.123Z', 345],
    ['2026-06-02T07:59:59.000Z', -480],
  ] as const)(
    'does not export an imported weight again across midnight (%s)',
    async (time, minutes) => {
      const sample = {
        time,
        zoneOffset: { totalSeconds: minutes * 60 },
        weight: { inKilograms: 80 },
      };
      const [imported] = transformHealthRecords([sample], {
        recordType: 'Weight',
        type: 'weight',
        unit: 'kg',
      });
      expect(imported).toMatchObject({ date: DATE, value: 80 });
      // Honor the actual query window so a phone-local lookup cannot pass
      // just because the mock always returns the imported record.
      mockRead.mockImplementation(async (_, { timeRangeFilter: range }) => ({
        records:
          time >= range.startTime && time < range.endTime ? [sample] : [],
      }));

      await writeBodyMetricForDate(
        account,
        'weight',
        DATE,
        row({ weight: 80 }),
        1,
        true,
        AFTER
      );
      expect(mockInsert).not.toHaveBeenCalled();
    }
  );

  it('does not suppress an equal weight from a different recorded day', async () => {
    mockRead.mockResolvedValue({
      records: [
        {
          time: '2026-06-01T23:59:59Z',
          zoneOffset: { totalSeconds: 20700 },
          weight: { inKilograms: 80 },
        },
      ],
    });
    await writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 80 }),
      1,
      true,
      AFTER
    );
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });

  it('does not count its own records as another app', async () => {
    mockRead.mockResolvedValue({
      records: [
        {
          time: NOON.toISOString(),
          weight: { inKilograms: 80 },
          metadata: { clientRecordId: `sparky-body-weight-${DATE}-0` },
        },
      ],
    });
    await writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 80 }),
      1,
      true,
      AFTER
    );
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });

  it('writes without reading other apps when it has no read access', async () => {
    await writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 80 }),
      1,
      false,
      AFTER
    );
    expect(mockRead).not.toHaveBeenCalled();
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });

  it('waits until noon for today', async () => {
    await writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 80 }),
      1,
      true,
      new Date(2026, 5, 1, 9)
    );
    expect(mockInsert).not.toHaveBeenCalled();
    expect(store[`writebackBodyWeightSig:${DATE}`]).toBeUndefined();
  });
});

it('stores the deletion handle before inserting and recovers after an interrupted insert', async () => {
  const write = (version: number) =>
    writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 80 }),
      version,
      false,
      AFTER
    );
  mockInsert.mockImplementationOnce(async (records) => {
    expect(store[`writebackBodyWeightIds:${DATE}`]).toEqual([
      records[0].metadata.clientRecordId,
    ]);
    throw new Error('lost response');
  });
  await expect(write(1)).rejects.toThrow('lost response');
  await write(2);
  expect(mockDelete).toHaveBeenCalledWith(
    'Weight',
    [],
    [`sparky-body-weight-${DATE}-1`]
  );
  expect(mockInsert).toHaveBeenCalledTimes(2);
});

it('refuses to insert if the tracking write failed', async () => {
  (saveHealthPreference as jest.Mock)
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('disk full'));
  await expect(
    writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 80 }),
      1,
      false,
      AFTER
    )
  ).rejects.toThrow('disk full');
  expect(mockInsert).not.toHaveBeenCalled();
});

it('defers Weight without changing records or tracking when background reads are restricted', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'background';
  try {
    await expect(
      writeBodyMetricForDate(
        account,
        'weight',
        DATE,
        row({ weight: 80 }),
        1,
        true,
        AFTER
      )
    ).rejects.toThrow('Cannot check other apps');
    expect(mockRead).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
    expect(saveHealthPreference).not.toHaveBeenCalled();
  } finally {
    AppState.currentState = previous;
  }
});

it('discards paginated results when the app leaves and returns during the read', async () => {
  const subscribe = jest.mocked(AppState.addEventListener);
  mockRead.mockImplementationOnce(async () => {
    const change = subscribe.mock.calls[0][1] as (state: string) => void;
    change('background');
    change('active');
    return { records: [], pageToken: 'second' };
  });
  await expect(
    writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      row({ weight: 80 }),
      1,
      true,
      AFTER
    )
  ).rejects.toThrow('Cannot check other apps');
  expect(mockRead).toHaveBeenCalledTimes(2);
  expect(mockInsert).not.toHaveBeenCalled();
  expect(saveHealthPreference).not.toHaveBeenCalled();
});

it.each(['opt-out', 'account switch', 'marker failure'])(
  'preserves the duplicate check error and original empty signature on %s',
  async (event) => {
    const pref = 'writebackWeightEnabled';
    const signature = 'writebackBodyWeightSig:' + DATE;
    store[pref] = true;
    store[signature] = 'none';
    let current = true;
    mockRead.mockImplementationOnce(async () => {
      if (event === 'opt-out') store[pref] = false;
      if (event === 'account switch') current = false;
      if (event === 'marker failure')
        jest
          .mocked(saveHealthPreference)
          .mockRejectedValue(new Error('disk full'));
      throw new Error('quota exceeded');
    });
    await expect(
      writeBodyMetricForDate(
        { ...account, current: () => current },
        'weight',
        DATE,
        row({ weight: 80 }),
        1,
        true,
        AFTER,
        pref
      )
    ).rejects.toThrow('quota exceeded');
    if (event === 'marker failure')
      expect(saveHealthPreference).toHaveBeenCalledWith(signature, '');
    else expect(saveHealthPreference).not.toHaveBeenCalled();
    expect(store[signature]).toBe('none');
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
  }
);

describe('historical duplicate checks', () => {
  const pref = 'writebackWeightEnabled';
  const retry = (now: Date, value: number | null = 80) =>
    writeBodyMetricForDate(
      account,
      'weight',
      DATE,
      value === null ? undefined : row({ weight: value }),
      1,
      true,
      now,
      pref,
      true
    );

  beforeEach(() => {
    store[pref] = true;
    store[`writebackBodyWeightSig:${DATE}`] = '';
    store[`writebackBodyWeightIds:${DATE}`] = ['old'];
  });

  it('requires history only when the padded query extends past the guaranteed range', async () => {
    // June 1 at UTC+18 starts on May 31 at 06:00 UTC. One millisecond
    // more would make the beginning of that day potentially unreadable.
    const cutoff = Date.parse('2026-06-30T06:00:00Z');
    await expect(retry(new Date(cutoff + 1))).rejects.toMatchObject({
      reason: 'history access unavailable',
    });
    expect(mockRead).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
    await retry(new Date(cutoff));
    expect(mockRead).toHaveBeenCalledTimes(1);
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });

  it('discards an empty result if history access disappeared during the read', async () => {
    (getGrantedPermissions as jest.Mock).mockResolvedValueOnce([
      { accessType: 'read', recordType: 'Weight' },
      { accessType: 'read', recordType: 'ReadHealthDataHistory' },
    ]);
    await expect(retry(new Date('2026-08-01'))).rejects.toMatchObject({
      reason: 'history access unavailable',
    });
    expect(mockRead).toHaveBeenCalledTimes(1);
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('clears an old export without needing to read other apps', async () => {
    await retry(new Date('2026-08-01'), null);
    expect(mockRead).not.toHaveBeenCalled();
    expect(mockDelete).toHaveBeenCalledWith('Weight', [], ['old']);
    expect(mockInsert).not.toHaveBeenCalled();
  });
});

it.each([undefined, -1, Number.NaN])(
  'leaves missing or invalid weight (%s) and existing ownership untouched',
  async (weight) => {
    const write = () =>
      writeBodyMetricForDate(
        account,
        'weight',
        DATE,
        row({ weight }),
        1,
        false,
        AFTER
      );
    await write();
    expect(saveHealthPreference).not.toHaveBeenCalled();
    store['writebackBodyWeightSig:' + DATE] = '80.0000@1';
    store['writebackBodyWeightIds:' + DATE] = ['original'];
    await write();
    expect(mockDelete).not.toHaveBeenCalled();
    expect(saveHealthPreference).not.toHaveBeenCalled();
  }
);
