import {
  addDays,
  dayOfWeek,
  type CompletedItem,
  type PlannedItem,
} from '@workspace/shared';

/** Local fixtures used by the training card previews. */
export function sampleTraining(start: string, end: string) {
  const planned: PlannedItem[] = [];
  const completed: CompletedItem[] = [];
  for (let day = start, index = 0; day <= end; day = addDays(day, 1), index++) {
    const weekday = dayOfWeek(day);
    if (weekday === 0 || weekday === 4) continue;
    const sport = weekday % 2 === 0 ? 'running' : 'strength';
    const id = `sample-plan-${day}`;
    const minutes = 27 + ((index * 7) % 29);
    const status =
      weekday === 6 ? 'upcoming' : index % 5 === 0 ? 'partial' : 'done';
    const entryId = `sample-session-${day}`;
    planned.push({
      id,
      day,
      sport,
      status,
      source: 'workoutPlan',
      label: null,
      programId: null,
      workoutNumber: null,
      plannedMinutes: 45,
      plannedLoad: 45,
      completedMinutes: status === 'upcoming' ? 0 : minutes,
      completedLoad: status === 'upcoming' ? 0 : minutes,
      entryIds: status === 'upcoming' ? [] : [entryId],
    });
    if (status !== 'upcoming') {
      completed.push({
        id: entryId,
        day,
        sport,
        minutes,
        name: null,
        distanceKm: null,
        avgHeartRate: null,
        load: minutes,
        loadBasis: 'estimated',
        plannedItemId: id,
      });
    }
  }
  return { planned, completed };
}
