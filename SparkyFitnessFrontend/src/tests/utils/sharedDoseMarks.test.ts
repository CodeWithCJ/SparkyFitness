import {
  customReportConfigSchema,
  customReportMarkDay,
  medicationDoseMarks,
  schedulesEnded,
  type DoseMarkEntry,
  type DoseMarkMedication,
} from '@workspace/shared';

const dose = (
  entry_date: string,
  amount: number | null,
  strength: number | null = null,
  extra: Partial<DoseMarkEntry> = {}
): DoseMarkEntry => ({
  medication_id: 'a',
  schedule_id: null,
  status: 'taken',
  taken_at: `${entry_date}T08:00:00Z`,
  entry_date,
  med_name_snapshot: null,
  dose_amount_snapshot: amount,
  dose_unit_snapshot: amount === null ? null : 'tablet',
  strength_value_snapshot: strength,
  strength_unit_snapshot: strength === null ? null : 'mg',
  ...extra,
});
const med = (extra: Partial<DoseMarkMedication> = {}): DoseMarkMedication => ({
  id: 'a',
  name: 'Lisinopril',
  display_name: null,
  is_active: true,
  ...extra,
});
const today = '2026-06-01';
const read = (
  entries: DoseMarkEntry[],
  medication: DoseMarkMedication = med()
) =>
  medicationDoseMarks(entries, [medication], { today }).flatMap((mark) =>
    mark.changes.map((c) => `${mark.date} ${c.kind} ${c.dose ?? '-'}`)
  );

describe('tablet strength', () => {
  it('marks a new strength taken in the same number of tablets', () => {
    expect(
      read([dose('2026-01-01', 1, 10), dose('2026-02-01', 1, 20)])
    ).toEqual(['2026-01-01 start 10 mg', '2026-02-01 change 20 mg']);
  });

  it('does not mark the same total in other tablets', () => {
    expect(
      read([dose('2026-01-01', 2, 10), dose('2026-02-01', 1, 20)])
    ).toEqual(['2026-01-01 start 20 mg']);
  });

  it('does not take the first dose with a known strength for a change', () => {
    expect(
      read([
        dose('2026-01-01', 1),
        dose('2026-02-01', 1, 10),
        dose('2026-03-01', 1),
        dose('2026-04-01', 1, 20),
      ])
    ).toEqual(['2026-01-01 start 1 tablet', '2026-04-01 change 20 mg']);
  });

  it('does not give a changed tablet count the strength last known', () => {
    expect(
      read([
        dose('2026-01-01', 1, 10),
        dose('2026-02-01', 2),
        dose('2026-03-01', 1, 20),
      ])
    ).toEqual([
      '2026-01-01 start 10 mg',
      '2026-02-01 change 2 tablet',
      '2026-03-01 change 20 mg',
    ]);
  });

  it('keeps the strength known while the tablet count stays', () => {
    expect(read([dose('2026-01-01', 1, 10), dose('2026-02-01', 1)])).toEqual([
      '2026-01-01 start 10 mg',
    ]);
  });

  it('orders two doses of a day whose times are dates', () => {
    const at = (iso: string) => ({ taken_at: new Date(iso) as never });
    expect(
      read([
        dose('2026-01-01', 1, 10, at('2026-01-01T20:00:00Z')),
        dose('2026-01-01', 1, 10, at('2026-01-01T08:00:00Z')),
        dose('2026-02-01', 1, 20),
      ])
    ).toEqual(['2026-01-01 start 10 mg', '2026-02-01 change 20 mg']);
  });

  it('ignores the strength of a dose given in milligrams', () => {
    const mg = { dose_unit_snapshot: 'mg' };
    expect(
      read([dose('2026-01-01', 20, 10, mg), dose('2026-02-01', 20, 20, mg)])
    ).toEqual(['2026-01-01 start 20 mg']);
  });

  it('shows the strength beside a unit it cannot multiply', () => {
    const pen = { dose_unit_snapshot: 'pen' };
    expect(
      read([dose('2026-01-01', 1, 2.5, pen), dose('2026-02-01', 1, 5, pen)])
    ).toEqual([
      '2026-01-01 start 1 pen (2.5 mg)',
      '2026-02-01 change 1 pen (5 mg)',
    ]);
  });
});

