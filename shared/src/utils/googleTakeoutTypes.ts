/**
 * Google Fit numeric activityType codes (0..111) mapped to human-readable
 * exercise names and SparkyFitness exercise categories.
 */
export interface GoogleFitActivitySpec {
  name: string;
  category: 'Cardio' | 'Strength' | 'Flexibility' | 'Sports' | 'General';
}

export const GOOGLE_FIT_ACTIVITY_TYPES: Record<number, GoogleFitActivitySpec> =
  {
    1: { name: 'Cycling', category: 'Cardio' },
    7: { name: 'Walking', category: 'Cardio' },
    8: { name: 'Running', category: 'Cardio' },
    9: { name: 'Aerobics', category: 'Cardio' },
    10: { name: 'Badminton', category: 'Sports' },
    11: { name: 'Baseball', category: 'Sports' },
    12: { name: 'Basketball', category: 'Sports' },
    14: { name: 'Hand Cycling', category: 'Cardio' },
    15: { name: 'Mountain Biking', category: 'Cardio' },
    16: { name: 'Road Cycling', category: 'Cardio' },
    17: { name: 'Spinning', category: 'Cardio' },
    18: { name: 'Stationary Cycling', category: 'Cardio' },
    19: { name: 'Utility Biking', category: 'Cardio' },
    20: { name: 'Boxing', category: 'Sports' },
    21: { name: 'Calisthenics', category: 'Strength' },
    22: { name: 'Circuit Training', category: 'Strength' },
    23: { name: 'Cricket', category: 'Sports' },
    24: { name: 'Cross Training', category: 'Strength' },
    26: { name: 'Dancing', category: 'Cardio' },
    28: { name: 'Elliptical', category: 'Cardio' },
    29: { name: 'Ergometer', category: 'Cardio' },
    30: { name: 'Fencing', category: 'Sports' },
    31: { name: 'American Football', category: 'Sports' },
    33: { name: 'Soccer', category: 'Sports' },
    36: { name: 'Golf', category: 'Sports' },
    37: { name: 'Gymnastics', category: 'Flexibility' },
    39: { name: 'Hiking', category: 'Cardio' },
    40: { name: 'Hockey', category: 'Sports' },
    43: { name: 'Ice Skating', category: 'Cardio' },
    45: { name: 'Jump Rope', category: 'Cardio' },
    46: { name: 'Kayaking', category: 'Cardio' },
    47: { name: 'Kettlebell Training', category: 'Strength' },
    48: { name: 'Kickboxing', category: 'Cardio' },
    50: { name: 'Martial Arts', category: 'Sports' },
    51: { name: 'Meditation', category: 'Flexibility' },
    52: { name: 'Mixed Martial Arts', category: 'Sports' },
    55: { name: 'Pilates', category: 'Flexibility' },
    58: { name: 'Rock Climbing', category: 'Strength' },
    59: { name: 'Rowing', category: 'Cardio' },
    60: { name: 'Rowing Machine', category: 'Cardio' },
    61: { name: 'Rugby', category: 'Sports' },
    62: { name: 'Jogging', category: 'Cardio' },
    64: { name: 'Treadmill Running', category: 'Cardio' },
    67: { name: 'Skateboarding', category: 'Sports' },
    68: { name: 'Skating', category: 'Cardio' },
    71: { name: 'Skiing', category: 'Cardio' },
    73: { name: 'Cross-Country Skiing', category: 'Cardio' },
    74: { name: 'Downhill Skiing', category: 'Sports' },
    78: { name: 'Sleeping', category: 'General' },
    83: { name: 'Snowboarding', category: 'Sports' },
    85: { name: 'Snowshoeing', category: 'Cardio' },
    86: { name: 'Squash', category: 'Sports' },
    87: { name: 'Stair Climbing', category: 'Cardio' },
    88: { name: 'Stair Climber', category: 'Cardio' },
    89: { name: 'Paddleboarding', category: 'Cardio' },
    90: { name: 'Strength Training', category: 'Strength' },
    91: { name: 'Surfing', category: 'Sports' },
    92: { name: 'Open Water Swimming', category: 'Cardio' },
    93: { name: 'Pool Swimming', category: 'Cardio' },
    94: { name: 'Table Tennis', category: 'Sports' },
    96: { name: 'Tennis', category: 'Sports' },
    97: { name: 'Treadmill', category: 'Cardio' },
    98: { name: 'Volleyball', category: 'Sports' },
    102: { name: 'Fitness Walking', category: 'Cardio' },
    103: { name: 'Nordic Walking', category: 'Cardio' },
    104: { name: 'Treadmill Walking', category: 'Cardio' },
    106: { name: 'Weightlifting', category: 'Strength' },
    107: { name: 'Wheelchair', category: 'Cardio' },
    109: { name: 'Yoga', category: 'Flexibility' },
    110: { name: 'Zumba', category: 'Cardio' },
  };

export function resolveGoogleFitActivity(
  activityType: number | undefined,
  fallbackName?: string
): GoogleFitActivitySpec {
  if (activityType !== undefined && GOOGLE_FIT_ACTIVITY_TYPES[activityType]) {
    return GOOGLE_FIT_ACTIVITY_TYPES[activityType];
  }
  const cleanName = fallbackName?.trim();
  return {
    name: cleanName || 'Google Fit Workout',
    category: 'General',
  };
}
