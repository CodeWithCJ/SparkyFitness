import { describe, expect, it } from 'vitest';
import {
  FEATURE_CUSTOM_CATEGORIES,
  FEATURE_KEYS,
  FEATURE_PLATFORMS,
  MAX_FEATURE_CHOICES,
  OPTIONAL_FEATURES,
  featureChoicesPatchSchema,
  featureChoicesResponseSchema,
  featureChoicesSchema,
  featureStorage,
  filterByFeature,
  hiddenFeatureCustomCategories,
  isFeatureEnabled,
  isFeatureEnabledAnywhere,
  isFeatureOffered,
  isFeatureExplicitlyOff,
  isFeatureKey,
  platformFeatureChoicesSchema,
  userPreferencesSchema,
  withoutCycleHubSymptoms,
  withoutHiddenCategories,
  type FeatureKey,
} from '@workspace/shared';

function keys(count: number, value: boolean | null = true) {
  return Object.fromEntries(
    Array.from({ length: count }, (_, index) => [`feature${index}`, value])
  );
}

describe('optional features registry', () => {
  it('lists cycle, stored in cycle_settings, then medications, lab results, immunizations, blood pressure, oral care, bowel tracking, routines, symptoms, injuries, fasting, mindfulness, AI coaches, the recipe book, the Recipes tab, seasonal effects, Achievements and Nutri-Score, chosen per app', () => {
    expect(FEATURE_KEYS).toEqual([
      'cycle',
      'medications',
      'labResults',
      'immunizations',
      'bloodPressure',
      'oralCare',
      'bowelTracking',
      'routines',
      'symptoms',
      'injuries',
      'fasting',
      'mindfulness',
      'aiCoaches',
      'recipeBook',
      'recipesTab',
      'seasonal',
      'social',
      'achievements',
      'repCounting',
      'nutriScore',
    ]);
    expect(featureStorage('nutriScore')).toBe('choices');
    expect(
      isFeatureEnabled('nutriScore', 'web', {
        choices: null,
        cycleEnabled: null,
      })
    ).toBe(false);
    expect(featureStorage('cycle')).toBe('cycleSettings');
    expect(featureStorage('medications')).toBe('choices');
    expect(featureStorage('labResults')).toBe('choices');
    expect(featureStorage('recipesTab')).toBe('choices');
    expect(featureStorage('bloodPressure')).toBe('choices');
    expect(featureStorage('oralCare')).toBe('choices');
    expect(featureStorage('symptoms')).toBe('choices');
    expect(featureStorage('fasting')).toBe('choices');
    expect(featureStorage('mindfulness')).toBe('choices');
    expect(featureStorage('routines')).toBe('choices');
  });

  it('keeps the recipe book separate from the existing mobile tab choice', () => {
    const prior = { mobile: { recipesTab: true } };
    for (const platform of FEATURE_PLATFORMS) {
      expect(isFeatureOffered('recipeBook', platform)).toBe(true);
      for (const choices of [undefined, null, prior]) {
        expect(
          isFeatureEnabled('recipeBook', platform, {
            choices,
            cycleEnabled: null,
          })
        ).toBe(true);
      }
    }
    const choices = featureChoicesSchema.parse({
      web: { recipeBook: true },
      mobile: { ...prior.mobile, recipeBook: false },
    });
    expect(featureChoicesPatchSchema.parse(choices)).toEqual(choices);
    const sources = { choices, cycleEnabled: null };
    expect(isFeatureEnabled('recipeBook', 'web', sources)).toBe(true);
    expect(isFeatureEnabled('recipeBook', 'mobile', sources)).toBe(false);
    expect(isFeatureEnabled('recipesTab', 'mobile', sources)).toBe(true);
  });

  it('keeps choices for the website and the mobile app', () => {
    expect(FEATURE_PLATFORMS).toEqual(['web', 'mobile']);
  });

  it('recognises only its own keys', () => {
    expect(isFeatureKey('cycle')).toBe(true);
    expect(isFeatureKey('labResults')).toBe(true);
    expect(isFeatureKey('medications')).toBe(true);
    expect(isFeatureKey('bloodPressure')).toBe(true);
    expect(isFeatureKey('oralCare')).toBe(true);
    expect(isFeatureKey('symptoms')).toBe(true);
    expect(isFeatureKey('fasting')).toBe(true);
    expect(isFeatureKey('mindfulness')).toBe(true);
    expect(isFeatureKey('routines')).toBe(true);
    expect(isFeatureKey('notAFeature')).toBe(false);
    // Inherited object members are not features.
    expect(isFeatureKey('toString')).toBe(false);
    expect(isFeatureKey('__proto__')).toBe(false);
  });

  it('names the reproductive categories health sync stores for cycle', () => {
    expect(FEATURE_CUSTOM_CATEGORIES.cycle).toEqual([
      'menstruation_flow',
      'menstruation_period',
      'ovulation_test',
      'cervical_mucus',
      'intermenstrual_bleeding',
    ]);
  });

  it('names the GLP-1 check-in categories for medications', () => {
    expect(FEATURE_CUSTOM_CATEGORIES.medications).toEqual([
      'GLP Hunger',
      'GLP Food Noise',
      'GLP Fullness',
      'GLP Energy',
    ]);
  });
});

