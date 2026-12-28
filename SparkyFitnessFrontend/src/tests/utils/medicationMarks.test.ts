import { layoutMarkLabels } from '@workspace/shared';
import {
  labelsCarryNames,
  labelWidth,
  marksNameSeveralMedications,
  medicationDoseMarks,
  medicationMarkLabel,
} from '@/utils/medicationMarks';
import type { MedicationEntry } from '@/types/medications';

const dose = (
  medication_id: string,
  entry_date: string,
  amount: number | string | null,
  overrides: Partial<MedicationEntry> = {}
) => ({
  medication_id,
  schedule_id: null as string | null,
  status: 'taken' as MedicationEntry['status'],
  taken_at: `${entry_date}T08:00:00Z`,
  entry_date,
  med_name_snapshot: null,
  dose_amount_snapshot: amount as number | null,
  dose_unit_snapshot: amount === null ? null : 'mg',
  ...overrides,
});

const medications = [
  { id: 'med-a', name: 'Medication A', display_name: null },
  { id: 'med-b', name: 'med b', display_name: 'Medication B' },
];

describe('medicationDoseMarks', () => {
  it('marks the first dose and each change, not every dose', () => {
    const entries = [
      dose('med-a', '2026-01-01', 10),
      dose('med-a', '2026-01-02', 10),
      dose('med-a', '2026-01-03', 10),
      dose('med-a', '2026-01-04', 20),
      dose('med-a', '2026-01-05', 20),
      dose('med-a', '2026-01-06', 10),
    ];
    const marks = medicationDoseMarks(entries, medications);
    expect(marks.map((m) => [m.date, m.changes[0]?.dose])).toEqual([
      ['2026-01-01', '10 mg'],
      ['2026-01-04', '20 mg'],
      ['2026-01-06', '10 mg'],
    ]);
    expect(marks[0]?.changes[0]?.name).toBe('Medication A');
  });

  it('orders doses by day whatever order they arrive in', () => {
    const entries = [
      dose('med-a', '2026-01-04', 20),
      dose('med-a', '2026-01-01', 10),
      dose('med-a', '2026-01-02', 10),
    ];
    expect(
      medicationDoseMarks(entries, medications).map((m) => m.date)
    ).toEqual(['2026-01-01', '2026-01-04']);
  });

  it('leaves out skipped and snoozed entries but counts as-needed doses', () => {
    const entries = [
      dose('med-a', '2026-01-01', 10, { status: 'skipped' }),
      dose('med-a', '2026-01-02', 20, { status: 'snoozed' }),
      dose('med-a', '2026-01-03', 30, { status: 'prn_taken' }),
      dose('med-a', '2026-01-04', 30),
    ];
    expect(
      medicationDoseMarks(entries, medications).map((m) => [
        m.date,
        m.changes[0]?.dose,
      ])
    ).toEqual([['2026-01-03', '30 mg']]);
  });

  it('does not treat a dose logged without an amount as a change', () => {
    const entries = [
      dose('med-a', '2026-01-01', 10),
      dose('med-a', '2026-01-02', null),
      dose('med-a', '2026-01-03', 10),
      dose('med-a', '2026-01-04', '15'),
    ];
    expect(
      medicationDoseMarks(entries, medications).map((m) => m.date)
    ).toEqual(['2026-01-01', '2026-01-04']);
  });

  it('reads two schedules with different doses as one regimen, not a change every dose', () => {
    const entries = Array.from({ length: 10 }, (_, i) => {
      const day = `2026-01-${String(i + 1).padStart(2, '0')}`;
      return [
        dose('med-a', day, 10, {
          schedule_id: 'morning',
          taken_at: `${day}T08:00:00Z`,
        }),
        dose('med-a', day, 20, {
          schedule_id: 'evening',
          taken_at: `${day}T20:00:00Z`,
        }),
      ];
    }).flat();
    const marks = medicationDoseMarks(entries, medications);
    expect(marks.map((m) => m.date)).toEqual(['2026-01-01']);
    expect(marks[0]?.changes.map((c) => c.dose)).toEqual(['10 mg', '20 mg']);
  });

  it('keeps logged doses and injections of one medication apart', () => {
    const entries = [
      dose('med-a', '2026-01-01', 1, { dose_unit_snapshot: 'pen' }),
      dose('med-a', '2026-01-01', 2.5, { entry_type: 'injection' }),
      dose('med-a', '2026-01-08', 1, { dose_unit_snapshot: 'pen' }),
      dose('med-a', '2026-01-08', 2.5, { entry_type: 'injection' }),
    ];
    expect(
      medicationDoseMarks(entries, medications).map((m) => m.date)
    ).toEqual(['2026-01-01']);
  });

  it('marks a schedule replaced by one with another dose', () => {
    const entries = [
      dose('med-a', '2026-01-01', 10, { schedule_id: 'old' }),
      dose('med-a', '2026-01-02', 10, { schedule_id: 'old' }),
      dose('med-a', '2026-01-03', 20, { schedule_id: 'new' }),
      dose('med-a', '2026-01-04', 20, { schedule_id: 'new' }),
    ];
    expect(
      medicationDoseMarks(entries, medications).map((m) => m.date)
    ).toEqual(['2026-01-01', '2026-01-03']);
  });

  it('treats a new unit as a change', () => {
    const entries = [
      dose('med-a', '2026-01-01', 1),
      dose('med-a', '2026-01-02', 1, { dose_unit_snapshot: 'tablet' }),
    ];
    expect(medicationDoseMarks(entries, medications)).toHaveLength(2);
  });

  it('keeps one mark per day for several medications and names each', () => {
    const entries = [
      dose('med-a', '2026-01-01', 10),
      dose('med-b', '2026-01-01', 2.5, { entry_type: 'injection' }),
      dose('med-b', '2026-01-08', 5, { entry_type: 'injection' }),
    ];
    const marks = medicationDoseMarks(entries, medications);
    expect(marks).toHaveLength(2);
    expect(marks[0]?.changes.map((c) => c.name).sort()).toEqual([
      'Medication A',
      'Medication B',
    ]);
    expect(marksNameSeveralMedications(marks)).toBe(true);
    expect(marksNameSeveralMedications(marks.slice(1))).toBe(false);
  });

  it('falls back to the logged name for a medication no longer listed', () => {
    const marks = medicationDoseMarks(
      [dose('med-x', '2026-01-01', 1, { med_name_snapshot: 'Old name' })],
      medications
    );
    expect(marks[0]?.changes[0]?.name).toBe('Old name');
  });
});

