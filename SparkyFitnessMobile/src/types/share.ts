import type {
  AchievementBadge,
  AchievementsOverview,
  PresetSessionResponse,
  YearInReviewResponse,
  IndividualSessionResponse,
} from '@workspace/shared';
import type { SocialShareSource } from './social';

export interface SharePhotoSide {
  id: string;
  date: string;
  weightKg?: number | null;
}

/** What the share screen is asked to make a card of. */
export type ShareRequest =
  | { kind: 'strength'; session: PresetSessionResponse }
  | { kind: 'exercise'; entry: IndividualSessionResponse }
  | {
      kind: 'meal';
      social: SocialShareSource;
      name: string;
      subtitle: string;
      nutrition: {
        calories?: number;
        protein?: number;
        carbs?: number;
        fat?: number;
      };
      items: { name: string; amount: string }[];
    }
  | { kind: 'day'; date: string }
  | { kind: 'week' }
  | { kind: 'streak' }
  | { kind: 'cycle' }
  | { kind: 'progress' }
  | {
      kind: 'pr';
      record: {
        exerciseName: string;
        weightKg: number;
        reps: number;
        estimatedOneRMKg: number;
        achievedAt: string;
      };
    }
  | { kind: 'photos'; before: SharePhotoSide; after: SharePhotoSide }
  /** An earned badge, or the level the person is on. */
  | {
      kind: 'award';
      award: AchievementBadge | 'level';
      overview: AchievementsOverview;
    }
  | { kind: 'year'; data: YearInReviewResponse };