describe('cycle on and off', () => {
  it.each(
    FEATURE_PLATFORMS.flatMap((platform) => [
      { platform, cycleEnabled: undefined, on: false, explicitlyOff: false },
      { platform, cycleEnabled: null, on: false, explicitlyOff: false },
      { platform, cycleEnabled: true, on: true, explicitlyOff: false },
      { platform, cycleEnabled: false, on: false, explicitlyOff: true },
    ])
  )(
    '$platform, cycle_settings.enabled $cycleEnabled: on $on, explicitly off $explicitlyOff',
    ({ platform, cycleEnabled, on, explicitlyOff }) => {
      const sources = { choices: {}, cycleEnabled };
      expect(isFeatureEnabled('cycle', platform, sources)).toBe(on);
      expect(isFeatureExplicitlyOff('cycle', platform, sources)).toBe(
        explicitlyOff
      );
      expect(isFeatureEnabledAnywhere('cycle', sources)).toBe(on);
    }
  );

  it('never reads cycle from feature_choices', () => {
    const sources = {
      choices: { web: { cycle: true }, mobile: { cycle: true } },
      cycleEnabled: false,
    };
    expect(isFeatureEnabled('cycle', 'web', sources)).toBe(false);
    expect(isFeatureEnabledAnywhere('cycle', sources)).toBe(false);
    expect(
      isFeatureExplicitlyOff('cycle', 'mobile', {
        choices: { mobile: { cycle: false } },
        cycleEnabled: null,
      })
    ).toBe(false);
  });
});

describe('lab results on and off', () => {
  it.each(FEATURE_PLATFORMS)('is on by default (%s)', (platform) => {
    for (const choices of [undefined, null, {}, { web: {}, mobile: {} }]) {
      expect(
        isFeatureEnabled('labResults', platform, {
          choices,
          cycleEnabled: undefined,
        })
      ).toBe(true);
      expect(
        isFeatureExplicitlyOff('labResults', platform, {
          choices,
          cycleEnabled: undefined,
        })
      ).toBe(false);
    }
  });

  it('is turned off in one app only', () => {
    const sources = {
      choices: { mobile: { labResults: false } },
      cycleEnabled: undefined,
    };
    expect(isFeatureEnabled('labResults', 'mobile', sources)).toBe(false);
    expect(isFeatureExplicitlyOff('labResults', 'mobile', sources)).toBe(true);
    expect(isFeatureEnabled('labResults', 'web', sources)).toBe(true);
    expect(isFeatureEnabledAnywhere('labResults', sources)).toBe(true);
  });

  it('never reads lab results from cycle_settings', () => {
    expect(
      isFeatureEnabled('labResults', 'web', {
        choices: undefined,
        cycleEnabled: false,
      })
    ).toBe(true);
  });
});

