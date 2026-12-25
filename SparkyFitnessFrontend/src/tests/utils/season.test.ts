import {
  isYearInReviewPromoted,
  seasonForDay,
  yearInReviewResponseSchema,
  yearInReviewSlides,
  yearInReviewYear,
} from '@workspace/shared';

describe('seasonal days', () => {
  it.each([
    ['2026-12-23', null],
    ['2026-12-24', 'christmas'],
    ['2026-12-26', 'christmas'],
    ['2026-12-27', null],
    ['2026-12-30', null],
    ['2026-12-31', 'newYear'],
    ['2027-01-02', 'newYear'],
    ['2027-01-03', null],
  ])('%s is %s', (day, season) => {
    expect(seasonForDay(day)).toBe(season);
  });

  it.each([
    ['2026-12-25', false, 2026],
    ['2026-12-26', true, 2026],
    ['2027-01-15', true, 2026],
    ['2027-01-16', false, 2026],
    ['2027-02-01', false, 2027],
  ])('%s: promoted %s, year %i', (day, promoted, year) => {
    expect(isYearInReviewPromoted(day)).toBe(promoted);
    expect(yearInReviewYear(day)).toBe(year);
  });

  it('has no slide for a section with nothing logged', () => {
    const data = yearInReviewResponseSchema.parse({
      year: 2026,
      workouts: null,
      consistency: null,
      topExercises: null,
      food: { daysLogged: 3, topFoods: [] },
      stepsAndSleep: null,
    });
    expect(yearInReviewSlides(data)).toEqual(['food', 'summary']);
  });
});
