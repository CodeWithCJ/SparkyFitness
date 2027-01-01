import { beforeEach, expect, it, vi } from 'vitest';

const { getClient, query, release } = vi.hoisted(() => ({
  getClient: vi.fn(),
  query: vi.fn(),
  release: vi.fn(),
}));
vi.mock('../db/poolManager.js', () => ({ getClient }));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import {
  getLatestAppleHealthObservations,
  getRecoveryV4Nights,
} from '../models/recoveryV4Repository.js';
import { calculateNativeRecoveryV4 } from '@workspace/shared';
import { MAX_SLEEP_STAGES_PER_ENTRY } from '../utils/sleepStageLimits.js';

beforeEach(() => {
  query.mockReset();
  query.mockResolvedValue({ rows: [] });
  release.mockReset();
  getClient.mockClear();
  getClient.mockResolvedValue({
    query,
    release,
    getTransactionStatus: () => 'I',
  });
});

it('keeps only matching and unambiguous in-night wrist values', async () => {
  const date = '2024-02-29';
  const base = {
    date,
    source: 'HealthKit',
    bedtime: new Date('2024-02-28T22:00:00Z'),
    wake_time: new Date('2024-02-29T06:00:00Z'),
    hrv: 55,
    rhr: 60,
    sleep_seconds: 27000,
    resp: 15,
    spo2: null,
    mood: null,
    energy: 4,
    focus: 2,
  };
  query.mockResolvedValueOnce({
    rows: [base, { ...base, source: 'Garmin', skin_temp_deviation: 0.5 }],
  });
  query.mockResolvedValueOnce({
    rows: [
      {
        date,
        samples: [
          { t: '2024-02-29T06:00:00Z', site: 'wrist', celsius: 35.4 },
          { t: '2024-02-29T09:00:00Z', site: 'wrist', celsius: 37.2 },
          { t: '2024-02-29T06:00:00Z', site: 'body', celsius: 36.2 },
        ],
      },
    ],
  });
  query.mockResolvedValueOnce({ rows: [] });
  query.mockResolvedValueOnce({
    rows: [
      { mood: null, energy: 4, focus: 2 },
      { mood: null, energy: null, focus: null },
    ],
  });
  const result = await getRecoveryV4Nights('user-x', '2024-01-01', date);
  expect(getClient).toHaveBeenCalledWith('user-x', undefined);
  expect(query).toHaveBeenNthCalledWith(
    1,
    expect.stringContaining(
      'ORDER BY n.entry_date, n.source, sleep_seconds DESC'
    ),
    ['user-x', '2024-01-01', date]
  );
  expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({
    date,
    source: 'HealthKit',
    hrv: 55,
    rhr: 60,
    sleepMinutes: 450,
    resp: 15,
    spo2: null,
    wrist: 35.4,
    energy: 4,
  });
  expect(result[0]).not.toHaveProperty('skinTempDeviationC');
  // Garmin's difference is never taken for a temperature.
  expect(result[1]?.wrist).toBeNull();
  expect(result[1]?.skinTempDeviationC).toBe(0.5);
  expect(release).toHaveBeenCalledOnce();
});

it('returns no history and releases the client when no sleep exists', async () => {
  query.mockResolvedValueOnce({ rows: [] });
  await expect(
    getRecoveryV4Nights('user-x', '2024-02-28', '2024-02-29')
  ).resolves.toEqual([]);
  expect(query).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
});

const date = '2024-02-29';
const block = (start: string, end: string, seconds: number, hrv = 50) => ({
  date,
  source: 'HealthKit',
  bedtime: new Date(start),
  wake_time: new Date(end),
  sleep_seconds: seconds,
  hrv,
  rhr: 60,
  resp: null,
  spo2: null,
  mood: null,
  energy: null,
  focus: null,
});

