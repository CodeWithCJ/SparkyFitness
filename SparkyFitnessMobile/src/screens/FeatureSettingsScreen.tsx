import {
  SettingsTarget,
  SettingsTargetScrollView,
  NotSearchable,
} from '../components/SettingsTarget';
import type { ReactElement } from 'react';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ActivityIndicator, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import {
  FEATURE_GROUPS,
  FEATURE_KEYS,
  OPTIONAL_FEATURES,
  isFeatureOffered,
  type ChoiceFeatureKey,
  type FeatureGroup,
  type FeatureKey,
} from '@workspace/shared';
import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import Switch from '../components/ui/Switch';
import Button from '../components/ui/Button';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useScreenHeader } from '../hooks/useScreenHeader';
import type { IconName } from '../components/Icon';
import { useSetMobileFeatureChoice } from '../hooks/useFeatureChoices';
import {
  useAchievements,
  useAchievementsServerStatus,
  useLeaveAchievementLeaderboard,
} from '../hooks/useAchievements';
import { useRefetchOnFocus } from '../hooks/useRefetchOnFocus';
import { useCycleSwitch, useMobileFeatures } from '../hooks/useMobileFeatures';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import type {
  RootStackParamList,
  RootStackScreenProps,
} from '../types/navigation';

function groupLabel(t: TFunction, group: FeatureGroup): string {
  switch (group) {
    case 'health':
      return t('featureSettings.groups.health', { defaultValue: 'Health' });
    case 'nutrition':
      return t('featureSettings.groups.nutrition', {
        defaultValue: 'Nutrition',
      });
    case 'training':
      return t('featureSettings.groups.training', {
        defaultValue: 'Training',
      });
    case 'wellbeing':
      return t('featureSettings.groups.wellbeing', {
        defaultValue: 'Wellbeing',
      });
  }
}

/**
 * Cycle tracking: one switch for the whole account, so it also shows or hides
 * cycle on the website. Named like the Cycle & Pregnancy settings row, so
 * discreet mode never says Cycle here either.
 */
function CycleFeatureRows() {
  const { t } = useTranslation();
  const cycle = useCycleSwitch();
  const [accent] = useCSSVariable(['--color-accent-primary']) as [string];

  // Until the settings are known, so is discreet mode: show nothing that
  // could name cycle.
  if (cycle.state === 'loading') {
    return (
      <View
        className="px-4 py-4 items-start"
        accessibilityLabel={t('featureSettings.loading', {
          defaultValue: 'Loading',
        })}
      >
        <ActivityIndicator color={accent} />
      </View>
    );
  }
  if (cycle.state === 'loadFailed') {
    return (
      <View className="px-4 py-3 gap-3 items-start">
        <Text className="text-sm text-text-secondary">
          {t('featureSettings.loadError', {
            defaultValue: 'Could not load this setting.',
          })}
        </Text>
        <Button variant="secondary" onPress={cycle.reload}>
          {t('common.retry', { defaultValue: 'Retry' })}
        </Button>
      </View>
    );
  }

  const discreet = cycle.settings?.discreet_mode === true;
  const title = discreet
    ? t('featureSettings.cycle.discreetTitle', { defaultValue: 'Wellness' })
    : t('featureSettings.cycle.title', { defaultValue: 'Cycle & Pregnancy' });
  const scope = t('featureSettings.cycle.scope', {
    defaultValue: 'One switch for the app and the website.',
  });
  const subtitle = discreet
    ? scope
    : `${t('featureSettings.cycle.description', {
        defaultValue: 'Track periods, fertility and pregnancy.',
      })}\n${scope}`;

  return (
    <>
      <NotSearchable reason="the caller wraps each feature">
        <SettingsRow
          icon="wellness"
          title={title}
          subtitle={subtitle}
          subtitleNumberOfLines={0}
          testID="feature-row-cycle"
          rightAccessory={
            <Switch
              accessibilityLabel={title}
              value={cycle.on}
              disabled={cycle.isPending}
              onValueChange={cycle.setOn}
              testID="feature-switch-cycle"
            />
          }
        />
      </NotSearchable>
      {cycle.needsSetup && (
        <NotSearchable reason="the caller wraps each feature">
          <SettingsRow
            nested
            title={t('featureSettings.cycle.setupAction', {
              defaultValue: 'Set up',
            })}
            subtitle={t('featureSettings.cycle.setupHint', {
              defaultValue: 'Answer a few questions to finish setting it up.',
            })}
            subtitleNumberOfLines={0}
            onPress={cycle.openSetup}
            testID="feature-setup-cycle"
          />
        </NotSearchable>
      )}
    </>
  );
}

