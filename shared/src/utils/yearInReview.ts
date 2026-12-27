/** Which Year in Review slides a year has, in order, for both apps. */
import type { YearInReviewResponse } from '../schemas/api/YearInReview.api.zod.ts';

export const YEAR_IN_REVIEW_SLIDES = [
  'workouts',
  'consistency',
  'favourites',
  'food',
  'stepsAndSleep',
  'summary',
] as const;
export type YearInReviewSlide = (typeof YEAR_IN_REVIEW_SLIDES)[number];

/** A section with nothing logged has no slide. */
export function yearInReviewSlides(
  data: YearInReviewResponse
): YearInReviewSlide[] {
  const present: Record<YearInReviewSlide, boolean> = {
    workouts: data.workouts !== null,
    consistency: data.consistency !== null,
    favourites: data.topExercises !== null,
    food: data.food !== null,
    stepsAndSleep: data.stepsAndSleep !== null,
    summary: false,
  };
  // The closing slide gathers the headline numbers, when there are any.
  present.summary = Object.values(present).some(Boolean);
  return YEAR_IN_REVIEW_SLIDES.filter((slide) => present[slide]);
}

/** The colour each slide is tinted with, in both apps. */
export const YEAR_IN_REVIEW_COLORS: Record<YearInReviewSlide, string> = {
  workouts: '#22a565',
  consistency: '#d98a0b',
  favourites: '#5b7cf7',
  food: '#4a63f5',
  stepsAndSleep: '#3f8fb5',
  summary: '#8b5cf6',
};