describe('medicationMarkLabel', () => {
  const [mark] = medicationDoseMarks(
    [dose('med-a', '2026-01-01', 10), dose('med-b', '2026-01-01', null)],
    medications
  );

  it('writes the dose, or the name where no dose was logged', () => {
    expect(medicationMarkLabel(mark!, false)).toBe('10 mg, Medication B');
  });

  it('puts the name before the dose when several medications are shown', () => {
    expect(medicationMarkLabel(mark!, true)).toBe(
      'Medication A 10 mg, Medication B'
    );
  });
});

describe('labelsCarryNames', () => {
  it('names the medication only for several medications on a wide plot', () => {
    expect(labelsCarryNames(true, 830)).toBe(true);
    expect(labelsCarryNames(true, 130)).toBe(false);
    expect(labelsCarryNames(true, 330)).toBe(false);
    expect(labelsCarryNames(false, 830)).toBe(false);
  });
});

describe('layoutMarkLabels', () => {
  const area = { x: 0, width: 300 };

  it('keeps every mark and drops the older of two colliding labels', () => {
    const laidOut = layoutMarkLabels(
      [
        { x: 100, label: '10 mg' },
        { x: 110, label: '20 mg' },
        { x: 250, label: '30 mg' },
      ],
      area,
      labelWidth
    );
    expect(laidOut).toHaveLength(3);
    expect(laidOut.map((m) => m.showLabel)).toEqual([false, true, true]);
  });

  it('keeps a label near the right edge inside the chart', () => {
    const [mark] = layoutMarkLabels(
      [{ x: 298, label: '10 mg' }],
      area,
      labelWidth
    );
    expect(mark?.showLabel).toBe(true);
    expect(mark!.labelX).toBeLessThan(298);
  });
});
