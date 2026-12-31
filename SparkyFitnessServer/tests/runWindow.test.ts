import { describe, expect, it } from 'vitest';
import {
  chooseRunWindow,
  isDarkAt,
  sunTimes,
  type RunWindowInput,
  type WeatherConditionsHour,
} from '@workspace/shared';

const HOUSTON = { lat: 29.76, lon: -95.37 };
const TROMSO = { lat: 69.65, lon: 18.96 };
const DAY = '2026-07-15';

/** A UTC hour of the day, mild and dry unless said otherwise. */
const hour = (
  h: number,
  over: Partial<WeatherConditionsHour> = {}
): WeatherConditionsHour => ({
  time: `${DAY}T${String(h).padStart(2, '0')}:00:00.000Z`,
  temperatureCelsius: 12,
  dewPointCelsius: 5,
  humidityPercent: 60,
  windSpeedMps: 2,
  precipitationProbability: 5,
  weatherCode: 1,
  ...over,
});

const hot = { temperatureCelsius: 33, dewPointCelsius: 23 };

const choose = (
  hours: WeatherConditionsHour[],
  over: Partial<RunWindowInput> = {}
) =>
  chooseRunWindow({
    hours,
    place: { lat: 51.5, lon: 0 },
    day: DAY,
    now: new Date(`${DAY}T00:00:00Z`),
    localClock: (at) => ({
      day: at.toISOString().slice(0, 10),
      hour: at.getUTCHours(),
    }),
    earliestHour: 5,
    latestHour: 21,
    avoidDark: false,
    workoutMinutes: 30,
    ...over,
  });

