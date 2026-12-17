/**
 * Orders sleep rows so `DISTINCT ON (entry_date)` keeps each day's main sleep
 * (#4126). A day can hold several rows (one per source, and a nap beside the
 * night), so a per-day sleep value read this way never counts a night two
 * sources recorded twice, nor a nap as the night.
 *
 * The night is found first: the day's longest record, the earlier bedtime on a
 * tie. Of the records that are that same sleep, the most detailed one wins, as
 * in the reports' `keepMostDetailedSleepEntries`
 * (`shared/src/utils/sleepSameNight.ts`): a record is the same sleep when it
 * overlaps the night for at least half of the shorter one, and it is complete
 * when it spans at least 80% of the night. Detail is compared in the same
 * order: stages recorded (deep, light, REM, awake), other measures (score,
 * HRV, resting heart rate, SpO2, respiration, stress, body battery), then
 * length. So a shorter staged watch night beats a longer
 * unstaged phone estimate of it, while a nap, staged or not, never stands in
 * for the night.
 *
 * Differences from the reports' rule, all rare: the reports also prefer finer
 * staging (more stage segments) before length, left out here because counting
 * stage rows for every night made a four-year history about six times slower;
 * overlap is measured against the longest record only (the reports also join
 * records through a chain); and stages are counted from the summary columns,
 * which are worked out from the stage events.
 *
 * `table` is how the query names `sleep_entries` (its alias, if it has one);
 * the subqueries refer to it to read the row being ordered.
 */
export function mainSleepOrderSql(table = 'sleep_entries'): string {
  const span = (t: string) =>
    `EXTRACT(EPOCH FROM (${t}.wake_time - ${t}.bedtime))`;
  const overlap = `EXTRACT(EPOCH FROM (LEAST(${table}.wake_time, night.wake_time) - GREATEST(${table}.bedtime, night.bedtime)))`;
  const sameCompleteSleep = `(SELECT ${table}.id = night.id OR (
       ${overlap} > 0
       AND ${overlap} >= 0.5 * LEAST(${span(table)}, ${span('night')})
       AND ${span(table)} >= 0.8 * ${span('night')})
     FROM sleep_entries night
     WHERE night.user_id = ${table}.user_id AND night.entry_date = ${table}.entry_date
     ORDER BY night.duration_in_seconds DESC NULLS LAST, night.bedtime ASC, night.id
     LIMIT 1)`;
  const stageKinds = ['deep', 'light', 'rem', 'awake']
    .map((kind) => `(COALESCE(${table}.${kind}_sleep_seconds, 0) > 0)::int`)
    .join(' + ');
  const measures = `num_nonnulls(${table}.sleep_score, ${table}.avg_overnight_hrv, ${table}.resting_heart_rate, ${table}.average_spo2_value, ${table}.average_respiration_value, ${table}.avg_sleep_stress, ${table}.body_battery_change)`;
  return [
    `${table}.entry_date`,
    // One key, so the night is looked up once per row: the records of that
    // night sort first, by detail (arrays compare element by element). Any
    // other record, such as a nap in a query that left the night out, has no
    // key and goes by length.
    `CASE WHEN ${sameCompleteSleep} THEN ARRAY[${stageKinds}, ${measures}] END DESC NULLS LAST`,
    `${table}.duration_in_seconds DESC NULLS LAST`,
    `${table}.bedtime ASC`,
    `${table}.id`,
  ].join(', ');
}

/** `mainSleepOrderSql()` for queries that read `sleep_entries` without an alias. */
export const MAIN_SLEEP_ORDER_SQL = mainSleepOrderSql();
