import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchMeasurementsRange } from '../../../src/services/api/measurementsApi';
import {
  prepareBodyRetries,
  beginBodyExport,
  loadBodyRows,
} from '../../../src/services/shared/bodyWritebackRecovery';

type Plan = Parameters<typeof prepareBodyRetries>;
async function retryBodyWrites(
  account: Plan[0],
  platform: Plan[1],
  dates: Plan[2],
  enabled: Plan[3],
  retry: Plan[4],
  recent?: Plan[6]
) {
  const run = await prepareBodyRetries(
    account,
    platform,
    dates,
    enabled,
    retry,
    jest.fn().mockResolvedValue(true),
    recent
  );
  return run();
}

const account = {
  key: (key: string) => 'wb:owner:' + key,
  current: () => true,
  check: () => {},
};
const dates = ['2026-01-01', '2026-01-02'];
beforeEach(async () => {
  await AsyncStorage.clear();
  for (const date of dates) {
    await AsyncStorage.setItem(
      '@HealthConnect:wb:owner:writebackBodyWeightSig:' + date,
      JSON.stringify('')
    );
  }
});

it('tries the other day and keeps the failure even when that day succeeds', async () => {
  const retry = jest
    .fn()
    .mockResolvedValueOnce('failed')
    .mockResolvedValue('complete');
  expect(
    await retryBodyWrites(
      account,
      '@HealthConnect',
      ['2026-02-01'],
      ['weight'],
      retry
    )
  ).toBe('failed');
  expect(retry.mock.calls.map(([day]) => day).sort()).toEqual(dates);
});

it.each(['quota', 'account change'])(
  'stops immediately on %s',
  async (reason) => {
    let current = true;
    const retry = jest.fn(async () => {
      if (reason === 'account change') current = false;
      return reason === 'quota' ? ('stop' as const) : ('complete' as const);
    });
    expect(
      await retryBodyWrites(
        { ...account, current: () => current },
        '@HealthConnect',
        ['2026-02-01'],
        ['weight'],
        retry
      )
    ).toBe('stop');
    expect(retry).toHaveBeenCalledTimes(1);
  }
);

jest.mock('../../../src/services/api/measurementsApi', () => ({
  fetchMeasurementsRange: jest.fn(),
}));

it('keeps late discovery bounded and ignores incomplete rows, missing signatures and surviving ownership handles', async () => {
  await AsyncStorage.clear();
  const key = '@HealthConnect:wb:owner:writebackBodyWeightSig:2026-01-';
  const day = (d: string, weight?: number | null) => ({
    id: d,
    user_id: '1',
    entry_date: '2026-01-' + d,
    weight,
    updated_at: '2026-01-10T15:00:00Z',
  });
  await AsyncStorage.setItem(key + '02', JSON.stringify('none'));
  // A re-enabled metric can have no signature but an empty native ID list.
  await AsyncStorage.setItem(key.replace('Sig:', 'Ids:') + '03', '[]');
  await AsyncStorage.setItem(
    key.replace('Sig:', 'Ids:') + '07',
    JSON.stringify(['owned'])
  );
  await AsyncStorage.setItem(key + '08', JSON.stringify('75.0000@1'));
  const inspect = (rows: ReturnType<typeof day>[]) =>
    retryBodyWrites(
      account,
      '@HealthConnect',
      ['2026-01-09', '2026-01-10'],
      ['weight'],
      retry,
      new Map(rows.map((row) => [row.entry_date, row]))
    );
  const retry = jest.fn().mockResolvedValue('complete');
  await inspect([day('03', null), day('04'), day('05', -1), day('06', 75)]);
  expect(retry).not.toHaveBeenCalled();
  await inspect(
    ['02', '03', '04', '05', '06', '07', '08'].map((date) => day(date, 80))
  );
  expect(retry).toHaveBeenCalledTimes(1);
  expect(retry).toHaveBeenCalledWith('2026-01-03', {
    metrics: new Set(['weight']),
    row: day('03', 80),
  });
});