describe('medications on and off', () => {
  it.each(FEATURE_PLATFORMS)('is on by default (%s)', (platform) => {
    for (const choices of [undefined, null, {}, { web: {}, mobile: {} }]) {
      expect(
        isFeatureEnabled('medications', platform, {
          choices,
          cycleEnabled: undefined,
        })
      ).toBe(true);
      expect(
        isFeatureExplicitlyOff('medications', platform, {
          choices,
          cycleEnabled: undefined,
        })
      ).toBe(false);
    }
  });

  it('is turned off in one app only', () => {
    const sources = {
      choices: { web: { medications: false } },
      cycleEnabled: undefined,
    };
    expect(isFeatureEnabled('medications', 'web', sources)).toBe(false);
    expect(isFeatureExplicitlyOff('medications', 'web', sources)).toBe(true);
    expect(isFeatureEnabled('medications', 'mobile', sources)).toBe(true);
    expect(isFeatureEnabledAnywhere('medications', sources)).toBe(true);
  });

  it('is off everywhere only when both apps turned it off', () => {
    expect(
      isFeatureEnabledAnywhere('medications', {
        choices: {
          web: { medications: false },
          mobile: { medications: false },
        },
        cycleEnabled: undefined,
      })
    ).toBe(false);
  });
});

describe('oral care on and off', () => {
  it.each(FEATURE_PLATFORMS)('is on by default (%s)', (platform) => {
    for (const choices of [undefined, null, {}, { web: {}, mobile: {} }]) {
      expect(
        isFeatureEnabled('oralCare', platform, {
          choices,
          cycleEnabled: undefined,
        })
      ).toBe(true);
      expect(
        isFeatureExplicitlyOff('oralCare', platform, {
          choices,
          cycleEnabled: undefined,
        })
      ).toBe(false);
    }
  });

  it('is turned off in one app only', () => {
    const sources = {
      choices: { mobile: { oralCare: false } },
      cycleEnabled: undefined,
    };
    expect(isFeatureEnabled('oralCare', 'mobile', sources)).toBe(false);
    expect(isFeatureExplicitlyOff('oralCare', 'mobile', sources)).toBe(true);
    expect(isFeatureEnabled('oralCare', 'web', sources)).toBe(true);
    expect(isFeatureEnabledAnywhere('oralCare', sources)).toBe(true);
  });

  it('owns no custom measurement categories', () => {
    expect(FEATURE_CUSTOM_CATEGORIES.oralCare).toBeUndefined();
  });
});

describe('fasting on and off', () => {
  it('sits in the Nutrition group, on by default, stored in feature_choices', () => {
    expect(OPTIONAL_FEATURES.fasting).toMatchObject({
      group: 'nutrition',
      defaultEnabled: true,
      storage: 'choices',
    });
    expect(isFeatureOffered('fasting', 'web')).toBe(true);
    expect(isFeatureOffered('fasting', 'mobile')).toBe(true);
  });

  it.each(FEATURE_PLATFORMS)('is on by default (%s)', (platform) => {
    for (const choices of [undefined, null, {}, { web: {}, mobile: {} }]) {
      expect(
        isFeatureEnabled('fasting', platform, {
          choices,
          cycleEnabled: undefined,
        })
      ).toBe(true);
      expect(
        isFeatureExplicitlyOff('fasting', platform, {
          choices,
          cycleEnabled: undefined,
        })
      ).toBe(false);
    }
  });

  it('is turned off in one app only', () => {
    const sources = {
      choices: { web: { fasting: false } },
      cycleEnabled: undefined,
    };
    expect(isFeatureEnabled('fasting', 'web', sources)).toBe(false);
    expect(isFeatureExplicitlyOff('fasting', 'web', sources)).toBe(true);
    expect(isFeatureEnabled('fasting', 'mobile', sources)).toBe(true);
    expect(isFeatureEnabledAnywhere('fasting', sources)).toBe(true);
    expect(
      isFeatureEnabledAnywhere('fasting', {
        choices: { web: { fasting: false }, mobile: { fasting: false } },
        cycleEnabled: undefined,
      })
    ).toBe(false);
  });

  it('owns no custom measurement categories', () => {
    expect(FEATURE_CUSTOM_CATEGORIES.fasting).toBeUndefined();
  });
});

