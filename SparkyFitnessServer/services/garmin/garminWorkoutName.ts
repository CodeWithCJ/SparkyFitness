/** The Garmin service cuts a workout's name to this length when it sends it. */
const GARMIN_NAME_LENGTH = 80;

export function garminWorkoutName(
  programName: string | null,
  week: number,
  day: number,
  title: string | null,
  programId?: string | null
): string {
  const base =
    programName?.trim() || (programId ? `Sparky ${programId}` : 'Sparky run');
  const where = `W${week + 1}D${day + 1}`;
  return title ? `${base} ${where}: ${title}` : `${base} ${where}`;
}

/**
 * True when a Garmin activity was recorded from the sent workout `name`.
 * Garmin names such an activity after its workout, puts the place in front of
 * an outdoor one ("Springfield - Sparky run W9D3") and can number a copy at the
 * end ("Sparky run W9D3.1").
 */
export function isActivityOfWorkout(
  activityName: string,
  name: string
): boolean {
  const sent = Array.from(name).slice(0, GARMIN_NAME_LENGTH).join('').trim();
  const recorded = activityName.trim();
  const uncopied = recorded.replace(/\.\d+$/, '');
  return [recorded, uncopied].some(
    (candidate) => candidate === sent || candidate.endsWith(` - ${sent}`)
  );
}
