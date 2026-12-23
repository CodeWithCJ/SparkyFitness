import type { MedicationDetail, MedicationEntry } from '@workspace/shared';
import { buildMedicationWidgetSnapshot } from '../../src/services/medicationWidgetSnapshot';

const medication = (
  schedules: Record<string, unknown>[] = [
    { id: 'sched-1', schedule_type_id: 'daily', time_of_day: '08:00:00' },
  ]
): MedicationDetail =>
  ({
    id: 'med-1',
    user_id: 'user-1',
    name: 'Metformin',
    display_name: null,
    type_id: 'tablet',
    is_active: true,
    schedules,
  }) as unknown as MedicationDetail;

const entry = (date: string, status: string): MedicationEntry =>
  ({
    id: 'entry-1',
    medication_id: 'med-1',
    schedule_id: 'sched-1',
    entry_date: date,
    status,
  }) as unknown as MedicationEntry;

const build = (
  overrides: Partial<Parameters<typeof buildMedicationWidgetSnapshot>[0]> = {}
) =>
  buildMedicationWidgetSnapshot({
    featureState: 'on',
    medications: [medication()],
    entries: [],
    today: '2026-12-31',
    timezone: 'UTC',
    hideNames: false,
    serverId: 'server-1',
    ...overrides,
  });

describe('buildMedicationWidgetSnapshot', () => {
  it('writes nothing until the switch, medicines and entries are known', () => {
    expect(build({ featureState: 'unknown' })).toBeNull();
    expect(build({ medications: undefined })).toBeNull();
    expect(build({ entries: undefined })).toBeNull();
  });

  it('holds no doses while Medications is turned off', () => {
    expect(build({ featureState: 'off' })).toMatchObject({
      state: 'off',
      days: [],
    });
  });

  it('holds three days across a year end, each with its own status', () => {
    const snapshot = build({ entries: [entry('2026-12-31', 'taken')] });
    expect(snapshot).toMatchObject({ serverId: 'server-1', userId: 'user-1' });
    expect(snapshot?.days.map((day) => day.date)).toEqual([
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
    expect(snapshot?.days.map((day) => day.doses[0].status)).toEqual([
      'taken',
      'pending',
      'pending',
    ]);
    expect(snapshot?.days[0].doses[0]).toMatchObject({
      medicationId: 'med-1',
      scheduleId: 'sched-1',
      name: 'Metformin',
      time: '08:00',
    });
  });

  it('leaves names and doses out while names are hidden', () => {
    const snapshot = build({ hideNames: true });
    expect(snapshot?.days[0].doses[0]).toMatchObject({ name: '', detail: '' });
    expect(JSON.stringify(snapshot)).not.toContain('Metformin');
  });

  it('leaves as-needed medicines out', () => {
    const snapshot = build({
      medications: [medication([{ id: 'prn', schedule_type_id: 'prn' }])],
    });
    expect(snapshot?.days[0].doses).toEqual([]);
  });
});