describe('mindfulness on and off', () => {
  it('sits in the Wellbeing group, stored in feature_choices', () => {
    expect(OPTIONAL_FEATURES.mindfulness).toMatchObject({
      group: 'wellbeing',
      defaultEnabled: true,
      storage: 'choices',
    });
  });

  it.each(FEATURE_PLATFORMS)('is on by default (%s)', (platform) => {
    for (const choices of [undefined, null, {}, { web: {}, mobile: {} }]) {
      expect(
        isFeatureEnabled('mindfulness', platform, {
          choices,
          cycleEnabled: undefined,
        })
      ).toBe(true);
      expect(
        isFeatureExplicitlyOff('mindfulness', platform, {
          choices,
          cycleEnabled: undefined,
        })
      ).toBe(false);
    }
  });

  it('is turned off in one app only', () => {
    const sources = {
      choices: { web: { mindfulness: false } },
      cycleEnabled: undefined,
    };
    expect(isFeatureEnabled('mindfulness', 'web', sources)).toBe(false);
    expect(isFeatureExplicitlyOff('mindfulness', 'web', sources)).toBe(true);
    expect(isFeatureEnabled('mindfulness', 'mobile', sources)).toBe(true);
    expect(isFeatureEnabledAnywhere('mindfulness', sources)).toBe(true);
  });

  it('owns no custom measurement categories', () => {
    expect(FEATURE_CUSTOM_CATEGORIES.mindfulness).toBeUndefined();
  });
});

describe('symptoms on and off', () => {
  it('sits in the Health group, on by default, stored in feature_choices, on both platforms', () => {
    expect(OPTIONAL_FEATURES.symptoms).toMatchObject({
      group: 'health',
      defaultEnabled: true,
      storage: 'choices',
    });
    expect(isFeatureOffered('symptoms', 'web')).toBe(true);
    expect(isFeatureOffered('symptoms', 'mobile')).toBe(true);
  });

  it.each(FEATURE_PLATFORMS)('is on by default (%s)', (platform) => {
    for (const choices of [undefined, null, {}, { web: {}, mobile: {} }]) {
      expect(
        isFeatureEnabled('symptoms', platform, {
          choices,
          cycleEnabled: undefined,
        })
      ).toBe(true);
      expect(
        isFeatureExplicitlyOff('symptoms', platform, {
          choices,
          cycleEnabled: undefined,
        })
      ).toBe(false);
    }
  });

  it('is turned off in one app only', () => {
    const sources = {
      choices: { mobile: { symptoms: false } },
      cycleEnabled: undefined,
    };
    expect(isFeatureEnabled('symptoms', 'mobile', sources)).toBe(false);
    expect(isFeatureExplicitlyOff('symptoms', 'mobile', sources)).toBe(true);
    expect(isFeatureEnabled('symptoms', 'web', sources)).toBe(true);
    expect(isFeatureExplicitlyOff('symptoms', 'web', sources)).toBe(false);
    expect(isFeatureEnabledAnywhere('symptoms', sources)).toBe(true);
    expect(
      isFeatureEnabledAnywhere('symptoms', {
        choices: { web: { symptoms: false }, mobile: { symptoms: false } },
        cycleEnabled: undefined,
      })
    ).toBe(false);
  });

  it('owns no custom measurement categories', () => {
    expect(FEATURE_CUSTOM_CATEGORIES.symptoms).toBeUndefined();
    expect(
      hiddenFeatureCustomCategories('mobile', {
        choices: { mobile: { symptoms: false } },
        cycleEnabled: undefined,
      }).size
    ).toBe(0);
  });
});

describe('filterByFeature', () => {
  const items: { id: string; feature?: FeatureKey }[] = [
    { id: 'diary' },
    { id: 'cycle', feature: 'cycle' },
  ];

  it('keeps items with no feature and those whose feature is on', () => {
    expect(filterByFeature(items, () => true).map((item) => item.id)).toEqual([
      'diary',
      'cycle',
    ]);
    expect(filterByFeature(items, () => false).map((item) => item.id)).toEqual([
      'diary',
    ]);
  });
});

