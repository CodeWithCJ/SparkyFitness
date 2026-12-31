import type { TFunction } from 'i18next';
import {
  FEATURE_KEYS,
  isFeatureOffered,
  type SettingsSearchable,
} from '@workspace/shared';
import { choiceFeatureLabel } from '@/constants/webTabs';

export interface SettingsSearchEntry extends SettingsSearchable {
  id: string;
  /** The `?section=` that holds the setting. */
  section: string;
  /**
   * What to scroll to inside the section: the `htmlFor` of the setting's label,
   * or an element id. Without it the section itself is shown.
   */
  anchor?: string;
  /** The control that reveals `anchor` when it is not drawn. */
  fallback?: string;
}

export interface SettingsSearchAvailability {
  isActingOnBehalf: boolean;
  oauthClients: boolean;
  cycle: boolean;
  fasting: boolean;
  /** Guided mode and a custom fast decide whether their fields are drawn. */
  guidedMode: boolean;
  customFasting: boolean;
  /** Cycle setup is finished; its details show only then. */
  cycleReady: boolean;
  /** A service is turned on, so the two selectors are drawn. */
  aiServices: boolean;
  /** Coaches are on, so their settings are drawn. */
  coaches: boolean;
}

type Field = [
  anchor: string,
  title: string,
  keywords?: string,
  fallback?: string,
];