it('keeps the previous complete HealthKit day separate from the night', async () => {
  const night = {
    ...block('2024-02-28T22:00:00Z', '2024-02-29T06:00:00Z', 28800),
    resp: 15,
  };
  query
    .mockResolvedValueOnce({ rows: [night, { ...night, source: 'Garmin' }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({
      rows: [
        { date: '2024-02-28', name: 'respiratory_rate_avg', value: '14.2' },
        {
          date: '2024-02-28',
          name: 'blood_oxygen_saturation_avg',
          value: '97',
        },
        { date, name: 'blood_oxygen_saturation_avg', value: '95' },
      ],
    });

  const result = await getRecoveryV4Nights('user-x', date, date);
  expect(result[0]).toMatchObject({
    source: 'HealthKit',
    resp: 15,
    spo2: null,
    daily: { date: '2024-02-28', resp: 14.2, spo2: 97 },
  });
  expect(result[1]).not.toHaveProperty('daily');
  expect(query).toHaveBeenNthCalledWith(
    3,
    expect.stringContaining(
      'cm.entry_date BETWEEN $2::date - 1 AND $3::date - 1'
    ),
    ['user-x', date, date]
  );
  const sql = query.mock.calls[2]![0];
  expect(sql).toContain('cc.user_id = cm.user_id');
  expect(sql).toContain('cm.user_id = $1');
  expect(sql).toContain("LOWER(cm.source) IN ('healthkit', 'health connect')");
  expect(sql).toContain('(cm.entry_hour IS NULL OR cm.entry_hour = 0)');
  expect(sql).toContain("cc.frequency = 'Daily' AND cc.data_type = 'numeric'");
  expect(sql).toContain("cc.measurement_type = 'breaths/min'");
  expect(sql).toContain("cc.measurement_type = 'percent'");
  expect(getClient).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledWith(false);
});

it.each([
  ['97 bpm', []],
  ['0.98', []],
  ['101', []],
  [
    '97',
    [{ date: '2024-02-28', name: 'blood_oxygen_saturation_avg', value: '98' }],
  ],
])(
  'does not use a malformed or ambiguous daily reading (%s)',
  async (value, extra) => {
    query
      .mockResolvedValueOnce({
        rows: [block('2024-02-28T22:00:00Z', '2024-02-29T06:00:00Z', 28800)],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          { date: '2024-02-28', name: 'blood_oxygen_saturation_avg', value },
          ...extra,
        ],
      });
    const result = await getRecoveryV4Nights('user-x', date, date);
    expect(result[0]).not.toHaveProperty('daily');
  }
);

it('releases the only borrowed client even when reading daily values fails', async () => {
  query
    .mockResolvedValueOnce({
      rows: [block('2024-02-28T22:00:00Z', '2024-02-29T06:00:00Z', 28800)],
    })
    .mockResolvedValueOnce({ rows: [] })
    .mockRejectedValueOnce(new Error('daily read failed'));
  await expect(getRecoveryV4Nights('user-x', date, date)).rejects.toThrow(
    'daily read failed'
  );
  expect(getClient).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledWith(false);
});

it('combines a split main night without adding the break or a later nap', async () => {
  query.mockResolvedValueOnce({
    rows: [
      block('2024-02-28T22:00:00Z', '2024-02-29T01:00:00Z', 10800),
      block('2024-02-29T01:30:00Z', '2024-02-29T04:30:00Z', 10800, 25),
      block('2024-02-29T13:00:00Z', '2024-02-29T14:00:00Z', 3600, 100),
    ],
  });
  query.mockResolvedValueOnce({ rows: [] });
  const result = await getRecoveryV4Nights('user-x', '2024-02-28', date);
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({ date, sleepMinutes: 360, hrv: 50 });
});

const mainEnd = '2024-02-29T06:00:00Z';
const mainStart = '2024-02-28T22:00:00Z';
const napStart = '2024-02-29T09:00:00Z';
const napEnd = '2024-02-29T10:00:00Z';

it.each([true, false])(
  'excludes the nap regardless of whether HealthKit combines it with the main night (%s)',
  async (combined) => {
    const main = block(mainStart, mainEnd, 28800);
    query.mockResolvedValueOnce({
      rows: combined
        ? [
            {
              ...block(mainStart, napEnd, 32400),
              resp: 14,
              spo2: 97,
              changed_at: new Date('2024-02-29T10:05:00Z'),
              stages: [
                { kind: 'asleep', start: mainStart, end: mainEnd },
                { kind: 'asleep', start: napStart, end: napEnd },
              ],
            },
          ]
        : [main, block(napStart, napEnd, 3600, 100)],
    });

    const result = await getRecoveryV4Nights('user-x', date, date);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      date,
      sleepMinutes: 480,
      wakeAt: new Date(mainEnd),
      hrv: combined ? null : 50,
      rhr: combined ? null : 60,
      resp: null,
      spo2: null,
      mood: null,
      sleepChangedAt: combined ? new Date('2024-02-29T10:05:00Z') : null,
    });
  }
);

