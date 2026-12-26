/**
 * Google Fit numeric activityType codes mapped to human-readable
 * exercise names and SparkyFitness exercise categories.
 * Based on Google Fit FitnessActivities integer constants.
 */
export interface GoogleFitActivitySpec {
  name: string;
  category: 'Cardio' | 'Strength' | 'Flexibility' | 'Sports' | 'General';
}

export const GOOGLE_FIT_SLEEP_ACTIVITY_TYPES = new Set<number>([
  72, // Sleep
  109, // Light sleep
  110, // Deep sleep
  111, // REM sleep
  112, // Awake (during sleep cycle)
]);

export function isGoogleFitSleepActivityType(
  activityType: number | undefined
): boolean {
  return (
    activityType !== undefined &&
    GOOGLE_FIT_SLEEP_ACTIVITY_TYPES.has(activityType)
  );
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
    13: { name: 'Biathlon', category: 'Sports' },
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
    24: { name: 'Dancing', category: 'Cardio' },
    25: { name: 'Diving', category: 'Sports' },
    26: { name: 'Elliptical', category: 'Cardio' },
    27: { name: 'Ergometer', category: 'Cardio' },
    28: { name: 'Fencing', category: 'Sports' },
    29: { name: 'American Football', category: 'Sports' },
    30: { name: 'Australian Football', category: 'Sports' },
    31: { name: 'Soccer', category: 'Sports' },
    32: { name: 'Frisbee', category: 'Sports' },
    33: { name: 'Gardening', category: 'General' },
    34: { name: 'Golf', category: 'Sports' },
    35: { name: 'Gymnastics', category: 'Flexibility' },
    36: { name: 'Handball', category: 'Sports' },
    37: { name: 'Hiking', category: 'Cardio' },
    38: { name: 'Hockey', category: 'Sports' },
    39: { name: 'Horseback Riding', category: 'Sports' },
    40: { name: 'Housework', category: 'General' },
    41: { name: 'Ice Skating', category: 'Cardio' },
    42: { name: 'Jump Rope', category: 'Cardio' },
    43: { name: 'Kayaking', category: 'Cardio' },
    44: { name: 'Kettlebell Training', category: 'Strength' },
    45: { name: 'Kickboxing', category: 'Cardio' },
    46: { name: 'Kitesurfing', category: 'Sports' },
    47: { name: 'Martial Arts', category: 'Sports' },
    48: { name: 'Meditation', category: 'Flexibility' },
    49: { name: 'Mixed Martial Arts', category: 'Sports' },
    50: { name: 'P90X Exercises', category: 'Strength' },
    51: { name: 'Paragliding', category: 'Sports' },
    52: { name: 'Pilates', category: 'Flexibility' },
    53: { name: 'Polo', category: 'Sports' },
    54: { name: 'Racquetball', category: 'Sports' },
    55: { name: 'Rock Climbing', category: 'Strength' },
    56: { name: 'Rowing', category: 'Cardio' },
    57: { name: 'Rowing Machine', category: 'Cardio' },
    58: { name: 'Rugby', category: 'Sports' },
    59: { name: 'Jogging', category: 'Cardio' },
    60: { name: 'Running on Sand', category: 'Cardio' },
    61: { name: 'Treadmill Running', category: 'Cardio' },
    62: { name: 'Sailing', category: 'Sports' },
    63: { name: 'Scuba Diving', category: 'Sports' },
    64: { name: 'Skateboarding', category: 'Sports' },
    65: { name: 'Skating', category: 'Cardio' },
    66: { name: 'Cross Skating', category: 'Cardio' },
    67: { name: 'Inline Skating', category: 'Cardio' },
    68: { name: 'Skiing', category: 'Cardio' },
    69: { name: 'Back-Country Skiing', category: 'Cardio' },
    70: { name: 'Cross-Country Skiing', category: 'Cardio' },
    71: { name: 'Downhill Skiing', category: 'Sports' },
    72: { name: 'Sleeping', category: 'General' },
    73: { name: 'Sledding', category: 'Sports' },
    74: { name: 'Snowboarding', category: 'Sports' },
    75: { name: 'Snowmobile', category: 'Sports' },
    76: { name: 'Snowshoeing', category: 'Cardio' },
    77: { name: 'Squash', category: 'Sports' },
    78: { name: 'Stair Climbing', category: 'Cardio' },
    79: { name: 'Stair-Climbing Machine', category: 'Cardio' },
    80: { name: 'Strength Training', category: 'Strength' },
    81: { name: 'Paddleboarding', category: 'Cardio' },
    82: { name: 'Surfing', category: 'Sports' },
    83: { name: 'Swimming', category: 'Cardio' },
    84: { name: 'Pool Swimming', category: 'Cardio' },
    85: { name: 'Open Water Swimming', category: 'Cardio' },
    86: { name: 'Table Tennis', category: 'Sports' },
    87: { name: 'Team Sports', category: 'Sports' },
    88: { name: 'Tennis', category: 'Sports' },
    89: { name: 'Treadmill', category: 'Cardio' },
    90: { name: 'Volleyball', category: 'Sports' },
    91: { name: 'Beach Volleyball', category: 'Sports' },
    92: { name: 'Indoor Volleyball', category: 'Sports' },
    93: { name: 'Wakeboarding', category: 'Sports' },
    94: { name: 'Fitness Walking', category: 'Cardio' },
    95: { name: 'Nordic Walking', category: 'Cardio' },
    96: { name: 'Treadmill Walking', category: 'Cardio' },
    97: { name: 'Water Polo', category: 'Sports' },
    98: { name: 'Weightlifting', category: 'Strength' },
    99: { name: 'Wheelchair', category: 'Cardio' },
    100: { name: 'Yoga', category: 'Flexibility' },
    101: { name: 'Zumba', category: 'Cardio' },
    102: { name: 'CrossFit', category: 'Strength' },
    103: { name: 'HIIT', category: 'Cardio' },
    104: { name: 'Interval Training', category: 'Cardio' },
    105: { name: 'Stroller Walking', category: 'Cardio' },
    108: { name: 'Archery', category: 'Sports' },
    109: { name: 'Light Sleep', category: 'General' },
    110: { name: 'Deep Sleep', category: 'General' },
    111: { name: 'REM Sleep', category: 'General' },
    112: { name: 'Awake (Sleep)', category: 'General' },
    113: { name: 'Guided Breathing', category: 'Flexibility' },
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