/**
 * A feature with one choice per platform (`feature_choices`): this switch
 * changes the app only. It can be used once the choices have loaded; until
 * then, and on a server older than Features, it shows the default.
 */
function ChoiceFeatureRows({
  feature,
  icon,
  title,
  description,
}: {
  feature: ChoiceFeatureKey;
  icon: IconName;
  title: string;
  description: string;
}) {
  const { t } = useTranslation();
  const { isEnabled } = useMobileFeatures();
  const choice = useSetMobileFeatureChoice();
  // Choices are read once per session; on an older server, ask again on each
  // visit, so updating the server takes effect without restarting the app.
  useRefetchOnFocus(choice.reload, choice.state === 'serverTooOld');
  const lines = [
    description,
    isFeatureOffered(feature, 'web')
      ? t('featureSettings.appOnly', {
          defaultValue:
            'Affects mobile apps only. The website has its own switch.',
        })
      : t('featureSettings.mobileOnly', {
          defaultValue: 'Affects mobile apps only.',
        }),
  ];
  if (choice.state === 'serverTooOld') {
    lines.push(
      t('featureSettings.serverTooOld', {
        defaultValue: 'Update your SparkyFitness server to change this.',
      })
    );
  }

  return (
    <>
      <NotSearchable reason="the caller wraps each feature">
        <SettingsRow
          icon={icon}
          title={title}
          subtitle={lines.join('\n')}
          subtitleNumberOfLines={0}
          testID={`feature-row-${feature}`}
          rightAccessory={
            <Switch
              accessibilityLabel={title}
              value={isEnabled(feature)}
              disabled={choice.state !== 'ready' || choice.isPending}
              onValueChange={(on) => choice.setFeatureOn(feature, on)}
              testID={`feature-switch-${feature}`}
            />
          }
        />
      </NotSearchable>
      {choice.state === 'loadFailed' && (
        <>
          <View className="h-px bg-border-subtle" />
          <View className="px-4 py-3 gap-3 items-start">
            <Text className="text-sm text-text-secondary">
              {t('featureSettings.loadError', {
                defaultValue: 'Could not load this setting.',
              })}
            </Text>
            <Button variant="secondary" onPress={choice.reload}>
              {t('common.retry', { defaultValue: 'Retry' })}
            </Button>
          </View>
        </>
      )}
    </>
  );
}

function LabResultsFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="labResults"
      icon="lab-results"
      title={t('featureSettings.labResults.title', {
        defaultValue: 'Lab results',
      })}
      description={t('featureSettings.labResults.description', {
        defaultValue: 'Record blood tests and follow each marker over time.',
      })}
    />
  );
}

function ImmunizationsFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="immunizations"
      icon="immunizations"
      title={t('featureSettings.immunizations.title', {
        defaultValue: 'Immunizations',
      })}
      description={t('featureSettings.immunizations.description', {
        defaultValue:
          'Keep a record of the vaccines you have had, with dose, lot and next-due date.',
      })}
    />
  );
}

function InjuriesFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="injuries"
      icon="injuries"
      title={t('injuries.title', { defaultValue: 'Injuries' })}
      description={t('featureSettings.injuries.description', {
        defaultValue:
          'Follow an injury with 0 to 10 pain ratings beside your running and lifting.',
      })}
    />
  );
}

/** Supplements and GLP-1 tracking are part of it. Reminders stop while it is
 * off; supplement nutrients still count in the day's totals. */
function MedicationsFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="medications"
      icon="medication"
      title={t('featureSettings.medications.title', {
        defaultValue: 'Medications',
      })}
      description={t('featureSettings.medications.description', {
        defaultValue:
          'Medications, supplements and GLP-1 tracking. While it is off, reminders stop and come back when you turn it on; supplement nutrients still count in your totals.',
      })}
    />
  );
}

function BloodPressureFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="bloodPressure"
      icon="blood-pressure"
      title={t('featureSettings.bloodPressure.title', {
        defaultValue: 'Blood pressure',
      })}
      description={t('featureSettings.bloodPressure.description', {
        defaultValue: 'Log blood pressure readings and follow the trend.',
      })}
    />
  );
}

/** Brushing reminders stop while it is off and come back when it is on; a
 * brushing timer already running is never cut off. */
function OralCareFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="oralCare"
      icon="oral-care"
      title={t('featureSettings.oralCare.title', {
        defaultValue: 'Oral care',
      })}
      description={t('featureSettings.oralCare.description', {
        defaultValue:
          'Log brushing, flossing and the rest, with a daily goal and a streak. While it is off, brushing reminders stop and come back when you turn it on.',
      })}
    />
  );
}

function BowelFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="bowelTracking"
      icon="bowel"
      title={t('featureSettings.bowelTracking.title', {
        defaultValue: 'Bowel movements',
      })}
      description={t('featureSettings.bowelTracking.description', {
        defaultValue:
          'Log bowel movements with the Bristol scale and see them over time. While it is off, its reminder stops and comes back when you turn it on.',
      })}
    />
  );
}

/** Reminders about ongoing episodes stop while it is off and come back when it
 * is on; symptoms logged in the cycle hub follow cycle tracking instead. */
function SymptomsFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="symptoms"
      icon="symptoms"
      title={t('featureSettings.symptoms.title', {
        defaultValue: 'Symptoms',
      })}
      description={t('featureSettings.symptoms.description', {
        defaultValue:
          'Log symptoms and episodes with their severity, triggers and what helped, and see them over time. While it is off, reminders about ongoing episodes stop and come back when you turn it on.',
      })}
    />
  );
}

/** Goal alerts stop while it is off and come back when it is on; a fast that
 * is running keeps running, as it lives on the server. */
function FastingFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="fasting"
      icon="timer"
      title={t('featureSettings.fasting.title', {
        defaultValue: 'Fasting',
      })}
      description={t('featureSettings.fasting.description', {
        defaultValue:
          'Time your fasts, with a goal, a history and a report. While it is off, goal alerts stop and come back when you turn it on; a fast already running keeps running.',
      })}
    />
  );
}

/**
 * The breathing and meditation timers live on MindfulnessDetail and
 * MindfulnessLog, which the switch does not guard (the Dashboard card shows
 * insights only), so a timer already open is never cut off.
 */
function MindfulnessFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="mindfulness"
      icon="exercise-yoga"
      title={t('featureSettings.mindfulness.title', {
        defaultValue: 'Mindfulness',
      })}
      description={t('featureSettings.mindfulness.description', {
        defaultValue:
          'Log breathing and meditation sessions, with a breathing pacer and a meditation timer.',
      })}
    />
  );
}

/** AI coaches (#2013): messages from coaches in Sparky chat. Off by default. */
function AiCoachesFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="aiCoaches"
      icon="sparkles"
      title={t('featureSettings.aiCoaches.title', { defaultValue: 'Coaches' })}
      description={t('featureSettings.aiCoaches.description', {
        defaultValue:
          'AI coaches that watch your food, training and sleep and send a short message when something is worth saying.',
      })}
    />
  );
}

function RecipeBookFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="recipeBook"
      icon="book"
      title={t('featureSettings.recipeBook.title', {
        defaultValue: 'Recipe book',
      })}
      description={t('featureSettings.recipeBook.description', {
        defaultValue:
          'Show recipe details, filters, cooking instructions and imports from a link, text or photo. Saved meals stay available when this is off.',
      })}
    />
  );
}