it('ignores combined vitals when a retained nap stage falls outside the stored night bounds', async () => {
  query.mockResolvedValueOnce({
    rows: [
      {
        ...block(mainStart, mainEnd, 28800, 90),
        stages: [
          { kind: 'asleep', start: mainStart, end: mainEnd },
          {
            kind: 'asleep',
            start: '2024-02-29T11:00:00Z',
            end: '2024-02-29T12:00:00Z',
          },
        ],
      },
    ],
  });
  const result = await getRecoveryV4Nights('user-x', date, date);
  expect(result[0]).toMatchObject({
    sleepMinutes: 480,
    wakeAt: new Date(mainEnd),
    hrv: null,
    rhr: null,
  });
});

it('keeps independently attributed main-night vitals when another row spans a nap', async () => {
  query.mockResolvedValueOnce({
    rows: [
      {
        ...block(mainStart, napEnd, 32400, 90),
        stages: [
          { kind: 'asleep', start: mainStart, end: mainEnd },
          { kind: 'asleep', start: napStart, end: napEnd },
        ],
      },
      {
        ...block(mainStart, mainEnd, 28800, 48),
        resp: 15,
        spo2: 98,
      },
    ],
  });
  query.mockResolvedValueOnce({
    rows: [
      {
        date,
        samples: [
          { t: '2024-02-29T06:45:00Z', site: 'wrist', celsius: 35.6 },
          { t: '2024-02-29T09:30:00Z', site: 'wrist', celsius: 36.2 },
        ],
      },
    ],
  });

  query.mockResolvedValueOnce({ rows: [] });
  query.mockResolvedValueOnce({
    rows: [{ mood: 3, energy: null, focus: null }],
  });
  const result = await getRecoveryV4Nights('user-x', date, date);
  expect(query).toHaveBeenNthCalledWith(
    4,
    expect.stringContaining('entry_timestamp BETWEEN night.wake_time'),
    ['user-x', [date], [new Date(mainEnd)]]
  );
  expect(result[0]).toMatchObject({
    sleepMinutes: 480,
    wakeAt: new Date(mainEnd),
    hrv: 48,
    rhr: 60,
    resp: 15,
    spo2: 98,
    wrist: 35.6,
    mood: 3,
  });
});

it('unions timed overlapping blocks and subtracts awake stages', async () => {
  query.mockResolvedValueOnce({
    rows: [
      {
        ...block('2024-02-28T22:00:00Z', '2024-02-29T02:00:00Z', 13500),
        stages: [
          {
            kind: 'asleep',
            start: '2024-02-28T22:00:00Z',
            end: '2024-02-29T02:00:00Z',
          },
          {
            kind: 'awake',
            start: '2024-02-29T01:00:00Z',
            end: '2024-02-29T01:15:00Z',
          },
        ],
      },
      block('2024-02-29T01:00:00Z', '2024-02-29T04:00:00Z', 10800),
      block('2024-02-29T02:00:00Z', '2024-02-29T04:00:00Z', 5400),
    ],
  });
  query.mockResolvedValueOnce({ rows: [] });
  const result = await getRecoveryV4Nights('user-x', '2024-02-28', date);
  expect(result[0]?.sleepMinutes).toBe(345);
});

it('subtracts an awake interval spanning two disjoint sleep intervals', async () => {
  const part = (kind: string, start: string, end: string) => ({
    kind,
    start: `2024-02-29T${start}:00Z`,
    end: `2024-02-29T${end}:00Z`,
  });
  query.mockResolvedValueOnce({
    rows: [
      {
        ...block('2024-02-29T00:00:00Z', '2024-02-29T06:00:00Z', 21600),
        stages: [
          part('core', '02:30', '06:00'),
          part('awake', '01:30', '03:00'),
          part('deep', '00:00', '02:00'),
        ],
      },
    ],
  });
  const result = await getRecoveryV4Nights('user-x', date, date);
  expect(result[0]?.sleepMinutes).toBe(270);
});

