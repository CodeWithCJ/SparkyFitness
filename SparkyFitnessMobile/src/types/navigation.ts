import type { ShareRequest } from './share';
import type { SocialShareSource } from './social';
import type { RecipeImportPickerTarget } from '../services/recipeImportSelection';
import type { BarcodeLookupContext } from '../utils/barcodeFoods';
import type { PickerImage } from '../utils/pickerImages';
import type { RunSummaryParams } from '../utils/runSummary';
import type { TrendRange } from '../utils/trendRange';
import type { NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type {
  ExerciseActivityQueryItem,
  ImportedRecipe,
  TagAction,
  FitnessTestType,
  ExerciseRecentSessionSet,
  FoodPhotoEstimateResponse,
  FoodPhotoLogItem,
  FoodPhotoScaleContext,
  ImmunizationResponse,
  Injury,
  IndividualSessionResponse,
  BowelMovementResponse,
  MedicationEntry,
  MindfulnessSessionResponse,
  OralCareSessionResponse,
  OralCareType,
  PresetSessionResponse,
  RaceDistance,
  SharedPregnancy,
  PregnancyPrefill,
  TrainerOptions,
  WorkoutSplitGoal,
  WorkoutFormat,
  WorkoutProgramFile,
  SocialPost,
  SessionSplitSummary,
} from '@workspace/shared';
import type { FoodFormData } from '../components/FoodForm';
import type { NutritionLabelScan } from '../utils/labelScanFood';
import type { SaveFoodPayload } from '../services/api/foodsApi';
import type { CompletedSetMap, PrSetMap } from '../stores/activeWorkoutStore';
import type { MealTypeKey } from '../utils/mealNutrition';
import type { LabImportEdit, LabImportRow } from '../utils/labReportImport';
import type {
  AssumedSetValues,
  LiveExerciseConfig,
} from '../utils/workoutSession';
import type { PhotoType } from './checkInPhotos';
import type { Exercise } from './exercise';
import type {
  FamilyCopyDirection,
  FamilyCopySource,
  FamilyDiaryUser,
} from './familyDiary';
import type { FoodEntry } from './foodEntries';
import type { FoodEntryMeal } from './foodEntryMeals';
import type { FoodInfoItem } from './foodInfo';
import type {
  EquivalentUnit,
  FoodUnitSelectionResult,
  FoodUnitVariant,
} from './foodUnitVariants';
import type { Meal, MealFood, MealIngredientDraft } from './meals';
import type { MealPlanPickerTarget, MealPlanTemplate } from './mealPlans';
import type { WorkoutPreset } from './workoutPresets';
import type { WorkoutPlanTemplate } from './workoutPlans';
import type { ExerciseReplaceContext } from '../utils/exerciseReplace';

export type FoodPickerMode =
  | 'log-entry'
  | 'meal-builder'
  | 'meal-plan'
  | 'library'
  // #2115: pick a food+variant to link a water container to, without
  // logging a diary entry. See services/waterContainerLinkSelection.ts.
  | 'container-link'
  // #941: pick a food or a saved meal, with its amount, for an NFC tag,
  // without logging a diary entry. See services/actionTagSelection.ts.
  | 'action-tag';

/** The routes the guided check-in walks through, in order. */
export type GuidedCheckInStep =
  'MoodLog' | 'MeasurementsAdd' | 'ProgressPhotos';

/**
 * The guided check-in (AddSheet → Check-In) chains MoodLog → MeasurementsAdd →
 * ProgressPhotos for one day. A step opened with this param shows "Step N of
 * 3", can be skipped or left for the step before, and hands over to the next
 * step instead of going back. Route params must stay serializable, so it
 * carries plain values only.
 */
export interface GuidedCheckInParams {
  /** A new mood check-in was saved: offer reminders once the flow finishes. */
  offerReminders?: boolean;
  /** Some step saved something, so Finish confirms the check-in. */
  saved?: boolean;
  /**
   * The mood check-in step 1 created (servers with several a day), with the
   * day it was saved on, so going back to step 1 edits it instead of adding
   * another.
   */
  moodCheckin?: { id: string; date: string };
}

export type TabParamList = {
  Dashboard: undefined;
  Diary: { selectedDate?: string } | undefined;
  Add: undefined;
  Library: undefined;
  Settings: undefined;
};

/** `settingId` is the setting Settings search asked a screen to show. */
export type SettingsTargetParams = { settingId?: string } | undefined;

export type RootStackParamList = {
  Onboarding: undefined;
  Tabs: NavigatorScreenParams<TabParamList>;
  Journal: undefined;
  FamilyMembers: { copySource: FamilyCopySource } | undefined;
  FamilyDiary: { familyUser: FamilyDiaryUser; date?: string };
  FamilyMealDetail: {
    familyUser: FamilyDiaryUser;
    sourceDate: string;
    mealTypeId: string | null;
    mealTypeName: string;
    entries: FoodEntry[];
  };
  FamilyCopyReview: {
    direction?: FamilyCopyDirection;
    familyUser: FamilyDiaryUser;
    sourceDate: string;
    mealTypeId: string | null;
    mealTypeName: string;
    sourceEntries: FoodEntry[];
    selectedEntryIds: string[];
  };
  CycleSettings: SettingsTargetParams;
  FeatureSettings: SettingsTargetParams;
  CycleOnboarding: undefined;
  CycleHub: undefined;
  CycleLogModal: { date?: string } | undefined;
  PregnancySetup:
    | {
        pregnancy?: SharedPregnancy;
        /** Opened from a positive test: saving also switches to pregnancy mode. */
        fromPositiveTest?: boolean;
        prefill?: PregnancyPrefill;
      }
    | undefined;
  FoodsLibrary: undefined;
  MealsLibrary: undefined;
  LibraryHub: undefined;
  RecipeImport:
    { providerId: string; recipeSlug: string; scope: string } | undefined;
  /** Read a recipe from a web link, pasted text or a photo. */
  RecipeSourceImport: undefined;
  MealPlans: undefined;
  WorkoutPlans: undefined;
  WorkoutPlanForm:
    | {
        template?: WorkoutPlanTemplate;
        selectedExercise?: Exercise;
        selectionNonce?: number;
      }
    | undefined;
  WorkoutPlanDetail: { template: WorkoutPlanTemplate };
  RunPrograms: undefined;
  FuelingPlan: undefined;
  WorkoutSplits: { goal?: WorkoutSplitGoal } | undefined;
  WorkoutFinder: undefined;
  RunnerRoutines: undefined;
  HybridRace: undefined;
  WorkoutSplitImport: {
    splitId: string;
    trainer?: TrainerOptions;
    /** For a runner's program: the finder's answer on lifting experience. */
    newToLifting?: boolean;
  };
  /** A shared workout file, already checked against the shared schema. */
  WorkoutProgramImport: { program: WorkoutProgramFile };
  /** Every built-in program to look through without changing the current one. */
  RunProgramBrowse: undefined;
  /** `programId` is the program the row was shown for; a different active program is "not in your program any more". */
  RunProgramWorkout: { index: number; programId: string };
  /** Starts time off from training, or changes `breakId`. */
  TimeOff: { breakId?: string; startDay?: string } | undefined;
  RunProgramRace: { distance?: RaceDistance; raceDay?: string } | undefined;
  /** Blocks of training that lead up to a race. */
  SeasonPlan: undefined;
  FitnessTest: undefined;
  FitnessTestResult: { id: string };
  Races: undefined;
  /** No `raceId` adds a race. `edit` opens the form, with `runId` chosen. */
  RaceDetail: { raceId?: string; edit?: boolean; runId?: string };
  RunProgramEdit: { id?: string; fromProgramId?: string } | undefined;
  PersonalRecords: undefined;
  LabResults: undefined;
  Injuries: undefined;
  InjuryDetail: { id: string };
  /** `injury` edits a saved injury; without it a new one is added. */
  InjuryForm: { injury?: Injury };
  Immunizations: undefined;
  /** `immunization` edits a saved record; without it a new one is added. */
  ImmunizationForm: { immunization?: ImmunizationResponse };
  ImmunizationImport: undefined;
  /** The challenges the user is in, with join by code. */
  Social: undefined;
  SocialPost: { postId: string };
  SocialComposer:
    | {
        /** A diary entry to attach, from a Share to Social button. */
        share?: SocialShareSource;
        repostOf?: string;
        /** Pictures the post starts with, e.g. a share card. */
        initialPhotos?: string[];
        /** The post to change, as it was when Edit was pressed. */
        editing?: SocialPost;
      }
    | undefined;
  SocialProfile: { handle: string };
  SocialPeople: undefined;
  SocialNotifications: undefined;
  /** XP, level, badges, events and the leaderboard. */
  Achievements: undefined;
  Challenges: undefined;
  /** One challenge's standings; `name` titles the screen until it loads. */
  ChallengeDetail: { id: string; name?: string };
  /** Join a challenge with an invite code; `code` prefills it. */
  ChallengeJoin: { code?: string } | undefined;
  /** `marker` is a `LabMarker` id: `builtin:<key>` or `custom:<uuid>`. */
  LabResultDetail: { marker: string; name?: string };
  LabResultAdd: { marker?: string };
  BloodPressure: { initialDays?: 7 | 30 | 90 } | undefined;
  BloodPressureAdd: {
    /** A reading to edit. */
    reading?: {
      id: string;
      /** From a device or health app: values and time stay, context can change. */
      synced?: boolean;
      /** Epoch ms of the reading. */
      at: number;
      systolic: number;
      diastolic: number;
      pulse: number | null;
      arm: string | null;
      bodyPosition: string | null;
      note: string | null;
    };
  };
  /** `date` is used when the sheet shows none. */
  BodyCompositionScan: { date: string };
  /** `rowEdit` is a correction handed back by `LabImportRowEdit`. */
  LabReportImport:
    | {
        rowEdit?: { key: string; edit: LabImportEdit; value: string };
      }
    | undefined;
  /** Corrects one scanned result; Done hands it back to `LabReportImport`. */
  LabImportRowEdit: { row: LabImportRow; edit: LabImportEdit; value: string };
  Routes: undefined;
  RouteDetail: { id: string };
  /** `routeId` opens a saved route in the editor and saves over it. */
  RouteDraw: { routeId?: string } | undefined;
  RouteGenerate: undefined;
  /** Every GPS activity of the person on one private map. */
  ActivityMap: undefined;
  TrainingCalendar: { date?: string } | undefined;
  WatchRunLive: undefined;
  MealPlanForm: { template?: MealPlanTemplate; initialMeal?: Meal } | undefined;
  // #2115, Phase 12: mobile-only water-container CRUD.
  WaterContainers: undefined;
  WaterContainerEdit:
    { containerId?: number; defaultQuickAdd?: boolean } | undefined;
  /** The drinks logged on `date` (YYYY-MM-DD). */
  WaterLog: { date: string };
  // NFC tags (#941): the list, the setup form and the screen a tag link opens.
  ActionTags: undefined;
  /** `tagId` edits a saved tag; `tagCode` saves a tapped tag the account does not know; `presetAction` pre-fills a new one, named `presetLabel` (the food's name, which a food action does not carry). */
  ActionTagForm:
    | {
        tagId?: string;
        tagCode?: string;
        presetAction?: TagAction;
        presetLabel?: string;
      }
    | undefined;
  ActionTagScan: { code: string };
  ExercisesLibrary: undefined;
  WorkoutPresetsLibrary: undefined;
  WorkoutPresetDetail: { preset: WorkoutPreset; updatedPreset?: WorkoutPreset };
  WorkoutPresetForm:
    | {
        mode: 'create-preset';
        sourceSession?: PresetSessionResponse;
        selectedExercise?: Exercise;
        selectionNonce?: number;
      }
    | {
        mode: 'edit-preset';
        preset: WorkoutPreset;
        returnKey: string;
        selectedExercise?: Exercise;
        selectionNonce?: number;
      };
  MealDetail: { mealId: string; initialMeal?: Meal };
  ShoppingList: undefined;
  /** Cook a saved recipe step by step. */
  CookMode: { mealId: string; initialMeal?: Meal };
  FoodDetail: {
    item: FoodInfoItem;
    updatedItem?: FoodInfoItem;
    updatedSelectedVariantId?: string;
    updatedBarcode?: string | null;
  };
  EditBarcode: {
    foodId: string;
    foodName: string;
    currentBarcode: string | null;
    returnKey: string;
    pendingScannedBarcode?: string;
    scannedBarcodeNonce?: number;
  };
  ExerciseDetail: {
    item: Exercise;
    updatedItem?: Exercise;
    // Suppress the Start Workout / Log Exercise buttons when opened from within
    // a workout context (active workout, workout builder/edit, preset form),
    // where starting or logging this single exercise would be redundant.
    hideWorkoutActions?: boolean;
    // Route key of the workout/preset/activity form that opened ExerciseSearch.
    // When set, the screen is a pre-add preview: an Add header action selects
    // this exercise (importing it first if external), dispatches it to that
    // form, and pops back past ExerciseSearch.
    selectionReturnKey?: string;
  };
  FoodSearch:
    | {
        date?: string;
        pickerMode?: FoodPickerMode;
        recipeImportTarget?: RecipeImportPickerTarget;
        /**
         * Offer saved meals in the meal-builder picker so they can be linked
         * as sub-meals. `excludeMealId` is the meal being edited.
         */
        subMeals?: { excludeMealId?: string };
        /** Optional canonical meal type id to pre-select when logging. */
        mealTypeId?: string;
        mealPlanTarget?: MealPlanPickerTarget;
        /** Text the search box starts with (an imported ingredient's name). */
        initialQuery?: string;
        /**
         * Route to pop back to after a logged food/meal is saved, so the
         * entry returns to the screen it came from (e.g. a meal-type view)
         * rather than the diary root. Threaded through to FoodEntryAdd.
         */
        returnRoute?: keyof RootStackParamList;
      }
    | undefined;
  FoodEntryAdd: {
    barcodeLookup?: BarcodeLookupContext;
    entryNotes?: string;
    entryTime?: string;
    /** Photos picked for the entry, carried across a barcode source switch. */
    entryPhotos?: PickerImage[];
    /** The food-photo switch as the user set it; absent follows the default. */
    foodPhotoChoice?: boolean;
    item: FoodInfoItem;
    date?: string;
    adjustedValues?: FoodFormData;
    adjustedUnitSelection?: FoodUnitSelectionResult;
    adjustedCustomNutrients?: Record<string, string | number> | null;
    pendingEquivalents?: EquivalentUnit[];
    selectedVariantOverride?: FoodUnitVariant;
    pickerMode?: FoodPickerMode;
    ingredientIndex?: number;
    /** Quantity to start from when editing a linked meal ingredient. */
    initialQuantity?: number;
    recipeImportTarget?: RecipeImportPickerTarget;
    returnDepth?: number;
    /** Route to pop back to after a logged food/meal is saved. */
    returnRoute?: keyof RootStackParamList;
    /** Optional canonical meal type id to pre-select when logging. */
    mealTypeId?: string;
    mealPlanTarget?: MealPlanPickerTarget;
    customizedFoods?: MealFood[];
  };
  /** Multi-select batch review (#1980): the basket lives in
   * useFoodSearchSelectionStore, not route params, so no selection data
   * travels here — only the diary date/meal-type context FoodSearchScreen
   * had when the user tapped Review. */
  FoodEntryMultiAdd: { date?: string; mealTypeId?: string } | undefined;
  EditLoggedMeal: { foodEntryMealId: string; initialMeal?: FoodEntryMeal };
  FoodEntryView: {
    entry: FoodEntry;
    adjustedValues?: FoodFormData;
    adjustedUnitSelection?: FoodUnitSelectionResult;
    adjustedCustomNutrients?: Record<string, string | number> | null;
  };
  MealTypeDetail: {
    date: string;
    /** Canonical meal type id (preferred over the legacy name key). */
    mealTypeId?: string;
    /** Legacy name key, kept for older callers and as a name fallback. */
    mealType?: MealTypeKey;
    /** Pre-resolved display label (literal custom name or localized system). */
    mealLabel?: string;
  };
  DailyNutritionDetails: { date: string };
  NutrientTrends: {
    nutrientKey: string;
    nutrientLabel: string;
    unit: string;
    goal?: number;
    initialDay?: string;
  };
  ExerciseStatistics: undefined;
  /** `date` is the day to show (the Dashboard's day); today when left out. */
  DailyScoresDetail:
    { initialTab?: 'recovery' | 'strain' | 'sleep'; date?: string } | undefined;
  /** `programWorkout` opens it with today's training-program workout chosen. */
  RecordActivity:
    | {
        programWorkout?: boolean;
        fitnessTest?: FitnessTestType;
        /** A fitness test opens on the treadmill option when true, outdoors when false. */
        indoor?: boolean;
      }
    | undefined;
  RunSummary: RunSummaryParams;
  Reports: undefined;
  HydrationReport: { range?: TrendRange } | undefined;
  OralCareReport: undefined;
  BowelReport: undefined;
  SubstancesReport: undefined;
  MeasurementsReport: { range?: TrendRange } | undefined;
  ReportsSettings: SettingsTargetParams;
  NutritionReport: { range?: TrendRange } | undefined;
  SleepAnalytics: { range?: TrendRange } | undefined;
  MoodReport: { range?: TrendRange } | undefined;
  HeartRateReport: { range?: TrendRange } | undefined;
  CompareReport: undefined;
  CustomReports: undefined;
  YearInReview: undefined;
  CustomReportEdit: { reportId?: string } | undefined;
  CardioSession: {
    session: ExerciseActivityQueryItem;
    distanceUnit: 'km' | 'miles';
    /** The diary entry this was opened from, when it can be edited in the app. */
    diaryEntry?: IndividualSessionResponse;
  };
  ShareCard: { request: ShareRequest };
  ActivityShare: {
    session: ExerciseActivityQueryItem;
    distanceUnit: 'km' | 'miles';
  };
  FoodForm:
    | {
        mode: 'create-food';
        date?: string;
        initialFood?: Partial<FoodFormData>;
        barcode?: string;
        providerType?: string;
        /** Which AI read the label this form was filled in from. */
        labelScanSource?: 'device' | 'server';
        pickerMode?: FoodPickerMode;
        returnDepth?: number;
        pendingScannedBarcode?: string;
        scannedBarcodeNonce?: number;
        mealPlanTarget?: MealPlanPickerTarget;
        recipeImportTarget?: RecipeImportPickerTarget;
        mealTypeId?: string;
        entryTime?: string;
      }
    | {
        mode: 'adjust-entry-nutrition';
        pendingNutritionLabelScan?: NutritionLabelScan;
        initialValues: Partial<FoodFormData>;
        returnTo: 'FoodEntryAdd' | 'FoodEntryView';
        returnKey: string;
        foodId?: string;
        variantId?: string;
        customNutrients?: Record<string, string | number> | null;
        availableUnitVariants?: FoodUnitVariant[];
        selectedUnitSelection?: FoodUnitSelectionResult;
        /** Unsaved equivalent servings from the external add-food draft. */
        initialEquivalents?: EquivalentUnit[];
      }
    | {
        mode: 'edit-food';
        item: FoodInfoItem;
        initialValues: Partial<FoodFormData>;
        returnKey: string;
        foodId: string;
        variantId: string;
        customNutrients?: Record<string, string | number> | null;
        pendingNutritionLabelScan?: NutritionLabelScan;
      };
  ExerciseForm:
    | {
        mode: 'create-exercise';
        /** Seed the form from an existing exercise to save it as a copy. */
        duplicateOf?: Exercise;
      }
    | { mode: 'edit-exercise'; exercise: Exercise; returnKey: string };
  AiSettings: SettingsTargetParams;
  /** Add an AI service, or edit one of the person's own with `serviceId`. */
  AiServiceForm: { serviceId?: string } | undefined;
  FoodScan:
    | {
        mode?: 'lookup';
        date?: string;
        pickerMode?: FoodPickerMode;
        returnDepth?: number;
        initialMode?: 'barcode' | 'label' | 'photo';
        providerId?: string;
        /** Preserved when the scan was started from a meal detail screen. */
        mealTypeId?: string;
        mealPlanTarget?: MealPlanPickerTarget;
        recipeImportTarget?: RecipeImportPickerTarget;
        /** Route to pop back to after a logged food/meal is saved. */
        returnRoute?: keyof RootStackParamList;
      }
    | {
        mode: 'capture-barcode';
        returnKey: string;
      }
    | {
        mode: 'capture-label';
        returnKey: string;
      }
    | undefined;
  FoodPhotoIntro: { date?: string; mealTypeId?: string } | undefined;
  FoodPhotoFlow: NavigatorScreenParams<FoodPhotoFlowParamList>;
  MealAdd:
    | {
        mode: 'edit';
        mealId: string;
        initialMeal?: Meal;
      }
    | {
        mode?: 'create';
        selectedIngredient?: MealIngredientDraft;
        ingredientIndex?: number;
        /** A recipe read from a link, text or photo, to fill the new meal. */
        importedRecipe?: ImportedRecipe;
      }
    | undefined;
  ExerciseSearch: {
    returnKey: string;
    /** Opened from the live workout: offer only what fits its gym. */
    atWorkoutGym?: boolean;
    /** Set when replacing an exercise: opens on ranked alternatives. */
    replaceFor?: ExerciseReplaceContext;
    /** Opened from the focus view: draws the suggestions as the Replace page's cards. */
    focusStyle?: boolean;
  };
  PresetSearch:
    { selectedExercise?: Exercise; selectionNonce?: number } | undefined;
  WorkoutAdd:
    | {
        session?: PresetSessionResponse;
        preset?: WorkoutPreset;
        date?: string;
        popCount?: number;
        selectedExercise?: Exercise;
        selectionNonce?: number;
        skipDraftLoad?: boolean;
        /** Adds exercises to a synced workout as a linked logged one. */
        addToSynced?: { entryId: string; name: string };
      }
    | undefined;
  ActivityAdd:
    | {
        entry?: IndividualSessionResponse;
        date?: string;
        popCount?: number;
        selectedExercise?: Exercise;
        selectionNonce?: number;
        skipDraftLoad?: boolean;
      }
    | undefined;
  WorkoutDetail: {
    session: PresetSessionResponse;
    selectedExercise?: Exercise;
    selectionNonce?: number;
  };
  ActiveWorkout:
    { selectedExercise?: Exercise; selectionNonce?: number } | undefined;
  // Native modal over ActiveWorkout; reads and reorders the live session.
  WorkoutReorder: undefined;
  // Post-save celebration for a finished live workout. Renders entirely from
  // the store snapshot captured before `clearWorkout()`; only calories arrive
  // via a post-save session refetch.
  WorkoutComplete: {
    session: PresetSessionResponse;
    completedSetIds: CompletedSetMap;
    prSetIds: PrSetMap;
    startedAt: number | null;
    finishedAt: number;
    // Update-preset prompt inputs, snapshotted with the rest because the
    // store is cleared before this screen mounts. The config id scopes the
    // numeric preset id to the server it lives on; plannedSetValues backfills
    // skipped sets with their programmed values.
    sourcePresetId: number | null;
    sourceServerConfigId: string | null;
    plannedSetValues: Record<string, AssumedSetValues>;
    // Set when the workout was finished on the watch: the app-level prompt
    // asks "Update preset?" (on the watch first), so this screen does not.
    presetCheckHandledElsewhere?: boolean;
    // The rest of the live placeholder inputs, so the prompt can ignore
    // values the ramp or progression filled in. Optional: older snapshots.
    previousSessionSets?: Record<string, ExerciseRecentSessionSet[]>;
    earlierSessionSets?: Record<string, ExerciseRecentSessionSet[][]>;
    exerciseConfigs?: Record<string, LiveExerciseConfig>;
    weightUnit?: 'kg' | 'lbs';
    workoutFormat?: WorkoutFormat;
    timeCapSeconds?: number | null;
    intervalRoundsCompleted?: number;
    intervalRepsCompleted?: number;
    intervalStatus?: 'rx' | 'scaled';
    intervalScalingNotes?: string;
    splitSummary?: SessionSplitSummary;
    splitTargetSeconds?: number;
    /** Finished from the focus view: the summary is drawn as the Phone-Summary board. */
    focusStyle?: boolean;
  };
  ActivityDetail: { session: IndividualSessionResponse };
  TrimActivity: { entryId: string };
  FastingDetail: undefined;
  FastingSettings: SettingsTargetParams;
  MindfulnessDetail: { selectedDate?: string } | undefined;
  /** Logs a mindful session for `date`, or edits `session` when one is passed. */
  MindfulnessLog:
    { date?: string; session?: MindfulnessSessionResponse } | undefined;
  /** A day of bowel movements (#4798). */
  Bowel: { date?: string } | undefined;
  /** Logs a movement for `date`, or edits `entry`. */
  BowelLog:
    | {
        date?: string;
        entry?: BowelMovementResponse;
        /** Preselects a type; the home screen widget passes it. */
        bristolType?: number;
      }
    | undefined;
  /** A day of oral care (#1862): the goal, streak and sessions. */
  OralCare: { date?: string } | undefined;
  /**
   * Logs an oral care session for `date`, or edits `session`. `careType`
   * preselects a type and `startTimer` opens the brushing timer at once.
   */
  OralCareLog:
    | {
        date?: string;
        session?: OralCareSessionResponse;
        careType?: OralCareType;
        startTimer?: boolean;
      }
    | undefined;
  SleepDetail: { entryId: string; day: string };
  /** `coachId` opens a coach's thread (#2013); omitted is the Sparky chat. */
  Chat: { coachId?: string | null } | undefined;
  ChatSettings: SettingsTargetParams;
  Logs: undefined;
  Sync: undefined;
  ImportHistory: undefined;
  MeasurementsAdd:
    { date?: string; guidedCheckIn?: GuidedCheckInParams } | undefined;
  /**
   * Progress photos: one day's three angles with their management, over a
   * timeline of every check-in photo with that day's weight. `date` picks the
   * day the screen opens on.
   */
  ProgressPhotos:
    { date?: string; guidedCheckIn?: GuidedCheckInParams } | undefined;
  /** Side-by-side comparison of two days for one angle. */
  ProgressPhotoCompare: { angle?: PhotoType } | undefined;
  /** Cross-fading time-lapse of every photo for one angle, oldest to newest. */
  ProgressPhotoTimelapse: { angle?: PhotoType } | undefined;
  CalorieSettings: SettingsTargetParams;
  /**
   * Without params this edits today's goals. `presetId` edits that goal
   * preset; `newPreset` starts a new one from today's goals.
   */
  Goals: { presetId?: string; newPreset?: boolean } | undefined;
  WeeklyGoalPlanEdit: { planId?: string } | undefined;
  MealTypeSettings: undefined;
  Equipment: undefined;
  Shoes: undefined;
  ShoeForm: { shoeId?: string };
  Bikes: undefined;
  BikeForm: { bikeId?: string };
  BikeDetail: { bikeId: string };
  BikeComponentForm: { bikeId: string; componentId?: string };
  PlateInventory: undefined;
  RepCamera: {
    exerciseId?: string;
    exerciseName: string;
    /** The active workout's exercise to log the set against. */
    entryId?: string;
    /** Recording a guide rather than a set. */
    teach?: boolean;
  };
  MovementGuide: { exerciseId: string; exerciseName: string };
  MovementReview: { exerciseId?: string; exerciseName: string };
  Machines: undefined;
  MachineForm: { machineId?: string };
  Gyms: undefined;
  GymForm: { gymId?: string };
  FoodSettings: SettingsTargetParams;
  CustomNutrients: undefined;
  CustomNutrientForm: { nutrientId?: string } | undefined;
  NutrientDisplaySettings: undefined;
  AllergenSettings: undefined;
  DashboardSettings: SettingsTargetParams;
  DashboardPages: undefined;
  DashboardPageEditor: { pageId?: string };
  HealthTrendsSettings: undefined;
  CoachSettings: SettingsTargetParams;
  WatchSettings: SettingsTargetParams;
  WatchComplications: undefined;
  WatchComplicationEdit: { complicationId?: string } | undefined;
  AddMenuSettings: SettingsTargetParams;
  AppIconShortcutsSettings: SettingsTargetParams;
  DiarySettings: SettingsTargetParams;
  OfflineSettings: SettingsTargetParams;
  CustomCategories: undefined;
  CustomCategoryEdit: { categoryId?: string; asRoutine?: boolean } | undefined;
  WorkoutSettings: SettingsTargetParams;
  WarmupSettings: SettingsTargetParams;
  TreadmillSettings: { settingId?: string } | undefined;
  RunWindowSettings: { settingId?: string } | undefined;
  HeartRateZonesSettings: SettingsTargetParams;
  ServerSettings: SettingsTargetParams;
  PasskeySettings: undefined;
  ChangePassword: undefined;
  AppSettings: SettingsTargetParams;
  NotificationSettings: SettingsTargetParams;
  About: undefined;
  WhatsNew: undefined;
  MedicationsList: undefined;
  MedicationAdherence: undefined;
  MedicationEntryEdit: { entry: MedicationEntry };
  MedicationDetail: { medicationId: string };
  MedicationForm: {
    medicationId?: string;
    isSupplement?: boolean;
    /** Set by the barcode scanner when it returns a code. */
    pendingScannedBarcode?: string;
    scannedBarcodeNonce?: number;
  };
  MedicationScheduleForm: { medicationId: string; scheduleId?: string };
  Glp1Tracker: { medicationId: string };
  Glp1PenForm: { medicationId: string; penId?: string };
  Glp1TitrationForm: { medicationId: string; stepId?: string };
  SymptomLog:
    | {
        entryId?: string;
        symptomId?: string;
        isOngoing?: boolean;
        date?: string;
      }
    | undefined;
  MoodLog:
    | { date?: string; checkinId?: string; guidedCheckIn?: GuidedCheckInParams }
    | undefined;
  MoodDay: { date?: string } | undefined;
  SymptomHistory: { symptomId?: string } | undefined;
  SymptomEpisodeDetail: { entryId: string };
  ManageSymptoms: undefined;
  SymptomDefinitionEditor: { definitionId?: string } | undefined;
};

declare global {
  namespace ReactNavigation {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface RootParamList extends RootStackParamList {}
  }
}

export type RootStackScreenProps<T extends keyof RootStackParamList> =
  NativeStackScreenProps<RootStackParamList, T>;

/**
 * How a reviewed photo estimate is saved.
 *
 * The two ingredient options render an identical diary row; they differ only in
 * whether a reusable meal template is created, which is what lets the plate be
 * re-logged later without another photo.
 */
export type SaveMode = 'ingredients_and_meal' | 'ingredients_only' | 'one_food';

export type FoodPhotoFlowParamList = {
  Describe: {
    date?: string;
    mealTypeId?: string;
    initialDescription?: string;
    initialTotalWeight?: string;
    initialWeightUnit?: 'g' | 'oz';
  };
  Improve: {
    date?: string;
    photo: { uri: string; mimeType?: string };
    photos?: { uri: string; mimeType?: string }[];
    initialDescription?: string;
    initialTotalWeight?: string;
    initialWeightUnit?: 'g' | 'oz';
    /** ARKit table-plane scale measured when the photo was captured (#3131). */
    scaleContext?: FoodPhotoScaleContext;
    /** Taken with the AR camera, but the table could not be measured. */
    scaleMissing?: boolean;
    /** Preserved when the photo flow was started from a meal detail screen. */
    mealTypeId?: string;
  };
  EstimateReview: {
    date?: string;
    estimate: FoodPhotoEstimateResponse;
    /** The photos the estimate was made from, attached to what gets logged. */
    photoUris?: string[];
    request: {
      description?: string;
      totalWeight?: number;
      weightUnit?: 'g' | 'oz';
      scaleContext?: FoodPhotoScaleContext;
    };
    /** Preserved when the photo flow was started from a meal detail screen. */
    mealTypeId?: string;
  };
  /**
   * Discriminated on `mode`, because the two log shapes carry genuinely
   * different data: `combined` is the original single-food path, `grouped`
   * carries the reviewed ingredient rows straight to the batch log endpoint.
   */
  LogEntry:
    | {
        date?: string;
        /** Preselected meal type when the flow was started from a meal detail. */
        mealTypeId?: string;
        /** The photos the estimate was made from, attached to the diary entry. */
        photoUris?: string[];
        mode: 'combined';
        saveFoodPayload: SaveFoodPayload;
      }
    | {
        date?: string;
        mealTypeId?: string;
        /** The photos the estimate was made from, attached to the logged meal. */
        photoUris?: string[];
        mode: 'grouped';
        /** Meal name for the ad-hoc food_entry_meals parent. */
        mealName: string;
        description?: string;
        notes?: string;
        ingredients: FoodPhotoLogItem[];
        /** Also save the plate as a reusable meal template. */
        saveAsMeal: boolean;
        /**
         * How the dish divides and how much of it is being logged. `ingredients`
         * always describes the WHOLE dish; the server logs
         * `consumedQuantity / (servingSize * totalServings)` of it and keeps the
         * whole dish in the reusable meal.
         */
        servingSize: number;
        servingUnit: string;
        totalServings: number;
        consumedQuantity: number;
        /**
         * Nutrition as reviewed, for the confirmation recap. Items matched to a
         * saved food carry no nutrition of their own (the server snapshots it
         * from the database), so the recap cannot be summed from `ingredients`.
         */
        nutrition: {
          grams: number;
          calories: number;
          protein: number;
          carbs: number;
          fat: number;
          fiber: number;
          sugars: number;
        };
      };
};

export type FoodPhotoFlowScreenProps<T extends keyof FoodPhotoFlowParamList> =
  NativeStackScreenProps<FoodPhotoFlowParamList, T>;
