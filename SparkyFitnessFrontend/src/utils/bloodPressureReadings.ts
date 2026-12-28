import {
  instantHourMinute,
  instantToDay,
  type TimedBloodPressureReading,
  type VitalsEntries,
} from '@workspace/shared';

export interface LoggedBloodPressure extends TimedBloodPressureReading {
  id: string;
  at: number;
  pulse: number | null;
  arm: string | null;
  bodyPosition: string | null;
  note: string | null;
  manual: boolean;
}

/** The blood pressure readings among vitals rows (both numbers set), oldest first. */
export function timedBloodPressureReadings(
  vitals: readonly VitalsEntries[],
  timezone: string
): LoggedBloodPressure[] {
  const rows: LoggedBloodPressure[] = [];
  for (const row of vitals) {
    const systolic =
      row.systolic_mmhg === null ? NaN : Number(row.systolic_mmhg);
    const diastolic =
      row.diastolic_mmhg === null ? NaN : Number(row.diastolic_mmhg);
    if (!Number.isFinite(systolic) || !Number.isFinite(diastolic)) continue;
    const at = new Date(row.timestamp).getTime();
    rows.push({
      id: row.id,
      at,
      date: instantToDay(at, timezone),
      hour: instantHourMinute(at, timezone).hour,
      systolic,
      diastolic,
      pulse:
        row.pulse_bpm === null || row.pulse_bpm === undefined
          ? null
          : Number(row.pulse_bpm),
      arm: row.arm ?? null,
      bodyPosition: row.body_position ?? null,
      note: row.note ?? null,
      manual: row.source_provider === 'manual',
    });
  }
  return rows.sort((a, b) => a.at - b.at);
}