it('does not silently move a block from a different stored wake date', async () => {
  query.mockResolvedValueOnce({
    rows: [
      {
        ...block('2024-02-28T20:00:00Z', '2024-02-28T23:00:00Z', 10800),
        date: '2024-02-28',
      },
      block('2024-02-29T00:00:00Z', '2024-02-29T03:00:00Z', 10800),
    ],
  });
  query.mockResolvedValueOnce({ rows: [] });
  const result = await getRecoveryV4Nights('user-x', '2024-02-28', date);
  expect(result.map(({ sleepMinutes }) => sleepMinutes)).toEqual([180, 180]);
});

it('uses an unambiguous Apple sleeping-wrist reading dated to the wake day', async () => {
  const night = block('2024-02-28T22:00:00Z', '2024-02-29T06:00:00Z', 28800);
  query.mockResolvedValueOnce({ rows: [night] });
  query.mockResolvedValueOnce({
    rows: [
      {
        date,
        samples: [{ t: '2024-02-29T06:45:00Z', site: 'wrist', celsius: 35.6 }],
      },
    ],
  });
  const result = await getRecoveryV4Nights('user-x', date, date);
  expect(result[0]?.wrist).toBe(35.6);
});

it('leaves conflicting Apple sleeping-wrist readings outside the night unknown', async () => {
  const night = block('2024-02-28T22:00:00Z', '2024-02-29T06:00:00Z', 28800);
  query.mockResolvedValueOnce({ rows: [night] });
  query.mockResolvedValueOnce({
    rows: [
      {
        date,
        samples: [
          { t: '2024-02-29T06:45:00Z', site: 'wrist', celsius: 35.6 },
          { t: '2024-02-29T07:00:00Z', site: 'wrist', celsius: 35.8 },
        ],
      },
    ],
  });
  const result = await getRecoveryV4Nights('user-x', date, date);
  expect(result[0]?.wrist).toBeNull();
});

it('rejects wrist data outside the wake tolerance even if stored under the wake date', async () => {
  const night = block('2024-02-28T22:00:00Z', '2024-02-29T06:00:00Z', 28800);
  query.mockResolvedValueOnce({ rows: [night] });
  query.mockResolvedValueOnce({
    rows: [
      {
        date,
        samples: [{ t: '2024-02-29T09:00:00Z', site: 'wrist', celsius: 35.6 }],
      },
    ],
  });
  const result = await getRecoveryV4Nights('user-x', date, date);
  expect(result[0]?.wrist).toBeNull();
});

it('chooses a detailed overlapping watch night over a longer phone summary and a nap', async () => {
  const watch = {
    ...block('2024-02-28T22:15:00Z', '2024-02-29T06:00:00Z', 27900),
    source: 'Watch',
    light_sleep_seconds: 22000,
    deep_sleep_seconds: 5900,
  };
  const phone = {
    ...block('2024-02-28T22:00:00Z', '2024-02-29T06:00:00Z', 28800),
    source: 'Phone',
    hrv: null,
    rhr: null,
  };
  const nap = {
    ...block('2024-02-29T12:00:00Z', '2024-02-29T13:00:00Z', 3600),
    source: 'Nap',
    rem_sleep_seconds: 900,
  };
  query.mockResolvedValueOnce({ rows: [phone, watch, nap] });
  const result = await getRecoveryV4Nights('user-x', date, date);
  expect(result).toHaveLength(3);
  expect(
    result.find((night) => night.source === 'Phone')?.mainNightCandidate
  ).toBe(false);
  expect(
    result.find((night) => night.source === 'Nap')?.mainNightCandidate
  ).toBe(true);
  expect(calculateNativeRecoveryV4(date, 1, result)[0]).toMatchObject({
    source: 'Watch',
    status: 'learning',
    measurements: { hrv: 50, rhr: 60 },
  });
});