export function buildSettingsSearchIndex(
  t: TFunction,
  available: SettingsSearchAvailability
): SettingsSearchEntry[] {
  const profileTab = t('settings.tabs.profileAccount', 'Profile & Account');
  const nutritionTab = t('settings.tabs.nutritionDiet', 'Nutrition & Diet');
  const wellnessTab = t('settings.tabs.wellness', 'Wellness');
  const developerTab = t(
    'settings.tabs.developerIntegrations',
    'Developer & Integrations'
  );

  const entries: SettingsSearchEntry[] = [];
  const add = (
    tab: string,
    section: string,
    title: string,
    fields: Field[] = [],
    keywords?: string
  ) => {
    entries.push({ id: section, section, title, path: tab, keywords });
    for (const [anchor, fieldTitle, fieldKeywords, fallback] of fields) {
      entries.push({
        id: entries.some((e) => e.id === `${section}.${anchor}`)
          ? `${section}.${anchor}.${fieldTitle}`
          : `${section}.${anchor}`,
        section,
        anchor,
        title: fieldTitle,
        path: `${tab} › ${title}`,
        keywords: fieldKeywords,
        fallback,
      });
    }
  };

  add(
    profileTab,
    'profile-information',
    t('settings.profileInformation.title', 'Profile Information'),
    [
      ['avatar-upload', t('settings.search.avatar', 'Profile picture')],
      ['full_name', t('settings.profileInformation.fullName', 'Full Name')],
      ['phone', t('settings.profileInformation.phoneNumber', 'Phone Number')],
      [
        'date_of_birth',
        t('settings.profileInformation.dateOfBirth', 'Date of Birth'),
        t('settings.search.keywords.dateOfBirth', 'age, birthday'),
      ],
      ['gender', t('settings.profileInformation.gender', 'Gender')],
      [
        'menstruation_status',
        t(
          'settings.profileInformation.menstruationStatus',
          'Menstruation status'
        ),
        undefined,
        'gender',
      ],
      ['height', t('settings.profileInformation.height', 'Height')],
      ['bio', t('settings.profileInformation.bio', 'Bio')],
    ]
  );

  add(
    profileTab,
    'user-preferences',
    t('settings.preferences.title', 'Preferences'),
    [
      [
        'language',
        t('settings.preferences.language', 'Language'),
        t('settings.search.keywords.language', 'translation, locale'),
      ],
      ['timezone', t('settings.preferences.timezone', 'Timezone')],
      ['date_format', t('settings.preferences.dateFormat', 'Date Format')],
      ['time_format', t('settings.preferences.timeFormat', 'Time Format')],
      [
        'first_day_of_week',
        t('settings.preferences.firstDayOfWeek', 'Start Day of the Week'),
      ],
      [
        'weight_unit',
        t('settings.preferences.weightUnit', 'Weight Unit'),
        t('settings.search.keywords.weightUnit', 'kg, lbs, pounds, metric'),
      ],
      [
        'measurement_unit',
        t('settings.preferences.measurementUnit', 'Measurement Unit'),
        t('settings.search.keywords.measurementUnit', 'cm, inches, metric'),
      ],
      [
        'distance_unit',
        t('settings.preferences.distanceUnit', 'Distance Unit'),
        t('settings.search.keywords.distanceUnit', 'km, miles'),
      ],
      [
        'glucose_unit',
        t('settings.preferences.glucoseUnit', 'Glucose Unit'),
        t('settings.search.keywords.glucoseUnit', 'mg/dL, mmol/L, sugar'),
      ],
      [
        'temperature_unit',
        t('settings.preferences.temperatureUnit', 'Temperature Unit'),
        t('settings.search.keywords.temperatureUnit', 'celsius, fahrenheit'),
      ],
      [
        'energy_unit',
        t('settings.preferences.energyUnit', 'Energy Unit'),
        t('settings.search.keywords.energyUnit', 'kcal, kJ, calories'),
      ],
      [
        'front_of_pack_region',
        t('settings.preferences.frontOfPackRegion', 'Front-of-pack warnings'),
      ],
      [
        'chart_scale_mode',
        t('settings.preferences.chartScaleMode', 'Chart Scale Mode'),
      ],
      [
        'weight_trend_smoothing',
        t(
          'settings.preferences.weightTrendSmoothing',
          'Weight trend smoothing'
        ),
      ],
      [
        'standard_drink_unit',
        t('settings.preferences.standardDrinkUnit', 'Standard Drink Unit'),
        t('settings.search.keywords.alcohol', 'alcohol'),
      ],
      [
        'weekly_alcohol_limit',
        t(
          'settings.preferences.weeklyAlcoholLimit',
          'Weekly Alcohol Limit (Standard Drinks)'
        ),
      ],
      [
        'caffeine_half_life',
        t(
          'settings.preferences.caffeineHalfLife',
          'Caffeine Half-Life (Hours)'
        ),
      ],
      [
        'target_bedtime-label',
        t('settings.preferences.targetBedtime', 'Target Bedtime'),
        t('settings.search.keywords.bedtime', 'sleep'),
      ],
      [
        'bac_distribution_formula',
        t(
          'settings.preferences.bacDistributionFormula',
          'Blood Alcohol Estimate Formula'
        ),
      ],
      [
        'bac_elimination_rate',
        t(
          'settings.preferences.bacEliminationRate',
          'Alcohol Elimination Rate (‰ per Hour)'
        ),
      ],
      [
        'bac_display_unit',
        t('settings.preferences.bacDisplayUnit', 'Blood Alcohol Unit'),
      ],
      [
        'measurement_decimal_places',
        t(
          'settings.preferences.measurementDecimalPlaces',
          'Measurement Decimal Places'
        ),
      ],
      [
        'logging_level',
        t('settings.preferences.loggingLevel', 'Minimum Logging Level'),
      ],
      [
        'item_display_limit',
        t('settings.preferences.itemDisplayLimit', 'Search/Recent/Top Limit'),
      ],
      [
        'auto-scale-openfoodfacts',
        t(
          'settings.preferences.autoScaleOpenFoodFacts',
          'Auto-scale OpenFoodFacts Imports'
        ),
      ],
      [
        'auto-scale-online-imports',
        t(
          'settings.preferences.autoScaleOnlineImports',
          'Auto-Scale foods by default'
        ),
      ],
      [
        'food-logging-quantity-label',
        t(
          'settings.foodLogging.quantityLabel',
          'Starting quantity when logging a food'
        ),
      ],
      [
        'food-logging-display-label',
        t('settings.foodLogging.displayLabel', 'Nutrient totals on the Diary'),
      ],
      [
        'food-logging-carb-basis-label',
        t(
          'settings.foodLogging.carbBasisLabel',
          'Carbohydrate nutrition label format'
        ),
      ],
      [
        'food-logging-serving-unit-label',
        t('settings.foodLogging.servingUnitLabel', 'Default food serving unit'),
      ],
      [
        'share-foods-public',
        t(
          'settings.foodLogging.shareFoods',
          'Share new foods publicly by default'
        ),
      ],
      [
        'share-exercises-public',
        t(
          'settings.foodLogging.shareExercises',
          'Share new exercises publicly by default'
        ),
      ],
    ]
  );

  add(
    profileTab,
    'features',
    t('settings.features.title', 'Features'),
    available.isActingOnBehalf
      ? []
      : FEATURE_KEYS.filter((key) => isFeatureOffered(key, 'web')).map(
          (key): Field => [
            `feature-${key}`,
            key === 'cycle'
              ? t('settings.cycle.title', 'Cycle & Pregnancy')
              : choiceFeatureLabel(t, key),
          ]
        ),
    t(
      'settings.search.keywords.features',
      'turn off, hide, enable, fasting, medications, cycle, mindfulness, oral care'
    )
  );
  add(
    profileTab,
    'web-tabs',
    t('settings.webTabs.title', 'Tabs'),
    [],
    t('settings.search.keywords.tabs', 'navigation, menu')
  );
  add(
    profileTab,
    'heart-rate-zones',
    t('settings.heartRateZones.title', 'Heart Rate Zones'),
    [
      [
        'hr_zone_method',
        t('settings.heartRateZones.method.title', 'How zones are worked out'),
      ],
      [
        'hr_zone_max',
        t('settings.heartRateZones.maxHr', 'Max heart rate (bpm)'),
      ],
      [
        'hr_zone_resting',
        t('settings.heartRateZones.restingHr', 'Resting heart rate (bpm)'),
      ],
      [
        'hr_zone_display',
        t('settings.search.zoneDisplay', 'Zone display'),
        t('settings.search.keywords.zoneDisplay', 'bpm, percentage'),
      ],
    ]
  );
  add(
    profileTab,
    'family-access',
    t('settings.familyAccess.title', 'Family Access'),
    [],
    t('settings.search.keywords.familyAccess', 'sharing, delegate, permissions')
  );
  add(
    profileTab,
    'account-history',
    t('account.history.title', 'Account History'),
    [],
    t('settings.search.keywords.accountHistory', 'activity, audit, sign-ins')
  );
  add(
    profileTab,
    'data-management',
    t('settings.dataManagement.sectionTitle', 'Data Management'),
    [
      [
        'data-import',
        t('settings.dataImport.title', 'Data Import'),
        // Format names read the same in every language, so they stay out of the
        // translated list.
        `${t(
          'settings.search.keywords.dataImport',
          'CSV, FIT, Flo, diary, exercise'
        )}, GPX, TCX`,
      ],
      [
        'data-export',
        t('settings.dataManagement.title', 'Data Export'),
        t('settings.search.keywords.dataExport', 'download, backup, CSV'),
      ],
      [
        'delete-synced-data',
        t('settings.dataManagement.deleteSynced.title', 'Delete synced data'),
      ],
    ]
  );
  add(
    profileTab,
    'account-security',
    t('settings.accountSecurity.title', 'Account Security'),
    [
      [
        'current_email',
        t('settings.accountSecurity.currentEmail', 'Current Email'),
        t('settings.search.keywords.email', 'change email'),
      ],
      [
        'change-password',
        t('settings.accountSecurity.changePassword', 'Change Password'),
      ],
      [
        'multi-factor-authentication',
        t('settings.mfa.title', 'Multi-Factor Authentication (MFA)'),
        t(
          'settings.search.keywords.mfa',
          '2FA, two-factor, authenticator, recovery codes'
        ),
      ],
      ['passkeys', t('settings.passkey.title', 'Passkeys')],
      [
        'account-recovery',
        t('account.recovery.codesTitle', 'Recovery codes'),
        t(
          'settings.search.keywords.recovery',
          'trusted contacts, forgot password'
        ),
      ],
    ]
  );

  add(
    nutritionTab,
    'allergen-preferences',
    t('settings.allergenPreferences.title', 'Allergen Preferences'),
    [
      [
        'customAllergen',
        t('settings.search.customAllergen', 'Custom allergen'),
      ],
    ],
    t('settings.search.keywords.allergens', 'allergy, Open Food Facts')
  );
  add(
    nutritionTab,
    'custom-nutrients',
    t('settings.customNutrients.title', 'Custom Nutrients Management')
  );
  add(
    nutritionTab,
    'nutrient-display',
    t('settings.nutrientDisplay.title', 'Nutrient Display')
  );
  add(
    nutritionTab,
    'nutrient-goal-direction',
    t('settings.nutrientGoalDirection.title', 'Nutrient Goal Direction')
  );
  add(
    nutritionTab,
    'custom-meals',
    t('settings.customMeals.title', 'Custom Meals'),
    [],
    t('settings.search.keywords.customMeals', 'meal categories, meal types')
  );
  add(
    nutritionTab,
    'calculation-settings',
    t('settings.calculationSettings.title', 'Calculation Settings'),
    [
      ['bmr-algorithm', t('calculationSettings.bmrAlgorithm', 'BMR Algorithm')],
      [
        'bodyfat-algorithm',
        t('calculationSettings.bodyFatAlgorithm', 'Body Fat Algorithm'),
      ],
      [
        'include-bmr',
        t(
          'calculationSettings.includeBmrInNetCalories',
          'Include BMR in Net Calories'
        ),
      ],
      [
        'show-net-carbs',
        t(
          'calculationSettings.showNetCarbs',
          'Show net carbs (carbs minus fiber)'
        ),
      ],
      [
        'activity-level',
        t('settings.calorieGoalAdjustment.activityLevel', 'Activity level:'),
        undefined,
        'calorie-goal-adjustment',
      ],
      [
        'calorie-goal-adjustment',
        t(
          'settings.calorieGoalAdjustment.title',
          'Daily Calorie Goal Adjustment'
        ),
        t('settings.search.keywords.calorieAdjustment', 'exercise calories'),
      ],
      [
        'tdee-allow-negative',
        t(
          'settings.calorieGoalAdjustment.allowNegativeAdjustment',
          'Allow the fallback projection to lower the target'
        ),
        t('settings.search.keywords.negativeAdjustment', 'negative, deficit'),
        'calorie-goal-adjustment',
      ],
      [
        'use-external-bmr',
        t(
          'calculationSettings.useExternalBmr',
          'Use measured BMR from check-ins and synced devices'
        ),
        t('settings.search.keywords.externalBmr', 'smart scale, device BMR'),
      ],
      [
        'auto-update-macros-with-weigh-in',
        t(
          'calculationSettings.autoUpdateMacrosWithWeighIn',
          'Auto-update g/kg macro goals after weigh-ins'
        ),
        t('settings.search.keywords.weighInMacros', 'protein per kg, weight'),
      ],
      [
        'goal-mode-select',
        t('settings.goalMode.goalModeLabel', 'Goal Mode'),
        t(
          'settings.search.keywords.goalMode',
          'cut, bulk, maintain, weight loss'
        ),
      ],
      [
        'energy-unit',
        t('settings.search.energyUnit', 'Energy Unit'),
        t('settings.search.keywords.energyUnit', 'kcal, kJ, calories'),
      ],
      [
        'calculation-method-select',
        t('settings.goalMode.calculationMethodLabel', 'Calculation Method'),
        t(
          'settings.search.keywords.calculationMethod',
          'adaptive TDEE, formula'
        ),
      ],
      [
        'goal-mode-custom-percentage',
        t('settings.search.customPercentage', 'Custom goal percentage'),
        t('settings.search.keywords.customPercentage', 'deficit, surplus'),
        'goal-mode-select',
      ],
      [
        'goal-mode-select',
        t('settings.search.weeklyWeightGoal', 'Weekly weight goal'),
        t('settings.search.keywords.weeklyWeight', 'lose, gain, per week'),
      ],
      [
        'calorie-cycling',
        t('settings.search.calorieCycling', 'Calorie cycling'),
        t('settings.search.keywords.calorieCycling', 'training day, rest day'),
      ],
      [
        'adaptive-activity-separate',
        t(
          'settings.search.activitySeparate',
          'Count activity calories separately'
        ),
        undefined,
        'calorie-goal-adjustment',
      ],
      [
        'exercise-split-goal',
        t('settings.search.exerciseSplit', 'Exercise calorie macro split'),
        t('settings.search.keywords.exerciseSplit', 'protein, carbs, fat'),
        'adjust-macros-with-exercise',
      ],
      ...(available.isActingOnBehalf
        ? []
        : ([
            [
              'breastfeeding-switch',
              t('settings.search.breastfeeding', 'Breastfeeding calories'),
              t('settings.search.keywords.breastfeeding', 'nursing, lactation'),
            ],
          ] as Field[])),
      [
        'fat-breakdown-algorithm',
        t('settings.nutrientAlgorithms.fatTitle', 'Fat Breakdown Algorithm'),
      ],
      [
        'mineral-calculation-algorithm',
        t(
          'settings.nutrientAlgorithms.mineralTitle',
          'Mineral Calculation Algorithm'
        ),
      ],
      [
        'vitamin-calculation-algorithm',
        t(
          'settings.nutrientAlgorithms.vitaminTitle',
          'Vitamin Calculation Algorithm'
        ),
      ],
      [
        'sugar-calculation-algorithm',
        t(
          'settings.nutrientAlgorithms.sugarTitle',
          'Sugar Calculation Algorithm'
        ),
      ],
      [
        'added-sugar-algorithm',
        t(
          'settings.nutrientAlgorithms.addedSugarTitle',
          'Added Sugar Algorithm'
        ),
      ],
      [
        'weekly-calorie-budget-enabled',
        t('settings.weeklyCalorieBudget.title', 'Weekly calorie budget'),
      ],
      [
        'weekly-calorie-budget-cap',
        t('settings.weeklyCalorieBudget.maxShift', 'Largest daily change'),
        undefined,
        'weekly-calorie-budget-enabled',
      ],
      [
        'calorie-safety-floor-mode',
        t(
          'settings.goalMode.weeklySafetyFloorModeLabel',
          'Calorie safety floor'
        ),
      ],
      [
        'calorie-burn-dedup-mode',
        t(
          'calculationSettings.calorieBurnDedupMode',
          'Calorie burn deduplication'
        ),
      ],
      [
        'workout-refuel',
        t('calculationSettings.workoutRefuel.title', 'Workout refuel'),
      ],
      [
        'workout-refuel-percentage',
        t('calculationSettings.workoutRefuel.amount', 'How much to add back'),
        undefined,
        'workout-refuel',
      ],
      [
        'adjust-macros-with-exercise',
        t(
          'calculationSettings.adjustMacrosWithExercise',
          'Adjust macro goals with exercise calories'
        ),
      ],
    ]
  );
  add(
    nutritionTab,
    'water-tracking',
    t('settings.waterTracking.title', 'Water Tracking'),
    [
      [
        'water_display_unit',
        t('settings.waterTracking.waterDisplayUnit', 'Water Display Unit'),
      ],
      [
        'add-exercise-water-to-goal',
        t(
          'settings.waterTracking.addExerciseWater',
          'Add exercise water loss to daily goal'
        ),
      ],
      [
        'add-food-water-to-intake',
        t(
          'settings.waterTracking.addFoodWater',
          'Count water from food toward your intake'
        ),
      ],
      ['drink-presets', t('drink_presets.title', 'Quick-Add Drink Presets')],
      [
        'water-containers',
        t('waterContainerManager.title', 'Manage Water Containers'),
      ],
    ],
    t('settings.search.keywords.water', 'hydration, drink')
  );
  add(
    nutritionTab,
    'fasting-settings',
    t('fasting.settings.title', 'Intermittent Fasting'),
    available.fasting
      ? [
          [
            'default-protocol',
            t('fasting.settings.protocol', 'Default Fasting Protocol'),
          ],
          [
            available.customFasting
              ? 'target-fasting-hours'
              : 'default-protocol',
            t('fasting.settings.targetHours', 'Target Fasting Hours'),
          ],
          [
            'auto-calculate-fasting',
            t(
              'fasting.settings.autoCalculate',
              'Auto-Calculate Fasting from Meals'
            ),
          ],
          [
            'eating-window-alert',
            t('fasting.settings.notifications', 'Fasting Alerts'),
          ],
          [
            'calorie-threshold',
            t('settings.search.calorieThreshold', 'Calorie Threshold'),
            t(
              'settings.search.keywords.calorieThreshold',
              'break fast, coffee, snack'
            ),
          ],
          [
            'pre-end-alert-minutes',
            t('fasting.settings.preEndAlert', 'Pre-Goal Warning (minutes)'),
            t('settings.search.keywords.preEndAlert', 'reminder, notification'),
          ],
          [
            'meal-duration-minutes',
            t('fasting.settings.mealDuration', 'Meal duration'),
            t('settings.search.keywords.mealDuration', 'eating time'),
            'auto-calculate-fasting',
          ],
        ]
      : []
  );

  add(
    wellnessTab,
    'cycle-settings',
    t('settings.cycle.title', 'Cycle & Pregnancy'),
    available.cycle && !available.isActingOnBehalf && available.cycleReady
      ? [
          ['cycle-mode', t('settings.cycle.mode', 'Tracker Mode')],
          ['settings-bc-method', t('settings.cycle.bcMethod', 'Birth Control')],
          [
            'settings-terminology',
            t('settings.cycle.terminology', 'Terminology'),
          ],
          [
            'settings-avg-cycle',
            t('settings.cycle.avgCycleOverride', 'Average Cycle Length (days)'),
          ],
          [
            'settings-avg-period',
            t(
              'settings.cycle.avgPeriodOverride',
              'Average Period Length (days)'
            ),
          ],
          [
            'settings-luteal',
            t('settings.cycle.lutealLength', 'Luteal Phase Length (days)'),
          ],
          [
            'show-fertile-window',
            t(
              'settings.cycle.showFertileWindow',
              'Show Fertile Window Predictions'
            ),
            t('settings.search.keywords.fertileWindow', 'ovulation'),
          ],
          [
            'settings-conditions',
            t('settings.cycle.conditions', 'Health Conditions'),
            t('settings.search.keywords.conditions', 'PCOS, endometriosis'),
          ],
          [
            'settings-export',
            t('settings.cycle.exportData', 'Export your data'),
          ],
          ['discreet-mode', t('settings.cycle.discreetMode', 'Discreet mode')],
        ]
      : []
  );
  add(
    wellnessTab,
    'guided-workouts',
    t('guidedWorkout.settings.section', 'Guided workouts'),
    [
      [
        'guided-workout-enabled',
        t('guidedWorkout.settings.enabled', 'Guided mode'),
      ],
      [
        available.guidedMode
          ? 'guided-workout-voice'
          : 'guided-workout-enabled',
        t('guidedWorkout.settings.voice', 'Voice'),
      ],
      [
        available.guidedMode ? 'guided-workout-rate' : 'guided-workout-enabled',
        t('guidedWorkout.settings.rate', 'Speech rate'),
      ],
      [
        available.guidedMode
          ? 'guided-workout-countdown'
          : 'guided-workout-enabled',
        t('guidedWorkout.settings.countdown', 'Get-ready countdown'),
      ],
      [
        'adaptive-coaching-enabled',
        t('workoutCoaching.settingsTitle', 'Adaptive workout suggestions'),
      ],
      [
        'session-adjustments-enabled',
        t(
          'workoutCoaching.sessionAdjustmentsTitle',
          "Suggest changes to today's workout"
        ),
      ],
      [
        'variation-suggestions-enabled',
        t('workoutCoaching.variationTitle', 'Variation suggestions'),
        t('settings.search.keywords.variation', 'swap exercise'),
      ],
    ]
  );
  if (!available.isActingOnBehalf) {
    add(
      wellnessTab,
      'coaches',
      t('coaches.settings.title', 'Coaches'),
      available.coaches
        ? [
            ['coach-about-me', t('coaches.aboutMe.title', 'About me')],
            ['coach-diet', t('coaches.aboutMe.diet', 'Diet')],
            [
              'coach-tone',
              t('coaches.aboutMe.tone', 'Tone'),
              t('settings.search.keywords.coachTone', 'personality, style'),
            ],
            ['coach-avoid', t('coaches.aboutMe.foodsAvoid', 'Foods to avoid')],
            ['coach-prefer', t('coaches.aboutMe.foodsPrefer', 'Foods I like')],
            [
              'coach-notes',
              t('coaches.aboutMe.notes', 'Anything else coaches should know'),
            ],
            [
              'coach-checkin-times',
              t('coaches.schedule.title', 'When coaches check in'),
              t(
                'settings.search.keywords.checkInTimes',
                'schedule, time, notification'
              ),
            ],
            [
              'coach-max-messages',
              t(
                'coaches.schedule.maxMessages',
                'At most this many messages a day'
              ),
            ],
            [
              'coach-pause',
              t('coaches.pause.title', 'Pause coaches'),
              t('settings.search.keywords.pauseCoaches', 'sick, travel, mute'),
            ],
            [
              'coach-check-in-now',
              t('coaches.checkInNow.title', 'Check in now'),
            ],
            [
              'coach-list',
              t('coaches.list.title', 'Your coaches'),
              t(
                'settings.search.keywords.coachList',
                'recovery, nutrition, sleep, training, habits'
              ),
            ],
            [
              'coach-knowledge',
              t('coaches.knowledge.title', 'What my coaches know'),
            ],
          ]
        : []
    );
  }
  add(
    wellnessTab,
    'custom-categories',
    t('settings.customCategories.title', 'Custom Categories'),
    [],
    t(
      'settings.search.keywords.customCategories',
      'measurements, habits, routines'
    )
  );

  add(
    developerTab,
    'food-and-exercise-data-providers',
    t(
      'settings.foodExerciseDataProviders.title',
      'Food & Exercise Data Providers'
    ),
    [
      [
        'food-provider',
        t(
          'settings.externalProviderSettings.defaultFoodDataProvider',
          'Default Food Data Provider'
        ),
      ],
      [
        'barcode-provider',
        t(
          'settings.externalProviderSettings.defaultBarcodeProvider',
          'Default Barcode Provider'
        ),
      ],
      [
        'measurement-source-ranking',
        t('settings.measurementSources.rank', 'Rank sources'),
        t(
          'settings.search.keywords.sourceRanking',
          'measurement priority, duplicate, preferred source'
        ),
      ],
      [
        'barcode-fallback-off',
        t(
          'settings.search.barcodeFallback',
          'Open Food Facts barcode fallback'
        ),
        undefined,
        'barcode-provider',
      ],
      [
        'openfoodfacts-product-language',
        t('settings.search.offLanguage', 'Open Food Facts product language'),
        t('settings.search.keywords.offContributions', 'contribute'),
      ],
    ],
    t(
      'settings.search.keywords.providers',
      'integrations, sync, Garmin, Fitbit, Withings, Oura, Open Food Facts, USDA'
    )
  );
  add(
    developerTab,
    'ai-service',
    t('settings.aiService.title', 'AI Service'),
    [
      [
        'chat-write-mode-title',
        t('settings.search.chatWriteMode', 'Chat write access'),
        t('settings.search.keywords.chatWrite', 'confirm changes, permissions'),
      ],
      [
        'voice-input-enabled',
        t('settings.search.voiceInput', 'Voice input'),
        t('settings.search.keywords.voiceInput', 'microphone, speech'),
      ],
      [
        'voice-recognition-mode',
        t('settings.search.voiceRecognition', 'Voice recognition'),
        t('settings.search.keywords.voiceRecognition', 'transcription'),
        'voice-input-enabled',
      ],
      [
        'active-voice-ai-provider-select',
        t('settings.search.voiceModel', 'Voice model'),
        undefined,
        'voice-input-enabled',
      ],
      [
        'auto_clear_history',
        t('settings.search.autoClearHistory', 'Auto clear chat history'),
        t('settings.search.keywords.clearHistory', 'delete messages'),
      ],
      [
        'ai_assisted_conversions',
        t('settings.search.aiConversions', 'AI-assisted unit conversions'),
      ],
      [
        'show_token_stats',
        t('settings.search.tokenStats', 'Show token usage'),
        t('settings.search.keywords.tokenStats', 'cost'),
      ],
      [
        'show_message_timestamps',
        t('settings.search.messageTimestamps', 'Show message timestamps'),
        t(
          'settings.search.keywords.messageTimestamps',
          'date, time, clock, coach'
        ),
      ],
      ...(available.aiServices
        ? ([
            [
              'active-ai-provider-select',
              t(
                'settings.aiService.userSettings.activeProvider',
                'Chat configuration'
              ),
              t('settings.search.keywords.chatModel', 'active AI service'),
            ],
            [
              'active-vision-ai-provider-select',
              t(
                'settings.aiService.userSettings.activeVisionProvider',
                'Vision configuration'
              ),
              t('settings.search.keywords.visionModel', 'photo, label scan'),
            ],
          ] as Field[])
        : []),
    ],
    t('settings.search.keywords.aiService', 'OpenAI, Gemini, Claude, model')
  );
  add(
    developerTab,
    'api-key-management',
    t('settings.apiKeyManagement.title', 'API Key Management'),
    [],
    t('settings.search.keywords.apiKeys', 'token')
  );
  add(developerTab, 'webhooks', t('settings.webhooks.title', 'Webhooks'));
  if (available.oauthClients) {
    add(
      developerTab,
      'oauth-clients',
      t('settings.oauthClients.title', 'Connected MCP Applications')
    );
  }
  add(
    developerTab,
    'developer-resources',
    t('settings.developerResources.title', 'Developer Resources'),
    [],
    t('settings.search.keywords.developer', 'API documentation, Swagger')
  );

  return entries;
}