describe('hiddenFeatureCustomCategories', () => {
  it.each(FEATURE_PLATFORMS)(
    'hides the reproductive categories only while cycle is turned off on purpose (%s)',
    (platform) => {
      expect(
        hiddenFeatureCustomCategories(platform, {
          choices: undefined,
          cycleEnabled: false,
        })
      ).toEqual(new Set(FEATURE_CUSTOM_CATEGORIES.cycle));
      for (const cycleEnabled of [true, null, undefined]) {
        expect(
          hiddenFeatureCustomCategories(platform, {
            choices: undefined,
            cycleEnabled,
          }).size
        ).toBe(0);
      }
    }
  );

  it('hides the GLP-1 check-in categories only where medications is turned off on purpose', () => {
    const sources = {
      choices: { mobile: { medications: false }, web: { medications: true } },
      cycleEnabled: true,
    };
    expect(hiddenFeatureCustomCategories('mobile', sources)).toEqual(
      new Set(FEATURE_CUSTOM_CATEGORIES.medications)
    );
    expect(hiddenFeatureCustomCategories('web', sources).size).toBe(0);
    expect(
      hiddenFeatureCustomCategories('web', {
        choices: {},
        cycleEnabled: undefined,
      }).size
    ).toBe(0);
  });

  it('hides the categories of both features when both are turned off', () => {
    expect(
      hiddenFeatureCustomCategories('web', {
        choices: { web: { medications: false } },
        cycleEnabled: false,
      })
    ).toEqual(
      new Set([
        ...(FEATURE_CUSTOM_CATEGORIES.cycle ?? []),
        ...(FEATURE_CUSTOM_CATEGORIES.medications ?? []),
      ])
    );
  });
});

describe('withoutHiddenCategories', () => {
  it('leaves out the hidden category names and keeps the rest', () => {
    const categories = [
      { id: '1', name: 'blood_glucose' },
      { id: '2', name: 'menstruation_flow' },
    ];
    expect(
      withoutHiddenCategories(categories, new Set(['menstruation_flow']))
    ).toEqual([{ id: '1', name: 'blood_glucose' }]);
    expect(withoutHiddenCategories(categories, new Set())).toEqual(categories);
  });
});

describe('withoutCycleHubSymptoms', () => {
  it('leaves out only symptoms logged in the cycle hub', () => {
    const entries = [
      { id: 'a', source: 'manual' },
      { id: 'b', source: 'cycle' },
      { id: 'c', source: null },
      { id: 'd' },
    ];
    expect(withoutCycleHubSymptoms(entries).map((entry) => entry.id)).toEqual([
      'a',
      'c',
      'd',
    ]);
  });
});

describe('platformFeatureChoicesSchema', () => {
  it('accepts no choices, and well-formed keys this build does not know', () => {
    expect(platformFeatureChoicesSchema.safeParse({}).success).toBe(true);
    expect(
      platformFeatureChoicesSchema.safeParse({
        labResults: false,
        futureFeature1: true,
      }).success
    ).toBe(true);
  });

  it.each(['Bad', '1feature', 'oral-care', 'oral_care', '', 'a'.repeat(41)])(
    'rejects the key %j',
    (key) => {
      expect(
        platformFeatureChoicesSchema.safeParse({ [key]: true }).success
      ).toBe(false);
    }
  );

  it('rejects cycle, which is stored in cycle_settings and never here', () => {
    expect(
      platformFeatureChoicesSchema.safeParse({ cycle: true }).success
    ).toBe(false);
    expect(
      platformFeatureChoicesSchema.safeParse({
        labResults: false,
        cycle: false,
      }).success
    ).toBe(false);
  });

  it('rejects values that are not booleans', () => {
    expect(
      platformFeatureChoicesSchema.safeParse({ labResults: 'off' }).success
    ).toBe(false);
    expect(
      platformFeatureChoicesSchema.safeParse({ labResults: null }).success
    ).toBe(false);
  });

  it(`allows at most ${MAX_FEATURE_CHOICES} keys`, () => {
    expect(MAX_FEATURE_CHOICES).toBe(64);
    expect(platformFeatureChoicesSchema.safeParse(keys(64)).success).toBe(true);
    expect(platformFeatureChoicesSchema.safeParse(keys(65)).success).toBe(
      false
    );
  });
});