it('looks up only the newest Apple Health day with its stages and wrist samples in a single query', async () => {
  const samples = [{ t: '2024-02-29T05:30:00Z', site: 'wrist', celsius: 35.5 }];
  query.mockResolvedValueOnce({
    rows: [
      {
        ...block('2024-02-28T22:00:00Z', '2024-02-29T01:00:00Z', 10800),
        samples,
      },
      {
        ...block('2024-02-29T02:00:00Z', '2024-02-29T06:00:00Z', 14400),
        samples,
      },
    ],
  });
  const result = await getLatestAppleHealthObservations(
    'user-x',
    '2019-03-01',
    date
  );
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({
    date,
    source: 'HealthKit',
    sleepMinutes: 420,
    wrist: 35.5,
  });
  expect(query).toHaveBeenCalledTimes(1);
  const [sql, params] = query.mock.calls[0]!;
  expect(params).toEqual(['user-x', '2019-03-01', date]);
  expect(sql).toContain("LOWER(n.source) = 'healthkit'");
  expect(sql).toMatch(/ORDER BY n.entry_date DESC\s+LIMIT 1/);
  expect(sql).toContain('wrist.user_id = n.user_id');
  expect(sql).toContain(`LIMIT ${MAX_SLEEP_STAGES_PER_ENTRY + 1}`);
  expect(sql).toContain(`COUNT(*) <= ${MAX_SLEEP_STAGES_PER_ENTRY}`);
  expect(sql).toContain(
    `COUNT(*) > ${MAX_SLEEP_STAGES_PER_ENTRY} AS stages_overflowed`
  );
  expect(sql).toContain('n.entry_date BETWEEN $2::date AND $3::date');
  expect(release).toHaveBeenCalledOnce();
});

it('loads Google Health skin temperature samples without mixing sources', async () => {
  const googleNight = {
    ...block('2024-02-28T22:00:00Z', '2024-02-29T06:00:00Z', 28800, 48),
    source: 'Google Health',
    resp: 14.8,
    spo2: 97.5,
    skin_temp_deviation: 0.3,
  };
  const appleNight = {
    ...block('2024-02-28T22:00:00Z', '2024-02-29T06:00:00Z', 28800, 55),
    source: 'HealthKit',
  };
  query
    .mockResolvedValueOnce({ rows: [googleNight, appleNight] })
    .mockResolvedValueOnce({
      rows: [
        {
          date,
          source_provider: 'Google Health',
          samples: [
            {
              t: '2024-02-29T00:00:00Z',
              celsius: 34.1,
              deviation_celsius: 0.3,
            },
          ],
        },
        {
          date,
          source_provider: 'healthkit',
          samples: [
            { t: '2024-02-29T05:30:00Z', site: 'wrist', celsius: 35.6 },
          ],
        },
      ],
    })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({
      rows: [
        { mood: null, energy: null, focus: null },
        { mood: null, energy: null, focus: null },
      ],
    });

  const result = await getRecoveryV4Nights('user-x', date, date);
  const google = result.find((n) => n.source === 'Google Health');
  const apple = result.find((n) => n.source === 'HealthKit');
  expect(google).toMatchObject({
    source: 'Google Health',
    hrv: 48,
    rhr: 60,
    resp: 14.8,
    spo2: 97.5,
    wrist: 34.1,
    skinTempDeviationC: 0.3,
  });
  expect(apple).toMatchObject({
    source: 'HealthKit',
    wrist: 35.6,
  });
});