it('refuses malformed ranges instead of treating all dates as empty', async () => {
  const range = fetchMeasurementsRange as jest.Mock;
  for (const response of [null, {}, [{ entry_date: 'bad' }]]) {
    range.mockResolvedValueOnce(response);
    await expect(loadBodyRows('sync', dates)).rejects.toThrow(
      'Invalid check-in range'
    );
  }
});

it.each([
  { body_water_percentage: 50, body_water_mass_kg: 40 },
  { body_water_percentage: 50, body_water_mass_kg: null },
  { body_water_percentage: null, body_water_mass_kg: 40 },
])(
  'does not mark paired or incomplete body water as an empty slot (%o)',
  async (water) => {
    await AsyncStorage.clear();
    const entry_date = '2026-01-06';
    const row = {
      id: '1',
      user_id: '1',
      entry_date,
      updated_at: '2026-01-10T15:00:00Z',
      weight: null,
      ...water,
    };
    await retryBodyWrites(
      account,
      '@HealthConnect',
      ['2026-01-09', '2026-01-10'],
      ['bodyWaterMass'],
      jest.fn(),
      new Map([[entry_date, row]])
    );
    expect(
      await AsyncStorage.getItem(
        '@HealthConnect:wb:owner:writebackBodyBodyWaterMassSig:' + entry_date
      )
    ).toBeNull();
  }
);

it.each(['failed', 'stop'] as const)(
  'keeps a day-seven arrival pending after a %s result before the native write',
  async (result) => {
    await AsyncStorage.clear();
    const day = '2026-01-03';
    const key = '@HealthConnect:wb:owner:writebackBodyWeightSig:' + day;
    const row = {
      id: '1',
      user_id: '1',
      entry_date: day,
      weight: 80,
      updated_at: '2026-01-10T12:00:00Z',
    };
    await AsyncStorage.setItem(key, JSON.stringify('none'));
    const first = jest.fn(async () => {
      // Permissions can fail before the native writer records any state.
      expect(await AsyncStorage.getItem(key)).toBe(JSON.stringify(''));
      return result;
    });
    expect(
      await retryBodyWrites(
        account,
        '@HealthConnect',
        ['2026-01-09', '2026-01-10'],
        ['weight'],
        first,
        new Map([[day, row]])
      )
    ).toBe(result);
    expect(first).toHaveBeenCalledWith(day, {
      metrics: new Set(['weight']),
      row,
    });
    const next = jest.fn().mockResolvedValue('complete');
    await retryBodyWrites(
      account,
      '@HealthConnect',
      ['2026-01-10', '2026-01-11'],
      ['weight'],
      next,
      new Map()
    );
    expect(next).toHaveBeenCalledWith(day, {
      metrics: new Set(['weight']),
      row: undefined,
    });
  }
);

it.each([true, false])(
  'refreshes a pending day with a newly arrived second metric in either key order (weight first: %s)',
  async (weightFirst) => {
    await AsyncStorage.clear();
    const day = '2026-01-04';
    const prefix = '@HealthConnect:wb:owner:writebackBody';
    const keys: [string, string][] = [
      [prefix + 'WeightSig:' + day, JSON.stringify('')],
      [prefix + 'HeightSig:' + day, JSON.stringify('none')],
    ];
    await AsyncStorage.multiSet(weightFirst ? keys : keys.reverse());
    const row = {
      id: '1',
      user_id: '1',
      entry_date: day,
      weight: 80,
      height: 175,
      updated_at: '2026-01-10T12:00:00Z',
    };
    (fetchMeasurementsRange as jest.Mock).mockResolvedValueOnce([
      { ...row, weight: 82 },
    ]);
    const retry = jest.fn<
      Promise<'complete'>,
      [string, { metrics: Set<string> }]
    >(async (date, scope) => {
      const rows = await loadBodyRows(scope, [date]);
      expect(rows.get(day)?.weight).toBe(82);
      return 'complete';
    });
    await retryBodyWrites(
      account,
      '@HealthConnect',
      ['2026-01-09', '2026-01-10'],
      ['weight', 'height'],
      retry,
      new Map([[day, row]])
    );
    expect(retry).toHaveBeenCalledWith(day, {
      metrics: new Set(['weight', 'height']),
      row: undefined,
    });
    expect(fetchMeasurementsRange).toHaveBeenCalledWith(day, day);
  }
);