/** The Library tab becomes the recipe library; the rest of Library is one tap
 * away from it. Off by default. */
function RecipesTabFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="recipesTab"
      icon="food"
      title={t('featureSettings.recipesTab.title', {
        defaultValue: 'Recipes tab',
      })}
      description={t('featureSettings.recipesTab.description', {
        defaultValue:
          'Show your recipes in place of the Library tab. Foods, exercises and the rest of Library stay one tap away.',
      })}
    />
  );
}

function RepCountingFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="repCounting"
      icon="camera"
      title={t('featureSettings.repCounting.title', {
        defaultValue: 'Rep counting (beta)',
      })}
      description={t('featureSettings.repCounting.description', {
        defaultValue:
          'Count reps with the camera and teach your own movement. You always confirm the number.',
      })}
    />
  );
}

function RoutinesFeatureRows() {
  const { t } = useTranslation();
  const { isEnabled } = useMobileFeatures();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  return (
    <>
      <ChoiceFeatureRows
        feature="routines"
        icon="check-in"
        title={t('featureSettings.routines.title', {
          defaultValue: 'Routines',
        })}
        description={t('featureSettings.routines.description', {
          defaultValue:
            'Scheduled habits to tick off, such as brushing or skincare, with reminders and streaks. While it is off, routine reminders stop and come back when you turn it on.',
        })}
      />
      {isEnabled('routines') && (
        <NotSearchable reason="the caller wraps each feature">
          <SettingsRow
            nested
            title={t('featureSettings.routines.setupAction', {
              defaultValue: 'Add a routine',
            })}
            subtitle={t('featureSettings.routines.setupNote', {
              defaultValue:
                'Routines are Yes / No custom measurements. Add and edit them in Settings → Custom Measurements.',
            })}
            subtitleNumberOfLines={0}
            onPress={() =>
              navigation.navigate('CustomCategoryEdit', { asRoutine: true })
            }
            testID="feature-setup-routines"
          />
        </NotSearchable>
      )}
    </>
  );
}

function SeasonalFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="seasonal"
      icon="sparkles"
      title={t('featureSettings.seasonal.title', {
        defaultValue: 'Seasonal effects',
      })}
      description={t('featureSettings.seasonal.description', {
        defaultValue:
          'Snow around Christmas, fireworks around New Year, and your Year in Review on the Dashboard around them.',
      })}
    />
  );
}

function SocialFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="social"
      icon="people"
      title={t('featureSettings.social.title', { defaultValue: 'Social' })}
      description={t('featureSettings.social.description', {
        defaultValue:
          'Share workouts and meals with people on your server, and follow others. Turning it off hides Social; it does not delete your posts.',
      })}
    />
  );
}

function AchievementsFeatureRows() {
  const { t } = useTranslation();
  const off = !useMobileFeatures().isEnabled('achievements');
  const serverOn = useAchievementsServerStatus(off).data?.enabled === true;
  // Off here only: the website may still show it, and so may the board.
  const { data } = useAchievements({ enabled: off && serverOn });
  const leave = useLeaveAchievementLeaderboard();
  return (
    <>
      <ChoiceFeatureRows
        feature="achievements"
        icon="medal"
        title={t('achievements.title', { defaultValue: 'Achievements' })}
        description={t('featureSettings.achievements.description', {
          defaultValue:
            'XP, levels and badges for what you already log, weekly quests and an optional leaderboard. Scoring goes on while it is off, so you lose nothing.',
        })}
      />
      {off && data?.leaderboard.joined ? (
        <View className="px-4 pb-4 gap-3 items-start">
          <Text className="text-sm text-text-secondary">
            {t('featureSettings.achievements.stillJoined', {
              defaultValue:
                'You joined the leaderboard. Others stop seeing you once Achievements is also off on the website, or when you leave.',
            })}
          </Text>
          <NotSearchable reason="only shown while the feature is off">
            <Button
              variant="secondary"
              loading={leave.isPending}
              onPress={() => leave.mutate()}
            >
              {t('achievements.leaderboard.leave', {
                defaultValue: 'Leave leaderboard',
              })}
            </Button>
          </NotSearchable>
        </View>
      ) : null}
    </>
  );
}