it('loads Health Connect daily vitals fallback and health_connect skin temperature without mixing sources', async () => {
  const hcNight = {
    ...block('2024-02-28T23:00:00Z', '2024-02-29T07:00:00Z', 28800, 42),
    source: 'Health Connect',
    resp: null,
    spo2: null,
  };
  const appleNight = {
    ...block('2024-02-28T22:30:00Z', '2024-02-29T06:30:00Z', 28800, 50),
    source: 'HealthKit',
    resp: null,
    spo2: null,
  };
  query
    .mockResolvedValueOnce({ rows: [hcNight, appleNight] })
    .mockResolvedValueOnce({
      rows: [
        {
          date,
          source_provider: 'health_connect',
          samples: [
            {
              t: '2024-02-29T07:00:00Z',
              site: 'wrist',
              celsius: 34.4,
              deviation_celsius: 0.2,
            },
          ],
        },
        {
          date,
          source_provider: 'healthkit',
          samples: [
            { t: '2024-02-29T06:00:00Z', site: 'wrist', celsius: 35.9 },
          ],
        },
      ],
    })
    .mockResolvedValueOnce({
      rows: [
        {
          date: '2024-02-28',
          source: 'Health Connect',
          name: 'respiratory_rate_avg',
          value: '15.2',
        },
        {
          date: '2024-02-28',
          source: 'Health Connect',
          name: 'blood_oxygen_saturation_avg',
          value: '97.8',
        },
        {
          date: '2024-02-28',
          source: 'HealthKit',
          name: 'respiratory_rate_avg',
          value: '14.0',
        },
      ],
    })
    .mockResolvedValueOnce({
      rows: [
        { mood: null, energy: null, focus: null },
        { mood: null, energy: null, focus: null },
      ],
    });

  const result = await getRecoveryV4Nights('user-x', date, date);
  const hc = result.find((n) => n.source === 'Health Connect');
  const apple = result.find((n) => n.source === 'HealthKit');
  expect(hc).toMatchObject({
    source: 'Health Connect',
    wrist: 34.4,
    daily: { date: '2024-02-28', resp: 15.2, spo2: 97.8 },
  });
  expect(apple).toMatchObject({
    source: 'HealthKit',
    wrist: 35.9,
    daily: { date: '2024-02-28', resp: 14.0 },
  });
  expect(apple?.daily).not.toHaveProperty('spo2');
});

it('falls back to Health Connect skin_temperature deviation_celsius when absolute celsius is absent', async () => {
  const hcNight = {
    ...block('2024-02-28T23:00:00Z', '2024-02-29T07:00:00Z', 28800, 42),
    source: 'Health Connect',
  };
  query
    .mockResolvedValueOnce({ rows: [hcNight] })
    .mockResolvedValueOnce({
      rows: [
        {
          date,
          source_provider: 'health_connect',
          samples: [
            {
              t: '2024-02-29T07:00:00Z',
              site: 'wrist',
              deviation_celsius: -0.4,
            },
          ],
        },
      ],
    })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({
      rows: [{ mood: null, energy: null, focus: null }],
    });

  const [hc] = await getRecoveryV4Nights('user-x', date, date);
  expect(hc).toMatchObject({
    source: 'Health Connect',
    wrist: null,
    skinTempDeviationC: -0.4,
  });
});

it('ignores daytime Health Connect skin_temperature samples outside the sleep window', async () => {
  const hcNight = {
    ...block('2024-02-28T23:00:00Z', '2024-02-29T07:00:00Z', 28800, 42),
    source: 'Health Connect',
  };
  query
    .mockResolvedValueOnce({ rows: [hcNight] })
    .mockResolvedValueOnce({
      rows: [
        {
          date,
          source_provider: 'health_connect',
          samples: [
            {
              t: '2024-02-29T18:00:00Z',
              site: 'wrist',
              celsius: 36.2,
              deviation_celsius: 0.9,
            },
          ],
        },
      ],
    })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({
      rows: [{ mood: null, energy: null, focus: null }],
    });

  const [hc] = await getRecoveryV4Nights('user-x', date, date);
  expect(hc?.wrist).toBeNull();
  expect(hc).not.toHaveProperty('skinTempDeviationC');
});