it.each([
  ['@HealthConnect', 'Ids'],
  ['@HealthKit', 'Uuids'],
])(
  'leaves legacy-owned slots alone on %s, even if previously reserved',
  async (platform, kind) => {
    await AsyncStorage.clear();
    const day = '2026-01-03';
    const legacy = platform + ':writebackBodyWeight' + kind + ':' + day;
    const scoped = platform + ':wb:owner:writebackBodyWeightSig:' + day;
    await AsyncStorage.setItem(legacy, JSON.stringify(['legacy']));
    const retry = jest.fn().mockResolvedValue('complete');
    const inspect = (weight?: number) =>
      retryBodyWrites(
        account,
        platform,
        ['2026-01-09', '2026-01-10'],
        ['weight'],
        retry,
        new Map([
          [
            day,
            {
              id: 'c',
              user_id: 'u',
              entry_date: day,
              updated_at: '2026-01-03T12:00:00Z',
              weight: weight ?? null,
            },
          ],
        ])
      );
    await inspect();
    expect(await AsyncStorage.getItem(scoped)).toBeNull();
    for (const signature of ['none', '']) {
      await AsyncStorage.setItem(scoped, JSON.stringify(signature));
      await inspect(82);
      expect(await AsyncStorage.getItem(scoped)).toBe(
        JSON.stringify(signature)
      );
    }
    expect(retry).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(legacy)).toBe(JSON.stringify(['legacy']));
  }
);

it.each([
  { current: true, firstReading: false },
  { current: false, firstReading: true },
])(
  'preserves tracking on a failed consent read (current=$current, first=$firstReading)',
  async ({ current, firstReading }) => {
    const saveHealthPreference = jest.fn();
    const loadHealthPreference = jest
      .fn()
      .mockRejectedValue(new Error('storage unavailable'));
    await expect(
      beginBodyExport(
        { ...account, current: () => current },
        { loadHealthPreference, saveHealthPreference },
        'enabled',
        'sig',
        firstReading
      )
    ).rejects.toThrow('storage unavailable');
    expect(saveHealthPreference).not.toHaveBeenCalled();
  }
);

it('reserves an unreadable day-seven arrival for tomorrow but leaves an opted-out metric alone', async () => {
  await AsyncStorage.clear();
  const day = '2026-12-20';
  const prefix = '@HealthConnect:wb:owner:writebackBody';
  const weight = prefix + 'WeightSig:' + day;
  const height = prefix + 'HeightSig:' + day;
  await AsyncStorage.multiSet([
    [weight, JSON.stringify('none')],
    [height, JSON.stringify('none')],
  ]);
  const retry = jest.fn().mockResolvedValue('complete');
  const load = jest.fn(async (key: string) => {
    if (key.endsWith('writebackWeightEnabled')) throw new Error('unavailable');
    return false;
  });
  const run = await prepareBodyRetries(
    account,
    '@HealthConnect',
    ['2026-12-26', '2026-12-27'],
    ['weight', 'height'],
    retry,
    load,
    new Map([
      [
        day,
        {
          id: '1',
          user_id: '1',
          entry_date: day,
          updated_at: '2026-12-27T14:00:00Z',
          weight: 82,
          height: 180,
        },
      ],
    ])
  );
  expect(await run()).toBe('failed');
  expect(retry).not.toHaveBeenCalled();
  expect(await AsyncStorage.getItem(height)).toBe(JSON.stringify('none'));
  await retryBodyWrites(
    account,
    '@HealthConnect',
    ['2026-12-27', '2026-12-28'],
    ['weight', 'height'],
    retry
  );
  expect(retry).toHaveBeenCalledTimes(1);
  expect(retry).toHaveBeenCalledWith(day, { metrics: new Set(['weight']) });
});
