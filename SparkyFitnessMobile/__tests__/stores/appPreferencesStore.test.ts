import AsyncStorage from '@react-native-async-storage/async-storage';
import * as dashboardImages from '../../src/services/dashboardImages';
import { HEALTH_TREND_KEYS } from '../../src/constants/healthTrends';
import { REPORT_KEYS } from '../../src/constants/reports';
import { WATCH_PAGE_KEYS } from '../../src/constants/watchPages';
import {
  useAppPreferencesStore,
  PREFERENCE_DEFAULTS,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';

import {
  defaultDashboardLayout,
  newDashboardCard,
  openingDashboardPage,
} from '../../src/utils/dashboardLayout';

describe('appPreferencesStore', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    await __resetAppPreferencesStoreForTests();
  });

  describe('defaults', () => {
    it('starts with all expected defaults', () => {
      const state = useAppPreferencesStore.getState();
      expect(state.hapticsEnabled).toBe(true);
      expect(state.soundsEnabled).toBe(true);
      expect(state.notificationsEnabled).toBe(true);
      expect(
        state.dashboardLayout.pages[0].cards.map((card) => card.cardKey)
      ).toEqual(expect.arrayContaining(['hydration', 'fasting', 'askSparky']));
      expect(state.liquidGlassTabBarEnabled).toBe(false);
      expect(state.activeWorkoutMetricColumn).toBe('rpe');
      expect(state.diarySummaryVisible).toBe(false);
      expect(state.diarySummaryExpanded).toBe(false);
      expect(state.defaultRestSec).toBe(90);
      expect(state.watchRpeEnabled).toBe(true);
      expect(state.focusCelebrateRecords).toBe(true);
      expect(state.languagePreference).toBe('system');
      expect(state.restTimerSoundEnabled).toBe(true);
    });
  });

  describe('setters', () => {
    it('updates each preference independently', () => {
      const store = useAppPreferencesStore.getState();

      store.setSoundsEnabled(false);
      expect(useAppPreferencesStore.getState().soundsEnabled).toBe(false);
      expect(useAppPreferencesStore.getState().hapticsEnabled).toBe(true);

      store.setHapticsEnabled(false);
      expect(useAppPreferencesStore.getState().hapticsEnabled).toBe(false);

      store.setLiquidGlassTabBarEnabled(true);
      expect(useAppPreferencesStore.getState().liquidGlassTabBarEnabled).toBe(
        true
      );

      store.setActiveWorkoutMetricColumn('e1rm');
      expect(useAppPreferencesStore.getState().activeWorkoutMetricColumn).toBe(
        'e1rm'
      );

      store.setDiarySummaryVisible(true);
      expect(useAppPreferencesStore.getState().diarySummaryVisible).toBe(true);
      expect(useAppPreferencesStore.getState().diarySummaryExpanded).toBe(
        false
      );

      store.setDiarySummaryExpanded(true);
      expect(useAppPreferencesStore.getState().diarySummaryExpanded).toBe(true);

      store.setDefaultRestSec(120);
      expect(useAppPreferencesStore.getState().defaultRestSec).toBe(120);

      store.setLanguagePreference('pl');
      expect(useAppPreferencesStore.getState().languagePreference).toBe('pl');

      store.setRestTimerSoundEnabled(false);
      expect(useAppPreferencesStore.getState().restTimerSoundEnabled).toBe(
        false
      );
    });
  });

  describe('add menu row styles', () => {
    it('keeps a choice that differs from the default and drops one that matches it', () => {
      const { setAddMenuRowStyle } = useAppPreferencesStore.getState();

      setAddMenuRowStyle('mood', 'action');
      expect(useAppPreferencesStore.getState().addMenuRowStyles).toEqual({
        mood: 'action',
      });

      // Mood's own style is a pair.
      setAddMenuRowStyle('mood', 'compact');
      expect(useAppPreferencesStore.getState().addMenuRowStyles).toEqual({});
    });

    it('is cleared by resetting the menu', () => {
      useAppPreferencesStore.getState().setAddMenuRowStyle('mood', 'list');
      useAppPreferencesStore.getState().resetAddMenu();

      expect(useAppPreferencesStore.getState().addMenuRowStyles).toEqual({});
    });
  });

  describe('opt-in sync items in the add menu (#3621)', () => {
    it('starts with none turned on', () => {
      expect(useAppPreferencesStore.getState().shownOptInAddMenuItems).toEqual(
        []
      );
    });

    it('turns a sync item on and off through the same switch the rows use', () => {
      const { setAddMenuItemHidden } = useAppPreferencesStore.getState();
      setAddMenuItemHidden('sync:garmin', false);
      expect(useAppPreferencesStore.getState().shownOptInAddMenuItems).toEqual([
        'sync:garmin',
      ]);
      // The hidden list is for the items that show by default.
      expect(useAppPreferencesStore.getState().hiddenAddMenuItems).toEqual([]);

      setAddMenuItemHidden('sync:garmin', true);
      expect(useAppPreferencesStore.getState().shownOptInAddMenuItems).toEqual(
        []
      );
    });

    it('still hides an ordinary item through the hidden list', () => {
      useAppPreferencesStore.getState().setAddMenuItemHidden('mood', true);
      expect(useAppPreferencesStore.getState().hiddenAddMenuItems).toEqual([
        'mood',
      ]);
      expect(useAppPreferencesStore.getState().shownOptInAddMenuItems).toEqual(
        []
      );
    });

    it('turns on a sync item given a card, and a card slot is never filled with one', () => {
      useAppPreferencesStore
        .getState()
        .setAddMenuCards(['sync:hevy', 'food', 'exercise', 'measurements']);
      expect(useAppPreferencesStore.getState().shownOptInAddMenuItems).toEqual([
        'sync:hevy',
      ]);
    });

    it('is cleared by resetting the menu', () => {
      useAppPreferencesStore.getState().setAddMenuItemHidden('syncAll', false);
      useAppPreferencesStore.getState().resetAddMenu();
      expect(useAppPreferencesStore.getState().shownOptInAddMenuItems).toEqual(
        []
      );
    });
  });

  describe('health trend preferences', () => {
    it('defaults to the full registry order with nothing hidden', () => {
      const state = useAppPreferencesStore.getState();

      expect(state.healthTrendOrder).toEqual([...HEALTH_TREND_KEYS]);
      expect(state.hiddenHealthTrends).toEqual([]);
    });

    it('writes order and hidden keys independently with new setters', () => {
      const store = useAppPreferencesStore.getState();
      store.setHealthTrendOrder(['weight', 'sleep', 'steps']);
      expect(useAppPreferencesStore.getState().healthTrendOrder).toEqual([
        'weight',
        'sleep',
        'steps',
      ]);

      store.setHealthTrendHidden('steps', true);
      expect(useAppPreferencesStore.getState().hiddenHealthTrends).toEqual([
        'steps',
      ]);

      store.setHealthTrendHidden('steps', false);
      expect(useAppPreferencesStore.getState().hiddenHealthTrends).toEqual([]);
    });

    it('backfills both fields from a persisted blob written before they existed', async () => {
      // Proves the shallow-merge rehydrate covers these keys, so registering them
      // needed no STORE_VERSION bump.
      const withoutHealthTrends = { ...PREFERENCE_DEFAULTS } as Record<
        string,
        unknown
      >;
      delete withoutHealthTrends.healthTrendOrder;
      delete withoutHealthTrends.hiddenHealthTrends;
      await AsyncStorage.setItem(
        '@SparkyFitness/app-preferences',
        JSON.stringify({
          state: { ...withoutHealthTrends, soundsEnabled: false },
          version: 1,
        })
      );

      await useAppPreferencesStore.persist.rehydrate();

      const state = useAppPreferencesStore.getState();
      expect(state.soundsEnabled).toBe(false); // persisted values honoured
      expect(state.healthTrendOrder).toEqual([...HEALTH_TREND_KEYS]);
      expect(state.hiddenHealthTrends).toEqual([]);
    });
  });

  describe('focus the next set when a rest ends (#3581)', () => {
    it('stays on for a persisted blob written before the setting existed', async () => {
      const withoutSetting = { ...PREFERENCE_DEFAULTS } as Record<
        string,
        unknown
      >;
      delete withoutSetting.focusNextSetOnRestEnd;
      await AsyncStorage.setItem(
        '@SparkyFitness/app-preferences',
        JSON.stringify({
          state: { ...withoutSetting, soundsEnabled: false },
          version: 1,
        })
      );

      await useAppPreferencesStore.persist.rehydrate();

      const state = useAppPreferencesStore.getState();
      expect(state.soundsEnabled).toBe(false);
      expect(state.focusNextSetOnRestEnd).toBe(true);
    });

    it('persists the choice', async () => {
      useAppPreferencesStore.getState().setFocusNextSetOnRestEnd(false);
      await useAppPreferencesStore.persist.rehydrate();
      expect(useAppPreferencesStore.getState().focusNextSetOnRestEnd).toBe(
        false
      );
    });
  });

  describe('report preferences', () => {
    it('defaults to every report, nothing hidden, opening on 30 days', () => {
      const state = useAppPreferencesStore.getState();
      expect(state.reportOrder).toEqual([...REPORT_KEYS]);
      expect(state.hiddenReports).toEqual([]);
      expect(state.hiddenReportSections).toEqual([]);
      expect(state.reportDefaultRange).toBe('30d');
    });

    it('hides and shows reports and sections without duplicates', () => {
      const store = useAppPreferencesStore.getState();
      store.setReportHidden('mood', true);
      store.setReportHidden('mood', true);
      store.setReportSectionHidden('sleep.stages', true);
      store.setReportSectionHidden('sleep.stages', true);
      expect(useAppPreferencesStore.getState().hiddenReports).toEqual(['mood']);
      expect(useAppPreferencesStore.getState().hiddenReportSections).toEqual([
        'sleep.stages',
      ]);

      store.setReportHidden('mood', false);
      store.setReportSectionHidden('sleep.stages', false);
      expect(useAppPreferencesStore.getState().hiddenReports).toEqual([]);
      expect(useAppPreferencesStore.getState().hiddenReportSections).toEqual(
        []
      );
    });

    it('shows the original six nutrient averages until the user picks', () => {
      const state = useAppPreferencesStore.getState();
      expect(state.shownReportNutrients).toEqual([
        'dietary_fiber',
        'sugars',
        'sodium',
        'water_ml',
        'caffeine_mg',
        'alcohol_g',
      ]);
      expect(state.reportNutrientOrder).toEqual([]);

      state.setReportNutrientShown('Creatine', true);
      state.setReportNutrientShown('Creatine', true);
      state.setReportNutrientShown('sugars', false);
      expect(
        useAppPreferencesStore
          .getState()
          .shownReportNutrients.filter((key) => key === 'Creatine')
      ).toHaveLength(1);
      expect(
        useAppPreferencesStore.getState().shownReportNutrients
      ).not.toContain('sugars');
    });

    it('reset puts every report setting back to its default', () => {
      const store = useAppPreferencesStore.getState();
      store.setReportOrder(['mood', 'nutrition', 'sleep', 'exercise']);
      store.setReportHidden('sleep', true);
      store.setReportDefaultRange('7d');
      store.setReportSectionHidden('nutrition.goal', true);

      store.resetReportCustomization();

      const state = useAppPreferencesStore.getState();
      expect(state.reportOrder).toEqual([...REPORT_KEYS]);
      expect(state.hiddenReports).toEqual([]);
      expect(state.reportDefaultRange).toBe('30d');
      expect(state.hiddenReportSections).toEqual([]);
    });
  });

  describe('watch page preferences', () => {
    it('defaults to every page, in the order the watch shipped with', () => {
      const state = useAppPreferencesStore.getState();
      expect(state.watchPageOrder).toEqual([...WATCH_PAGE_KEYS]);
      expect(state.hiddenWatchPages).toEqual([]);
    });

    it('writes order and hidden pages independently', () => {
      const store = useAppPreferencesStore.getState();
      store.setWatchPageOrder(['workout', 'goals', 'water', 'entry', 'trend']);
      expect(useAppPreferencesStore.getState().watchPageOrder[0]).toBe(
        'workout'
      );

      store.setWatchPageHidden('trend', true);
      store.setWatchPageHidden('trend', true);
      expect(useAppPreferencesStore.getState().hiddenWatchPages).toEqual([
        'trend',
      ]);

      store.setWatchPageHidden('trend', false);
      expect(useAppPreferencesStore.getState().hiddenWatchPages).toEqual([]);
    });

    it('shows the three macros on the Goals page until the wearer picks', () => {
      const store = useAppPreferencesStore.getState();
      expect(store.shownWatchNutrients).toEqual(['protein', 'carbs', 'fat']);

      store.setWatchNutrientShown('sodium', true);
      store.setWatchNutrientShown('fat', false);
      expect(useAppPreferencesStore.getState().shownWatchNutrients).toEqual([
        'protein',
        'carbs',
        'sodium',
      ]);
    });
  });

  describe('Dashboard layout migration', () => {
    it('upgrades the default v2 order to the default v3 page with Body Battery & Stress', async () => {
      const dashboardCardOrder = [
        'calorieRing',
        'dailyScores',
        'bodyBatteryStress',
        'askSparky',
        'macros',
        'exercise',
        'trainingLoad',
        'hydration',
        'caffeine',
        'bloodAlcohol',
        'fasting',
        'cycle',
        'medications',
        'symptoms',
        'mood',
        'progressPhotos',
        'healthTrends',
        'mindfulness',
        'oralCare',
        'bowel',
        'routines',
        'labResults',
        'challenges',
        'achievements',
      ];
      await AsyncStorage.setItem(
        '@SparkyFitness/app-preferences',
        JSON.stringify({ version: 2, state: { dashboardCardOrder } })
      );
      await useAppPreferencesStore.persist.rehydrate();
      const { dashboardLayout } = useAppPreferencesStore.getState();
      expect(dashboardLayout).toEqual(defaultDashboardLayout());
      expect(dashboardLayout.pages[0].cards[2].cardKey).toBe(
        'bodyBatteryStress'
      );
    });

    it.each([true, false])(
      'keeps the v2 Body Battery & Stress visibility (%s) and order',
      async (visible) => {
        await AsyncStorage.setItem(
          '@SparkyFitness/app-preferences',
          JSON.stringify({
            version: 2,
            state: {
              dashboardCardOrder: [
                'hydration',
                'bodyBatteryStress',
                'calorieRing',
              ],
              bodyBatteryStressCardVisible: visible,
              chatTimestampsVisible: false,
            },
          })
        );
        await useAppPreferencesStore.persist.rehydrate();
        const state = useAppPreferencesStore.getState();
        expect(state.dashboardLayout.isCustomized).toBe(true);
        const keys = state.dashboardLayout.pages[0].cards.map(
          (card) => card.cardKey
        );
        expect(keys.slice(0, visible ? 3 : 2)).toEqual(
          visible
            ? ['hydration', 'bodyBatteryStress', 'calorieRing']
            : ['hydration', 'calorieRing']
        );
        expect(keys.includes('bodyBatteryStress')).toBe(visible);
        expect(state.chatTimestampsVisible).toBe(false);
        state.setChatTimestampsVisible(true);
        await useAppPreferencesStore.persist.rehydrate();
        expect(useAppPreferencesStore.getState().chatTimestampsVisible).toBe(
          true
        );
      }
    );

    it('reopens an existing v3 layout on the last used page with its IDs and settings intact', async () => {
      const layout = defaultDashboardLayout();
      layout.isCustomized = true;
      layout.openingMode = 'lastUsed';
      layout.lastUsedPageId = 'training';
      layout.pages[0].cards = [newDashboardCard('hydration')];
      layout.pages.push({
        id: 'training',
        name: 'Training',
        icon: { type: 'symbol', name: 'fitness' },
        cards: [
          {
            ...newDashboardCard('dailyScores', 2, {
              columnSpan: 2,
              rowSpan: 2,
            }),
            settings: { showTitle: false, primary: 'sleep', days: '30' },
          },
        ],
      });
      await AsyncStorage.setItem(
        '@SparkyFitness/app-preferences',
        JSON.stringify({
          version: 3,
          state: {
            dashboardLayout: {
              ...layout,
              pages: [
                layout.pages[0],
                {
                  ...layout.pages[1],
                  cards: [
                    newDashboardCard('dailyScores'),
                    { ...layout.pages[1].cards[0], cardKey: 'dailyScoresV2' },
                  ],
                },
              ],
            },
          },
        })
      );
      await useAppPreferencesStore.persist.rehydrate();
      const { dashboardLayout } = useAppPreferencesStore.getState();
      expect(dashboardLayout).toEqual(layout);
      expect(openingDashboardPage(dashboardLayout)).toBe('training');
    });

    it('persists page assignments and leaves unrelated preferences intact', async () => {
      const store = useAppPreferencesStore.getState();
      store.setSoundsEnabled(false);
      await store.updateDashboardLayout((layout) => ({
        ...layout,
        isCustomized: true,
        pages: layout.pages.map((page) => ({
          ...page,
          cards: page.cards.filter(({ cardKey }) => cardKey !== 'symptoms'),
        })),
      }));
      const raw = await AsyncStorage.getItem('@SparkyFitness/app-preferences');
      const parsed = JSON.parse(raw!);
      expect(parsed.state.soundsEnabled).toBe(false);
      expect(
        parsed.state.dashboardLayout.pages[0].cards.map(
          ({ cardKey }: { cardKey: string }) => cardKey
        )
      ).not.toContain('symptoms');
    });

    it('restores the original layout when its storage write fails', async () => {
      const store = useAppPreferencesStore.getState();
      const before = store.dashboardLayout;
      const write = jest.mocked(AsyncStorage.setItem);
      write.mockRejectedValueOnce(new Error('cannot write'));
      await expect(
        store.updateDashboardLayout((layout) => ({
          ...layout,
          isCustomized: true,
          pages: [{ ...layout.pages[0], name: 'Updated' }],
        }))
      ).rejects.toThrow('cannot write');
      expect(useAppPreferencesStore.getState().dashboardLayout).toBe(before);
    });

    it('keeps an icon through a failed write and cleans it after a successful retry', async () => {
      const store = useAppPreferencesStore.getState();
      await store.updateDashboardLayout((layout) => ({
        ...layout,
        pages: [
          {
            ...layout.pages[0],
            icon: { type: 'image', id: 'existing-icon' },
          },
        ],
      }));
      await store.updateDashboardLayout((layout) => layout);
      const removeImage = jest.spyOn(dashboardImages, 'deleteDashboardImage');
      let rejectWrite!: (error: Error) => void;
      const stalled = new Promise<void>((_resolve, reject) => {
        rejectWrite = reject;
      });
      const write = jest.mocked(AsyncStorage.setItem);
      write.mockImplementationOnce(() => stalled);
      const reset = store.updateDashboardLayout(defaultDashboardLayout);
      const retry = store.updateDashboardLayout(defaultDashboardLayout);
      const failed = expect(reset).rejects.toThrow('cannot write');

      expect(
        useAppPreferencesStore.getState().dashboardLayout.pages[0].icon
      ).toEqual({ type: 'image', id: 'existing-icon' });
      expect(removeImage).not.toHaveBeenCalled();
      rejectWrite(new Error('cannot write'));
      await failed;
      await retry;
      expect(removeImage).toHaveBeenCalledTimes(1);
      expect(removeImage).toHaveBeenCalledWith('existing-icon');
      removeImage.mockRestore();
    });

    it('upgrades the legacy order and switches without applying the watch migration again', async () => {
      await AsyncStorage.setItem(
        '@SparkyFitness/app-preferences',
        JSON.stringify({
          version: 2,
          state: {
            dashboardCardOrder: ['hydration', 'macros'],
            macrosCardVisible: false,
            watchLargerText: true,
            watchNewWorkout: false,
          },
        })
      );
      await useAppPreferencesStore.persist.rehydrate();
      const state = useAppPreferencesStore.getState();
      expect(state.dashboardLayout.isCustomized).toBe(true);
      expect(state.dashboardLayout.pages[0].cards[0].cardKey).toBe('hydration');
      expect(
        state.dashboardLayout.pages[0].cards.map((card) => card.cardKey)
      ).not.toContain('macros');
      expect(state.watchNewWorkout).toBe(false);
      const raw = await AsyncStorage.getItem('@SparkyFitness/app-preferences');
      expect(JSON.parse(raw!).state).not.toHaveProperty('dashboardCardOrder');
    });
  });

  describe('activeWorkoutMetricColumn backfill', () => {
    it('falls back to the default when an older persisted blob lacks the key', async () => {
      const withoutMetricColumn = { ...PREFERENCE_DEFAULTS } as Record<
        string,
        unknown
      >;
      delete withoutMetricColumn.activeWorkoutMetricColumn;
      await AsyncStorage.setItem(
        '@SparkyFitness/app-preferences',
        JSON.stringify({
          state: { ...withoutMetricColumn, soundsEnabled: false },
          version: 1,
        })
      );

      await useAppPreferencesStore.persist.rehydrate();

      const state = useAppPreferencesStore.getState();
      expect(state.soundsEnabled).toBe(false); // persisted values honoured
      expect(state.activeWorkoutMetricColumn).toBe('rpe'); // shallow-merge backfill
    });
  });

  describe('larger text and the retired original workout page setting', () => {
    const persist = async (state: Record<string, unknown>, version = 1) => {
      await AsyncStorage.setItem(
        '@SparkyFitness/app-preferences',
        JSON.stringify({
          state: { ...PREFERENCE_DEFAULTS, ...state },
          version,
        })
      );
      await useAppPreferencesStore.persist.rehydrate();
    };

    it('keeps larger text as its own setting and turns the new view on for the larger text workout page', async () => {
      await persist({ watchLargerText: true, watchClassicWorkout: false });
      const state = useAppPreferencesStore.getState();
      expect(state.watchLargerText).toBe(true);
      expect(state.watchNewWorkout).toBe(true);
    });

    it('leaves the new view off when the original page was kept or larger text was off', async () => {
      await persist({ watchLargerText: true, watchClassicWorkout: true });
      expect(useAppPreferencesStore.getState().watchLargerText).toBe(true);
      expect(useAppPreferencesStore.getState().watchNewWorkout).toBe(false);
      await persist({ watchLargerText: false, watchClassicWorkout: false });
      expect(useAppPreferencesStore.getState().watchLargerText).toBe(false);
      expect(useAppPreferencesStore.getState().watchNewWorkout).toBe(false);
    });

    it('drops the old original page key on the next write and keeps larger text', async () => {
      await persist({ watchLargerText: true, watchClassicWorkout: false });
      useAppPreferencesStore.getState().setWatchWorkoutCountdown(3);
      const raw = await AsyncStorage.getItem('@SparkyFitness/app-preferences');
      const parsed = JSON.parse(raw!);
      expect(parsed.state).not.toHaveProperty('watchClassicWorkout');
      expect(parsed.state.watchLargerText).toBe(true);
      expect(parsed.state.watchNewWorkout).toBe(true);
      expect(parsed.state.watchWorkoutCountdown).toBe(3);
      expect(parsed.version).toBe(3);
    });
  });

  describe('the countdown before holds setting', () => {
    it('defaults to on, including for a blob saved before it existed', async () => {
      const { watchHoldCountdown: _omit, ...withoutKey } = PREFERENCE_DEFAULTS;
      await AsyncStorage.setItem(
        '@SparkyFitness/app-preferences',
        JSON.stringify({ state: withoutKey, version: 1 })
      );
      await useAppPreferencesStore.persist.rehydrate();
      expect(useAppPreferencesStore.getState().watchHoldCountdown).toBe(true);
    });

    it('persists when turned off', async () => {
      useAppPreferencesStore.getState().setWatchHoldCountdown(false);
      const raw = await AsyncStorage.getItem('@SparkyFitness/app-preferences');
      expect(JSON.parse(raw!).state.watchHoldCountdown).toBe(false);
    });
  });

  describe('the retired guided check-in setting', () => {
    // Quick Actions shows or hides Check-In like any other item now.
    it('keeps the rest of an older blob and drops the setting on the next write', async () => {
      await AsyncStorage.setItem(
        '@SparkyFitness/app-preferences',
        JSON.stringify({
          state: {
            ...PREFERENCE_DEFAULTS,
            soundsEnabled: false,
            guidedCheckInEnabled: true,
          },
          version: 1,
        })
      );
      await useAppPreferencesStore.persist.rehydrate();
      expect(useAppPreferencesStore.getState().soundsEnabled).toBe(false);

      useAppPreferencesStore.getState().setDiarySummaryVisible(true);

      const raw = await AsyncStorage.getItem('@SparkyFitness/app-preferences');
      const parsed = JSON.parse(raw!);
      expect(parsed.state).not.toHaveProperty('guidedCheckInEnabled');
      expect(parsed.state.diarySummaryVisible).toBe(true);
      expect(parsed.state.soundsEnabled).toBe(false);
    });
  });

  describe('legacy per-key migration', () => {
    it('picks up legacy @HealthConnect:* values when no combined key exists', async () => {
      // Pre-seed some legacy per-key AsyncStorage entries as if the user had
      // previously saved them with the old booleanPreference factory.
      await AsyncStorage.setItem('@HealthConnect:soundsEnabled', 'false');
      await AsyncStorage.setItem('@HealthConnect:hapticsEnabled', 'false');
      await AsyncStorage.setItem(
        '@HealthConnect:liquidGlassTabBarEnabled',
        'true'
      );

      // Force re-hydration from storage (simulates cold-start with legacy data).
      await useAppPreferencesStore.persist.rehydrate();

      const state = useAppPreferencesStore.getState();
      expect(state.soundsEnabled).toBe(false);
      expect(state.hapticsEnabled).toBe(false);
      expect(state.liquidGlassTabBarEnabled).toBe(true);
      // Unset legacy keys fall back to store defaults.
      expect(state.notificationsEnabled).toBe(true);
      expect(
        state.dashboardLayout.pages[0].cards.map((card) => card.cardKey)
      ).toEqual(expect.arrayContaining(['hydration', 'fasting', 'askSparky']));
    });

    it('uses store defaults when no legacy keys and no combined key exist', async () => {
      // Nothing in storage — clean install.
      await useAppPreferencesStore.persist.rehydrate();

      const state = useAppPreferencesStore.getState();
      expect(state).toMatchObject(PREFERENCE_DEFAULTS);
    });

    it('ignores legacy keys once the combined key has been written', async () => {
      // Combined store key already present (user upgraded, already migrated).
      const combinedValue = JSON.stringify({
        state: { ...PREFERENCE_DEFAULTS, soundsEnabled: false },
        version: 1,
      });
      await AsyncStorage.setItem(
        '@SparkyFitness/app-preferences',
        combinedValue
      );

      // Legacy key has a different value — should be ignored.
      await AsyncStorage.setItem('@HealthConnect:soundsEnabled', 'true');

      await useAppPreferencesStore.persist.rehydrate();

      expect(useAppPreferencesStore.getState().soundsEnabled).toBe(false);
    });
  });

  describe('focus workout view', () => {
    it('defaults to an expanded focus photo', () => {
      const state = useAppPreferencesStore.getState();
      expect(state.focusMediaDefault).toBe('expanded');
    });

    it('updates and persists the preference', async () => {
      const store = useAppPreferencesStore.getState();
      store.setFocusMediaDefault('minimized');
      expect(useAppPreferencesStore.getState().focusMediaDefault).toBe(
        'minimized'
      );

      const raw = await AsyncStorage.getItem('@SparkyFitness/app-preferences');
      const parsed = JSON.parse(raw!);
      expect(parsed.state.focusMediaDefault).toBe('minimized');
    });

    it('falls back to the defaults when an older persisted blob lacks the keys', async () => {
      const legacy = { ...PREFERENCE_DEFAULTS } as Record<string, unknown>;
      delete legacy.focusMediaDefault;
      await AsyncStorage.setItem(
        '@SparkyFitness/app-preferences',
        JSON.stringify({
          state: { ...legacy, soundsEnabled: false },
          version: 1,
        })
      );

      await useAppPreferencesStore.persist.rehydrate();

      const state = useAppPreferencesStore.getState();
      expect(state.soundsEnabled).toBe(false);
      expect(state.focusMediaDefault).toBe('expanded');
    });
  });
});