describe('featureChoicesSchema (the stored column)', () => {
  it('keeps one map per platform, either of them missing', () => {
    expect(featureChoicesSchema.safeParse({}).success).toBe(true);
    expect(
      featureChoicesSchema.safeParse({ web: { labResults: false } }).success
    ).toBe(true);
    expect(
      featureChoicesSchema.parse({
        web: { labResults: false },
        mobile: { labResults: true },
      })
    ).toEqual({ web: { labResults: false }, mobile: { labResults: true } });
  });

  it('reads only the platforms it knows', () => {
    expect(
      featureChoicesSchema.parse({ watch: { labResults: false } })
    ).toEqual({});
  });

  it('rejects cycle and malformed choices on either platform', () => {
    expect(
      featureChoicesSchema.safeParse({ web: { cycle: true } }).success
    ).toBe(false);
    expect(
      featureChoicesSchema.safeParse({ mobile: { cycle: false } }).success
    ).toBe(false);
    expect(
      featureChoicesSchema.safeParse({ mobile: { labResults: 'off' } }).success
    ).toBe(false);
    expect(featureChoicesSchema.safeParse({ web: [true] }).success).toBe(false);
  });

  it('is an optional field of the preferences row', () => {
    const field = userPreferencesSchema.shape.feature_choices;
    expect(field.safeParse(undefined).success).toBe(true);
    expect(field.safeParse({ mobile: { labResults: false } }).success).toBe(
      true
    );
    expect(field.safeParse({ web: { labResults: 'no' } }).success).toBe(false);
  });

  it('is what GET and PATCH /features answer with', () => {
    expect(
      featureChoicesResponseSchema.safeParse({
        feature_choices: { web: {}, mobile: { labResults: false } },
      }).success
    ).toBe(true);
    expect(featureChoicesResponseSchema.safeParse({}).success).toBe(false);
  });
});

describe('featureChoicesPatchSchema', () => {
  it('changes one platform or both: true, false, and null to reset a key', () => {
    expect(
      featureChoicesPatchSchema.safeParse({
        web: { labResults: false, futureFeature: null },
      }).success
    ).toBe(true);
    expect(
      featureChoicesPatchSchema.safeParse({
        web: { labResults: false },
        mobile: { medications: true },
      }).success
    ).toBe(true);
  });

  it.each([
    ['an empty patch', {}],
    ['a platform with no keys', { web: {} }],
    ['choices without a platform', { labResults: false }],
    ['a platform it does not know', { watch: { labResults: false } }],
    ['an array', [true]],
    ['a value that is not a boolean', { mobile: { labResults: 'off' } }],
    ['a malformed key', { web: { 'Lab-Results': false } }],
  ])('rejects %s', (_label, body) => {
    expect(featureChoicesPatchSchema.safeParse(body).success).toBe(false);
  });

  it(`allows at most ${MAX_FEATURE_CHOICES} keys per platform`, () => {
    expect(
      featureChoicesPatchSchema.safeParse({
        web: keys(64, null),
        mobile: keys(64, false),
      }).success
    ).toBe(true);
    expect(featureChoicesPatchSchema.safeParse({ web: keys(65) }).success).toBe(
      false
    );
  });
});

describe('AI coaches', () => {
  it('is off until someone turns it on, and both apps offer it', () => {
    expect(
      isFeatureEnabled('aiCoaches', 'web', {
        choices: null,
        cycleEnabled: null,
      })
    ).toBe(false);
    expect(isFeatureOffered('aiCoaches', 'web')).toBe(true);
    expect(isFeatureOffered('aiCoaches', 'mobile')).toBe(true);
  });

  it('is on for the server when either app turned it on', () => {
    expect(
      isFeatureEnabledAnywhere('aiCoaches', {
        choices: { web: { aiCoaches: true } },
        cycleEnabled: null,
      })
    ).toBe(true);
    expect(
      isFeatureEnabledAnywhere('aiCoaches', {
        choices: { web: { aiCoaches: false } },
        cycleEnabled: null,
      })
    ).toBe(false);
  });

  it('offers every other feature on both platforms', () => {
    for (const key of ['cycle', 'medications', 'labResults'] as const) {
      expect(isFeatureOffered(key, 'web')).toBe(true);
      expect(isFeatureOffered(key, 'mobile')).toBe(true);
    }
  });
});
