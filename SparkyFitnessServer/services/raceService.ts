import {
  addDays,
  runFitsRaceDistance,
  todayInZone,
  type CreateRaceBody,
  type ListRacesResponse,
  type Race,
  type RaceResultPrompt,
  type UpdateRaceBody,
} from '@workspace/shared';
import {
  clearCountdownWith,
  getCountdownDayWith,
  getRaceWith,
  getRunsOn,
  insertRaceWith,
  listRaces,
  ownsExerciseEntryWith,
  ownsRouteWith,
  setCountdownWith,
  updateRaceWith,
  withRaceTransaction,
  type StoredRace,
} from '../models/raceRepository.js';
import type { Client } from '../models/runProgramRepository.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

export class InvalidRaceError extends Error {}
export class RaceNotFoundError extends Error {
  constructor() {
    super('Race not found.');
  }
}

/** After this long, a race with no result is no longer asked about. */
const PROMPT_DAYS = 14;

const today = async (userId: string) =>
  todayInZone(await loadUserTimezone(userId));

const toRace = ({ result_prompted: _, ...race }: StoredRace): Race => race;

async function resultPrompt(
  userId: string,
  races: StoredRace[],
  day: string,
  authenticatedUserId?: string
): Promise<RaceResultPrompt | null> {
  const since = addDays(day, -PROMPT_DAYS);
  // Newest first, so this is the latest race still waiting for its result.
  const race = races.find(
    (item) =>
      item.race_date < day &&
      item.race_date >= since &&
      item.official_seconds === null &&
      !item.result_prompted
  );
  if (!race) return null;
  const run = race.run
    ? race.run
    : ((await getRunsOn(userId, race.race_date, authenticatedUserId)).find(
        (item) =>
          item.distance_km !== null &&
          runFitsRaceDistance(item.distance_km, race.distance_km)
      ) ?? null);
  return { race_id: race.id, run };
}

export async function getRaceLog(
  userId: string,
  authenticatedUserId?: string
): Promise<ListRacesResponse> {
  const [day, races] = await Promise.all([
    today(userId),
    listRaces(userId, authenticatedUserId),
  ]);
  return {
    today: day,
    races: races.map(toRace),
    result_prompt: await resultPrompt(userId, races, day, authenticatedUserId),
  };
}

/** Rules that need today, or the race as it will be once saved. */
async function checkRace(
  client: Client,
  userId: string,
  race: {
    race_date: string;
    official_seconds?: number | null;
    exercise_entry_id?: string | null;
    pacing_route_id?: string | null;
  },
  day: string,
  countdown: boolean | undefined
): Promise<void> {
  if (race.official_seconds && race.race_date > day) {
    throw new InvalidRaceError('A race still to come has no result.');
  }
  if (countdown && race.race_date < day) {
    throw new InvalidRaceError('A past race cannot be counted down to.');
  }
  if (
    race.exercise_entry_id &&
    !(await ownsExerciseEntryWith(client, userId, race.exercise_entry_id))
  ) {
    throw new InvalidRaceError('That run is not in your diary.');
  }
  if (
    race.pacing_route_id &&
    !(await ownsRouteWith(client, userId, race.pacing_route_id))
  ) {
    throw new InvalidRaceError('That route is not one of yours.');
  }
}

export async function createRace(
  userId: string,
  body: CreateRaceBody,
  authenticatedUserId?: string
): Promise<Race> {
  const day = await today(userId);
  const { countdown, ...values } = body;
  return withRaceTransaction(userId, authenticatedUserId, async (client) => {
    await checkRace(client, userId, values, day, countdown);
    const id = await insertRaceWith(client, userId, values);
    const counted = await getCountdownDayWith(client, userId);
    const wanted =
      countdown ??
      (values.race_date >= day && (counted === null || counted < day));
    if (wanted) await setCountdownWith(client, userId, id);
    return toRace((await getRaceWith(client, userId, id))!);
  });
}

export async function updateRace(
  userId: string,
  raceId: string,
  body: UpdateRaceBody,
  authenticatedUserId?: string
): Promise<Race> {
  const day = await today(userId);
  const { countdown, ...values } = body;
  return withRaceTransaction(userId, authenticatedUserId, async (client) => {
    const stored = await getRaceWith(client, userId, raceId);
    if (!stored) throw new RaceNotFoundError();
    await checkRace(
      client,
      userId,
      {
        race_date: values.race_date ?? stored.race_date,
        official_seconds:
          values.official_seconds === undefined
            ? stored.official_seconds
            : values.official_seconds,
        exercise_entry_id: values.exercise_entry_id,
        pacing_route_id: values.pacing_route_id,
      },
      day,
      countdown
    );
    await updateRaceWith(client, userId, raceId, values);
    if (countdown === true) await setCountdownWith(client, userId, raceId);
    if (countdown === false) await clearCountdownWith(client, userId, raceId);
    return toRace((await getRaceWith(client, userId, raceId))!);
  });
}