describe('start and stop', () => {
  it('uses a schedule that began before the first logged dose', () => {
    expect(
      read(
        [dose('2026-01-10', 1, 10), dose('2026-02-01', 1, 20)],
        med({ schedules: [{ start_date: '2026-01-01', end_date: null }] })
      )
    ).toEqual(['2026-01-01 start -', '2026-02-01 change 20 mg']);
  });

  it('stops at the last schedule end, or a later dose', () => {
    const ended = med({
      schedules: [
        { start_date: '2026-01-01', end_date: '2026-02-01' },
        { start_date: '2026-02-02', end_date: '2026-03-01' },
      ],
    });
    expect(read([dose('2026-01-01', 1, 10)], ended)).toEqual([
      '2026-01-01 start 10 mg',
      '2026-03-01 stop -',
    ]);
    expect(
      read([dose('2026-01-01', 1, 10), dose('2026-03-05', 1, 10)], ended)
    ).toContain('2026-03-05 stop -');
  });

  it('does not stop while a schedule goes on or ends later', () => {
    for (const end_date of [null, today, '2026-07-01']) {
      expect(
        read(
          [dose('2026-01-01', 1, 10)],
          med({
            schedules: [
              { start_date: '2026-01-01', end_date: '2026-02-01' },
              { start_date: '2026-02-02', end_date },
            ],
          })
        )
      ).toEqual(['2026-01-01 start 10 mg']);
    }
  });

  it('stops one turned off on its last dose', () => {
    const off = med({ is_active: false });
    expect(
      read([dose('2026-01-01', 1, 10), dose('2026-02-01', 1, 10)], off)
    ).toEqual(['2026-01-01 start 10 mg', '2026-02-01 stop -']);
    expect(read([], off)).toEqual([]);
  });

  it('adds neither without lifecycle, as on the Measurements charts', () => {
    const marks = medicationDoseMarks(
      [dose('2026-01-10', 1, 10)],
      [
        med({
          is_active: false,
          schedules: [{ start_date: '2026-01-01', end_date: '2026-02-01' }],
        }),
      ]
    );
    expect(marks.map((m) => m.date)).toEqual(['2026-01-10']);
  });
});

describe('customReportMarkDay', () => {
  const rows = [{ date: '2026-01-05' }, { date: '2026-01-12' }];
  it('keeps a day inside the chart and moves one in the last week onto it', () => {
    expect(customReportMarkDay('2026-01-07', rows, 'week', 1)).toBe(
      '2026-01-07'
    );
    expect(customReportMarkDay('2026-01-15', rows, 'week', 1)).toBe(
      '2026-01-12'
    );
  });
  it('drops a day outside the drawn data', () => {
    expect(customReportMarkDay('2026-01-04', rows, 'week', 1)).toBeNull();
    expect(customReportMarkDay('2026-01-19', rows, 'week', 1)).toBeNull();
    expect(customReportMarkDay('2026-01-13', rows, 'day', 1)).toBeNull();
    expect(customReportMarkDay('2026-01-13', [], 'day', 1)).toBeNull();
  });
});

it('accepts up to six different medications on a report, or none', () => {
  const config = (medicationIds?: string[]) =>
    customReportConfigSchema.safeParse({
      version: 1,
      bucket: 'day',
      series: [
        {
          id: 'weight',
          label: 'Weight',
          source: { kind: 'metric', metric: 'weight' },
          axis: 'left',
          chart: 'line',
          color: 0,
          smoothing: 'none',
        },
      ],
      medicationIds,
    }).success;
  const id = (n: number) => `3f1f2a54-6d6e-4a55-9a0e-0d3a8f1b2c3${n}`;
  expect(config()).toBe(true);
  expect(config([])).toBe(true);
  expect(config([0, 1, 2, 3, 4, 5].map(id))).toBe(true);
  expect(config([0, 1, 2, 3, 4, 5, 6].map(id))).toBe(false);
  expect(config([id(1), id(1)])).toBe(false);
  expect(config(['nope'])).toBe(false);
});

describe('schedulesEnded', () => {
  const ended = (...ends: (string | null)[]) =>
    schedulesEnded(
      {
        id: 'a',
        name: 'A',
        display_name: null,
        schedules: ends.map((end_date) => ({ end_date })),
      },
      '2026-12-26'
    );

  it('is true only when every schedule ended before today', () => {
    expect(ended('2026-12-01')).toBe(true);
    expect(ended('2026-12-01T00:00:00Z', '2026-12-10')).toBe(true);
  });

  it('ignores a schedule that is switched off', () => {
    const med = {
      id: 'a',
      name: 'A',
      display_name: null,
      schedules: [
        { end_date: '2026-12-01', active: true },
        { end_date: null, active: false },
      ],
    };
    expect(schedulesEnded(med, '2026-12-26')).toBe(true);
  });

  it('is false for an open-ended, current or missing schedule', () => {
    expect(ended()).toBe(false);
    expect(ended('2026-12-01', null)).toBe(false);
    expect(ended('2026-12-26')).toBe(false);
  });
});