function NutriScoreFeatureRows() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRows
      feature="nutriScore"
      icon="food"
      title={t('featureSettings.nutriScore.title', {
        defaultValue: 'Nutri-Score',
      })}
      description={t('featureSettings.nutriScore.description', {
        defaultValue:
          'Show the Nutri-Score grade (A to E) on foods. It is a European label, so it is off by default.',
      })}
    />
  );
}

/** One row per feature. A new registry key needs its own rows here: the
 * return type makes a missing case fail to compile. */
function FeatureRows({ feature }: { feature: FeatureKey }): ReactElement {
  switch (feature) {
    case 'cycle':
      return <CycleFeatureRows />;
    case 'medications':
      return <MedicationsFeatureRows />;
    case 'labResults':
      return <LabResultsFeatureRows />;
    case 'injuries':
      return <InjuriesFeatureRows />;
    case 'immunizations':
      return <ImmunizationsFeatureRows />;
    case 'bloodPressure':
      return <BloodPressureFeatureRows />;
    case 'oralCare':
      return <OralCareFeatureRows />;
    case 'bowelTracking':
      return <BowelFeatureRows />;
    case 'routines':
      return <RoutinesFeatureRows />;
    case 'symptoms':
      return <SymptomsFeatureRows />;
    case 'fasting':
      return <FastingFeatureRows />;
    case 'mindfulness':
      return <MindfulnessFeatureRows />;
    case 'aiCoaches':
      return <AiCoachesFeatureRows />;
    case 'recipeBook':
      return <RecipeBookFeatureRows />;
    case 'recipesTab':
      return <RecipesTabFeatureRows />;
    case 'repCounting':
      return <RepCountingFeatureRows />;
    case 'seasonal':
      return <SeasonalFeatureRows />;
    case 'nutriScore':
      return <NutriScoreFeatureRows />;
    case 'social':
      return <SocialFeatureRows />;
    case 'achievements':
      return <AchievementsFeatureRows />;
  }
}

/**
 * Settings → Features: turn whole features on or off in the app, grouped as
 * in the shared registry (#3487).
 */
export default function FeatureSettingsScreen(
  _props: RootStackScreenProps<'FeatureSettings'>
) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const showRecipeBook = useMobileFeatures().isEnabled('recipeBook');
  const usesNativeHeader = useNativeIOSHeadersActive();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const header = useScreenHeader({
    title: t('featureSettings.title', { defaultValue: 'Features' }),
    left: { kind: 'back' },
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      <SettingsTargetScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        <Text className="text-text-secondary text-sm mb-4">
          {t('featureSettings.description', {
            defaultValue: 'Turn whole features on or off in this app.',
          })}
        </Text>
        {FEATURE_GROUPS.map((group) => {
          const keys = FEATURE_KEYS.filter(
            (key) =>
              OPTIONAL_FEATURES[key].group === group &&
              isFeatureOffered(key, 'mobile') &&
              (key !== 'recipesTab' || showRecipeBook)
          );
          if (keys.length === 0) return null;
          return (
            <SettingsRowGroup key={group} title={groupLabel(t, group)}>
              {keys.map((key) => (
                <SettingsTarget
                  key={key}
                  id={`feature.${key}`}
                  standsInFor={[
                    key === 'recipeBook' &&
                      !showRecipeBook &&
                      'feature.recipesTab',
                  ]}
                >
                  <FeatureRows feature={key} />
                </SettingsTarget>
              ))}
            </SettingsRowGroup>
          );
        })}
        <Text className="text-text-secondary text-sm">
          {t('featureSettings.footnote', {
            defaultValue:
              'Turning a feature off only hides it: nothing is deleted, and syncs and imports keep running.',
          })}
        </Text>
      </SettingsTargetScrollView>
    </View>
  );
}