it('preserves Health Connect measurement site for finger-only nights and prefers wrist on mixed-site nights', async () => {
  const hcNight = {
    ...block('2024-02-28T23:00:00Z', '2024-02-29T07:00:00Z', 28800, 42),
    source: 'Health Connect',
  };

  // Finger-only night carries wristSite='finger'
  query
    .mockResolvedValueOnce({ rows: [hcNight] })
    .mockResolvedValueOnce({
      rows: [
        {
          date,
          source_provider: 'health_connect',
          samples: [
            { t: '2024-02-29T07:00:00Z', site: 'finger', celsius: 32.6 },
          ],
        },
      ],
    })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({
      rows: [{ mood: null, energy: null, focus: null }],
    });

  const [fingerOnly] = await getRecoveryV4Nights('user-x', date, date);
  expect(fingerOnly).toMatchObject({
    source: 'Health Connect',
    wrist: 32.6,
    wristSite: 'finger',
  });

  // Mixed finger + wrist readings on the same night keep the wrist reading
  query
    .mockResolvedValueOnce({ rows: [hcNight] })
    .mockResolvedValueOnce({
      rows: [
        {
          date,
          source_provider: 'health_connect',
          samples: [
            { t: '2024-02-29T07:00:00Z', site: 'finger', celsius: 32.6 },
            { t: '2024-02-29T07:00:00Z', site: 'wrist', celsius: 34.2 },
          ],
        },
      ],
    })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({
      rows: [{ mood: null, energy: null, focus: null }],
    });

  const [mixed] = await getRecoveryV4Nights('user-x', date, date);
  expect(mixed).toMatchObject({
    source: 'Health Connect',
    wrist: 34.2,
    wristSite: 'wrist',
  });
});

it('matches adjacent-day Health Connect skin temperature samples within the midnight ±2h tolerance', async () => {
  const sleepDay = '2026-11-23';
  const nextDay = '2026-11-24';
  const midnightSleep = {
    ...block('2026-11-23T15:30:00Z', '2026-11-23T23:30:00Z', 28800, 42),
    date: sleepDay,
    source: 'Health Connect',
  };

  query
    .mockResolvedValueOnce({ rows: [midnightSleep] })
    .mockResolvedValueOnce({
      rows: [
        {
          date: nextDay,
          source_provider: 'health_connect',
          samples: [
            // Within +2h of 23:30 wake, filed on 2026-11-24
            {
              t: '2026-11-24T00:30:00Z',
              site: 'wrist',
              celsius: 34.15,
              deviation_celsius: 0.25,
            },
            // Outside +2h window — must be ignored
            {
              t: '2026-11-24T07:00:00Z',
              site: 'wrist',
              celsius: 35.5,
            },
            // Untimed sample on next day — must not leak onto sleepDay
            { site: 'wrist', celsius: 36.1 },
          ],
        },
      ],
    })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({
      rows: [{ mood: null, energy: null, focus: null }],
    });

  const [hc] = await getRecoveryV4Nights('user-x', sleepDay, sleepDay);
  expect(query.mock.calls[1]?.[0]).toContain(
    'entry_date BETWEEN $2::date - 1 AND $3::date + 1'
  );
  expect(hc).toMatchObject({
    date: sleepDay,
    source: 'Health Connect',
    wrist: 34.15,
    wristSite: 'wrist',
  });
});

it('prefers in-window Health Connect temperature readings over adjacent-day tolerance readings', async () => {
  const day1 = '2026-11-23';
  const day2 = '2026-11-24';
  const sleep1 = {
    ...block('2026-11-23T20:00:00Z', '2026-11-23T23:00:00Z', 10800, 42),
    date: day1,
    source: 'Health Connect',
  };
  const sleep2 = {
    ...block('2026-11-24T00:00:00Z', '2026-11-24T03:00:00Z', 10800, 44),
    date: day2,
    source: 'Health Connect',
  };

  query
    .mockResolvedValueOnce({ rows: [sleep1, sleep2] })
    .mockResolvedValueOnce({
      rows: [
        {
          date: day1,
          source_provider: 'health_connect',
          samples: [
            { t: '2026-11-23T23:00:00Z', site: 'wrist', celsius: 34.2 },
          ],
        },
        {
          date: day2,
          source_provider: 'health_connect',
          samples: [
            { t: '2026-11-24T03:00:00Z', site: 'wrist', celsius: 34.8 },
          ],
        },
      ],
    })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({
      rows: [{ mood: null, energy: null, focus: null }],
    });

  const nights = await getRecoveryV4Nights('user-x', day1, day2);
  expect(nights).toHaveLength(2);
  expect(nights[0]).toMatchObject({
    date: day1,
    wrist: 34.2,
    wristSite: 'wrist',
  });
  expect(nights[1]).toMatchObject({
    date: day2,
    wrist: 34.8,
    wristSite: 'wrist',
  });
});