describe('chooseRunWindow', () => {
  it('picks a cool evening over a hot afternoon', () => {
    const window = choose([
      hour(14, hot),
      hour(15, hot),
      hour(16, hot),
      hour(19),
    ]);
    expect(window).toMatchObject({
      kind: 'best',
      start: `${DAY}T19:00:00.000Z`,
      end: `${DAY}T20:00:00.000Z`,
      rain: 'dry',
    });
  });

  it('does not call a mild summer day hot', () => {
    const mild = { temperatureCelsius: 19, dewPointCelsius: 13 };
    const window = choose([hour(10, mild), hour(11, mild), hour(12, mild)]);
    expect(window).not.toBeNull();
    expect(window?.kind).not.toBe('leastBad');
  });

  it('does not say any time is fine on a warm, humid day', () => {
    const humid = { temperatureCelsius: 29, dewPointCelsius: 18 };
    const window = choose([hour(10, humid), hour(11, humid), hour(12, humid)]);
    expect(window).not.toBeNull();
    expect(window?.kind).not.toBe('anyTime');
  });

  it('blames the rain, not the heat, on a mild rainy day', () => {
    const wet = {
      temperatureCelsius: 22,
      dewPointCelsius: 18,
      precipitationProbability: 90,
      weatherCode: 61,
    };
    const window = choose([hour(10, wet), hour(11, wet), hour(12, wet)]);
    expect(window).toMatchObject({ kind: 'leastBad', issue: 'rain' });
  });

  it('does not say all day when only one hour is ruled out by heat', () => {
    const humid = { temperatureCelsius: 29, dewPointCelsius: 18 };
    const wet = {
      temperatureCelsius: 22,
      dewPointCelsius: 18,
      precipitationProbability: 90,
      weatherCode: 61,
    };
    const window = choose([hour(10, humid), hour(11, wet)]);
    expect(window).toMatchObject({ kind: 'leastBad', allDay: false });
  });

  it('never picks a cool hour with a thunderstorm', () => {
    const window = choose([hour(7, { weatherCode: 95 }), hour(14, hot)]);
    expect(window).toMatchObject({
      kind: 'leastBad',
      issue: 'heat',
      start: `${DAY}T14:00:00.000Z`,
    });
    expect(window?.hours).toHaveLength(1);
    expect(choose([hour(7, { weatherCode: 95 })])).toBeNull();
  });

  it('says any time when three hours are equal', () => {
    expect(choose([hour(8), hour(9), hour(10)])?.kind).toBe('anyTime');
  });

  it('does not say any time when a storm took an hour out', () => {
    expect(
      choose([hour(8), hour(9), hour(10), hour(11, { weatherCode: 96 })])?.kind
    ).toBe('best');
  });

  it('never gives a two-hour run a one-hour window', () => {
    const window = choose(
      [hour(7), hour(9, hot), hour(10, hot), hour(12, hot)],
      { workoutMinutes: 120 }
    );
    expect(window).toMatchObject({
      start: `${DAY}T09:00:00.000Z`,
      end: `${DAY}T11:00:00.000Z`,
    });
    expect(choose([hour(7), hour(9)], { workoutMinutes: 120 })).toBeNull();
  });

  it('keeps to the person’s hours and skips hours already begun', () => {
    const hours = [hour(4), hour(8), hour(12, hot), hour(21)];
    expect(
      choose(hours, { now: new Date(`${DAY}T08:10:00Z`) })?.hours.map(
        (h) => h.time
      )
    ).toEqual([`${DAY}T12:00:00.000Z`]);
  });

  it('reports rain as likely, not certain, and names it as the trouble', () => {
    const window = choose([
      hour(8, { precipitationProbability: 80 }),
      hour(9, { precipitationProbability: 90 }),
    ]);
    expect(window).toMatchObject({
      kind: 'leastBad',
      issue: 'rain',
      allDay: true,
      rain: 'likely',
    });
  });

  it('flags heat beyond any pace target', () => {
    expect(
      choose([hour(8, { temperatureCelsius: 42, dewPointCelsius: 27 })])
    ).toMatchObject({ kind: 'leastBad', tooHot: true });
  });

  it('works when the provider leaves out wind and rain', () => {
    const bare = {
      windSpeedMps: undefined,
      precipitationProbability: undefined,
      weatherCode: null,
    };
    expect(
      choose([hour(8, bare), hour(14, { ...bare, ...hot })])
    ).toMatchObject({ kind: 'best', rain: null });
  });

  it('avoids the dark when asked, unless there is no light', () => {
    const hours = [hour(5), hour(12, { temperatureCelsius: 20 })];
    const winter = {
      day: '2026-12-21',
      now: new Date('2026-12-21T00:00:00Z'),
      avoidDark: true,
    };
    const inWinter = hours.map((h) => ({
      ...h,
      time: h.time.replace(DAY, winter.day),
    }));
    expect(choose(inWinter, winter)).toMatchObject({
      start: '2026-12-21T12:00:00.000Z',
    });
    expect(choose(inWinter.slice(0, 1), winter)?.hours[0].dark).toBe(true);
  });
});

describe('sunTimes', () => {
  const minutesFrom = (at: Date, iso: string) =>
    Math.abs(at.getTime() - Date.parse(iso)) / 60_000;

  it('finds sunrise and sunset in Houston', () => {
    const times = sunTimes('2026-12-21', HOUSTON.lat, HOUSTON.lon);
    expect(times.kind).toBe('risesAndSets');
    if (times.kind !== 'risesAndSets') return;
    // 7:13 AM and 5:28 PM Central Standard Time.
    expect(minutesFrom(times.sunrise, '2026-12-21T13:13:00Z')).toBeLessThan(3);
    expect(minutesFrom(times.sunset, '2026-12-21T23:28:00Z')).toBeLessThan(3);
  });

  it('has no sunrise in Tromsø in December, and no sunset in June', () => {
    expect(sunTimes('2026-12-21', TROMSO.lat, TROMSO.lon).kind).toBe(
      'alwaysDown'
    );
    expect(sunTimes('2026-06-21', TROMSO.lat, TROMSO.lon).kind).toBe(
      'alwaysUp'
    );
  });

  it('still has twilight around noon in the polar night', () => {
    const at = (iso: string) => isDarkAt(new Date(iso), TROMSO.lat, TROMSO.lon);
    expect(at('2026-12-21T10:45:00Z')).toBe(false);
    expect(at('2026-12-21T18:00:00Z')).toBe(true);
    expect(at('2026-06-21T23:00:00Z')).toBe(false);
  });
});
