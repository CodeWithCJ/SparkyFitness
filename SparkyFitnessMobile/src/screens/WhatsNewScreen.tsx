import React from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text, ScrollView, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';

import Icon, { type IconName } from '../components/Icon';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { startGuidedCheckIn } from '../hooks/useGuidedCheckIn';
import { useWatchConnectivity } from '../hooks/useWatchConnectivity';
import { useNfcSupport } from '../hooks/useNfcSupport';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { getTodayDate } from '../utils/dateUtils';
import { canUseLiquidGlass } from '../utils/liquidGlass';
import { isClientCertificateSupported } from '../services/clientCertificate';
import type { RootStackScreenProps } from '../types/navigation';

type WhatsNewScreenProps = RootStackScreenProps<'WhatsNew'>;

type Feature = {
  eyebrow: string;
  headline: string;
  body: string;
  hero: React.ReactNode;
  cta?: { label: string; onPress: () => void };
};

const WidgetMockup: React.FC = () => {
  const { t } = useTranslation();
  const [
    calorieColor,
    catViolet,
    macroProtein,
    macroCarbs,
    macroFat,
    hydration,
    exercise,
    catPink,
    catOrange,
  ] = useCSSVariable([
    '--color-calories',
    '--color-cat-violet',
    '--color-macro-protein',
    '--color-macro-carbs',
    '--color-macro-fat',
    '--color-hydration',
    '--color-exercise',
    '--color-cat-pink',
    '--color-cat-orange',
  ]) as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];

  const iconPositions: {
    top?: number;
    bottom?: number;
    left?: number;
    right?: number;
    color: string;
  }[] = [
    { top: 14, left: 24, color: macroProtein },
    { top: 14, left: 68, color: macroCarbs },
    { top: 14, right: 68, color: macroFat },
    { top: 14, right: 24, color: hydration },
    { top: 75, left: 18, color: exercise },
    { top: 75, right: 18, color: catPink },
    { bottom: 14, left: 24, color: catOrange },
    { bottom: 14, left: 68, color: hydration },
    { bottom: 14, right: 68, color: macroProtein },
    { bottom: 14, right: 24, color: macroCarbs },
  ];

  return (
    <View
      className="h-44 items-center justify-center overflow-hidden"
      style={{ backgroundColor: `${catViolet}20` }}
    >
      {iconPositions.map((pos, i) => (
        <View
          key={i}
          className="absolute rounded-md"
          style={{
            width: 22,
            height: 22,
            top: pos.top,
            bottom: pos.bottom,
            left: pos.left,
            right: pos.right,
            backgroundColor: pos.color,
            opacity: 0.5,
          }}
        />
      ))}

      <View
        className="bg-surface rounded-2xl shadow-md justify-center px-4"
        style={{ width: 140, height: 124 }}
      >
        <Text className="text-xs font-semibold tracking-wider text-text-secondary mb-0.5">
          {t('whatsNewPage.mockup.today', { defaultValue: 'TODAY' })}
        </Text>
        <Text
          className="text-2xl font-bold text-text-primary"
          style={{ color: calorieColor }}
        >
          {t('whatsNewPage.mockup.caloriesLeftValue', {
            defaultValue: '1,515',
          })}
        </Text>
        <Text className="text-xs text-text-secondary mb-2">
          {t('whatsNewPage.mockup.kcalLeft', { defaultValue: 'kcal left' })}
        </Text>
        <View className="flex-row">
          <View className="flex-1">
            <Text className="text-xs text-text-secondary">
              {t('whatsNewPage.mockup.in', { defaultValue: 'In' })}
            </Text>
            <Text className="text-xs font-medium text-text-primary">
              {t('whatsNewPage.mockup.caloriesInValue', {
                defaultValue: '1,540',
              })}
            </Text>
          </View>
          <View className="flex-1">
            <Text className="text-xs text-text-secondary">
              {t('whatsNewPage.mockup.out', { defaultValue: 'Out' })}
            </Text>
            <Text className="text-xs font-medium text-text-primary">
              {t('whatsNewPage.mockup.caloriesOutValue', {
                defaultValue: '255',
              })}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
};

const ChatMockup: React.FC = () => {
  const { t } = useTranslation();
  const [catViolet, accentPrimary, accentText] = useCSSVariable([
    '--color-cat-violet',
    '--color-accent-primary',
    '--color-accent-text',
  ]) as [string, string, string];

  return (
    <View
      className="h-44 justify-center px-6"
      style={{ backgroundColor: `${catViolet}20` }}
    >
      <View className="self-end bg-surface rounded-2xl rounded-tr-md shadow-sm px-3.5 py-2.5 mb-3 max-w-[75%]">
        <Text className="text-[13px] text-text-primary">
          {t('whatsNewPage.mockup.chatQuestion', {
            defaultValue: 'What can I have for dinner with 500 calories left?',
          })}
        </Text>
      </View>

      <View className="flex-row items-end self-start max-w-[82%]">
        <View
          className="rounded-full items-center justify-center mr-2 shadow-sm"
          style={{ width: 28, height: 28, backgroundColor: accentPrimary }}
        >
          <Icon
            name="sparkles"
            size={14}
            color={accentText}
            weight="semibold"
          />
        </View>
        <View
          className="rounded-2xl rounded-bl-md shadow-sm px-3.5 py-2.5"
          style={{ backgroundColor: accentPrimary }}
        >
          <Text className="text-[13px]" style={{ color: accentText }}>
            {t('whatsNewPage.mockup.chatAnswer', {
              defaultValue:
                'Grilled salmon with a side salad keeps you right around 480 kcal.',
            })}
          </Text>
        </View>
      </View>
    </View>
  );
};

const LiquidGlassMockup: React.FC = () => {
  const { t } = useTranslation();
  const [textPrimary, accentPrimary] = useCSSVariable([
    '--color-text-primary',
    '--color-accent-primary',
  ]) as [string, string];

  const tabs: { name: IconName; label: string; active?: boolean }[] = [
    {
      name: 'tab-dashboard',
      label: t('navigation.dashboard', { defaultValue: 'Dashboard' }),
    },
    {
      name: 'document-text',
      label: t('navigation.diary', { defaultValue: 'Diary' }),
    },
    {
      name: 'book',
      label: t('navigation.library', { defaultValue: 'Library' }),
    },
    {
      name: 'settings',
      label: t('navigation.settings', { defaultValue: 'Settings' }),
    },
  ];

  const glassStyle = {
    backgroundColor: `${textPrimary}1F`,
    borderWidth: 1,
    borderColor: `${textPrimary}1F`,
  };

  return (
    <View
      className="h-44 justify-end overflow-hidden"
      style={{
        experimental_backgroundImage: `linear-gradient(0deg, #FFFFFF, ${accentPrimary}20)`,
      }}
    >
      <View className="flex-row items-center mx-4 mb-6">
        <View
          className="flex-1 flex-row items-center justify-around py-2 rounded-3xl"
          style={glassStyle}
        >
          {tabs.map((tab) => (
            <View
              key={tab.label}
              className="items-center px-2 py-1 rounded-2xl"
              style={
                tab.active ? { backgroundColor: `${textPrimary}26` } : undefined
              }
            >
              <Icon
                name={tab.name}
                size={20}
                color={tab.active ? accentPrimary : '#000000'}
                weight={tab.active ? 'semibold' : 'regular'}
              />
              <Text
                className="text-xs mt-0.5"
                style={{ color: tab.active ? accentPrimary : '#000000' }}
              >
                {tab.label}
              </Text>
            </View>
          ))}
        </View>

        <View
          className="ml-2 rounded-full items-center justify-center"
          style={{ width: 52, height: 52, ...glassStyle }}
        >
          <Icon name="add" size={24} color="#000000" />
        </View>
      </View>
    </View>
  );
};

const PhotoMockup: React.FC = () => {
  const { t } = useTranslation();
  const [catOrange, macroProtein, macroCarbs, macroFat, textPrimary] =
    useCSSVariable([
      '--color-cat-orange',
      '--color-macro-protein',
      '--color-macro-carbs',
      '--color-macro-fat',
      '--color-text-primary',
    ]) as [string, string, string, string, string];

  return (
    <View
      className="h-44 items-center justify-center"
      style={{ backgroundColor: `${catOrange}20` }}
    >
      <View
        className="bg-surface rounded-2xl shadow-md overflow-hidden"
        style={{ width: 200, height: 132, transform: [{ rotate: '-3deg' }] }}
      >
        <View
          className="absolute"
          style={{
            left: 60,
            top: 22,
            width: 88,
            height: 88,
            borderRadius: 44,
            backgroundColor: `${textPrimary}12`,
          }}
        />
        <View
          className="absolute"
          style={{
            left: 70,
            top: 32,
            width: 42,
            height: 36,
            borderRadius: 18,
            backgroundColor: macroProtein,
          }}
        />
        <View
          className="absolute"
          style={{
            left: 96,
            top: 56,
            width: 46,
            height: 36,
            borderRadius: 18,
            backgroundColor: macroCarbs,
          }}
        />
        <View
          className="absolute"
          style={{
            left: 62,
            top: 68,
            width: 32,
            height: 30,
            borderRadius: 15,
            backgroundColor: macroFat,
          }}
        />
        <View
          className="absolute rounded-full items-center justify-center"
          style={{
            top: 8,
            right: 8,
            width: 24,
            height: 24,
            backgroundColor: catOrange,
          }}
        >
          <Icon name="whats-new" size={12} color="#FFFFFF" weight="semibold" />
        </View>
      </View>

      <View
        className="bg-surface rounded-full px-3 py-1.5 shadow-md flex-row items-center"
        style={{
          position: 'absolute',
          bottom: 22,
          right: 28,
          transform: [{ rotate: '2deg' }],
        }}
      >
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: catOrange,
            marginRight: 6,
          }}
        />
        <Text className="text-xs font-semibold text-text-primary">
          {t('whatsNewPage.mockup.estimatedCalories', {
            defaultValue: '~412 kcal',
          })}
        </Text>
      </View>
    </View>
  );
};

type StatCardMockupProps = {
  colorVariable: string;
  icon: IconName;
  title: string;
  badge: string;
  left: string;
  right: string;
};

const StatCardMockup: React.FC<StatCardMockupProps> = ({
  colorVariable,
  icon,
  title,
  badge,
  left,
  right,
}) => {
  const [color, textSecondary] = useCSSVariable([
    colorVariable,
    '--color-text-secondary',
  ]) as [string, string];

  return (
    <View
      className="h-44 items-center justify-center overflow-hidden"
      style={{ backgroundColor: `${color}20` }}
    >
      <View
        className="bg-surface rounded-2xl shadow-md justify-center px-4 py-3 border border-border-subtle"
        style={{ width: 220, height: 110 }}
      >
        <View className="flex-row items-center justify-between mb-2">
          <View className="flex-row items-center gap-2 flex-1">
            <View
              className="w-7 h-7 rounded-full items-center justify-center"
              style={{ backgroundColor: `${color}30` }}
            >
              <Icon name={icon} size={14} color={color} />
            </View>
            <Text
              className="text-xs font-bold text-text-primary flex-shrink"
              numberOfLines={1}
            >
              {title}
            </Text>
          </View>
          <View
            className="px-2 py-0.5 rounded-full ml-2"
            style={{ backgroundColor: `${color}25` }}
          >
            <Text className="text-[10px] font-semibold" style={{ color }}>
              {badge}
            </Text>
          </View>
        </View>

        <View className="flex-row items-center justify-between mt-1 pt-2 border-t border-border-subtle">
          <Text
            className="text-[11px] flex-shrink"
            style={{ color: textSecondary }}
            numberOfLines={1}
          >
            {left}
          </Text>
          <Text
            className="text-[11px] font-medium text-text-primary ml-2 flex-shrink"
            numberOfLines={1}
          >
            {right}
          </Text>
        </View>
      </View>
    </View>
  );
};

const CycleMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-cat-pink"
      icon="sparkles"
      title={t('whatsNewPage.mockup.lutealPhase', {
        defaultValue: 'Luteal Phase',
      })}
      badge={t('whatsNewPage.mockup.day18', { defaultValue: 'Day 18' })}
      left={t('whatsNewPage.mockup.symptomFlowLog', {
        defaultValue: 'Symptom & Flow Log',
      })}
      right={t('whatsNewPage.mockup.mildNormal', {
        defaultValue: 'Mild • Normal',
      })}
    />
  );
};

const WorkoutMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-exercise"
      icon="exercise-weights"
      title={t('whatsNewPage.mockup.benchPress', {
        defaultValue: 'Bench Press',
      })}
      badge={t('whatsNewPage.mockup.threeSets', { defaultValue: '3 Sets' })}
      left={t('whatsNewPage.mockup.setOneReps', {
        defaultValue: 'Set 1: 10 reps',
      })}
      right={t('whatsNewPage.mockup.doneWeight', {
        defaultValue: '80 kg • Done',
      })}
    />
  );
};

const MedicationsMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-cat-teal"
      icon="medication"
      title={t('whatsNewPage.mockup.fauxprofen', {
        defaultValue: 'Fauxprofen',
      })}
      badge={t('whatsNewPage.mockup.eightAm', { defaultValue: '8:00 AM' })}
      left={t('whatsNewPage.mockup.dailyDose', {
        defaultValue: '200 mg • Daily',
      })}
      right={t('whatsNewPage.mockup.taken', { defaultValue: 'Taken' })}
    />
  );
};

const RunningMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-hydration"
      icon="exercise-running"
      title={t('whatsNewPage.mockup.zoneTwoBase', {
        defaultValue: 'Zone 2 Base',
      })}
      badge={t('whatsNewPage.mockup.weekThree', { defaultValue: 'Week 3' })}
      left={t('whatsNewPage.mockup.easyRun', {
        defaultValue: 'Easy run • 40 min',
      })}
      right={t('whatsNewPage.mockup.zoneTwoRange', {
        defaultValue: '125–142 bpm',
      })}
    />
  );
};

const RoutesMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-cat-orange"
      icon="location"
      title={t('whatsNewPage.mockup.riverLoop', {
        defaultValue: 'River Loop',
      })}
      badge={t('whatsNewPage.mockup.routeDistance', {
        defaultValue: '5.2 km',
      })}
      left={t('whatsNewPage.mockup.routeClimb', {
        defaultValue: '48 m climb',
      })}
      right={t('whatsNewPage.mockup.followRoads', {
        defaultValue: 'Follows roads',
      })}
    />
  );
};

const CheckInMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-cat-pink"
      icon="mood"
      title={t('whatsNewPage.mockup.checkIn', { defaultValue: 'Check-in' })}
      badge={t('whatsNewPage.mockup.stepTwoOfThree', {
        defaultValue: 'Step 2 of 3',
      })}
      left={t('whatsNewPage.mockup.checkInStepName', {
        defaultValue: 'Measurements',
      })}
      right={t('whatsNewPage.mockup.saveContinue', {
        defaultValue: 'Save & continue',
      })}
    />
  );
};

const StrengthToolsMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-exercise"
      icon="exercise-weights"
      title={t('whatsNewPage.mockup.plates', {
        defaultValue: 'Plates',
      })}
      badge={t('whatsNewPage.mockup.plateTarget', { defaultValue: '100 kg' })}
      left={t('whatsNewPage.mockup.plateBar', { defaultValue: 'Bar 20 kg' })}
      right={t('whatsNewPage.mockup.platesPerSide', {
        defaultValue: '20 + 20 per side',
      })}
    />
  );
};

const HeartRateMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-calories"
      icon="exercise"
      title={t('whatsNewPage.mockup.heartRate', {
        defaultValue: 'Heart rate',
      })}
      badge={t('whatsNewPage.mockup.zoneTwo', { defaultValue: 'Zone 2' })}
      left={t('whatsNewPage.mockup.maxResting', {
        defaultValue: 'Max 185 • Resting 52',
      })}
      right={t('whatsNewPage.mockup.customZones', {
        defaultValue: 'Your own',
      })}
    />
  );
};

const ReportsMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-cat-violet"
      icon="chart-bar"
      title={t('whatsNewPage.mockup.compare', { defaultValue: 'Compare' })}
      badge={t('whatsNewPage.mockup.thirtyDays', { defaultValue: '30 days' })}
      left={t('whatsNewPage.mockup.sleepVsMood', {
        defaultValue: 'Sleep vs. mood',
      })}
      right={t('whatsNewPage.mockup.moodHigher', {
        defaultValue: 'Mood is higher',
      })}
    />
  );
};

const WatchMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-hydration"
      icon="watch-settings"
      title={t('whatsNewPage.mockup.watchApp', {
        defaultValue: 'Watch app',
      })}
      badge={t('whatsNewPage.mockup.caloriesLeftBadge', {
        defaultValue: '1,515 left',
      })}
      left={t('whatsNewPage.mockup.waterMeds', {
        defaultValue: 'Water • Meds',
      })}
      right={t('whatsNewPage.mockup.fastingSteps', {
        defaultValue: 'Fasting • Steps',
      })}
    />
  );
};

const WeeklyGoalMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-calories"
      icon="scale"
      title={t('whatsNewPage.mockup.weeklyGoal', {
        defaultValue: 'Weekly goal',
      })}
      badge={t('whatsNewPage.mockup.weeklyRate', {
        defaultValue: '−0.5 kg',
      })}
      left={t('whatsNewPage.mockup.dailyTarget', {
        defaultValue: 'Daily target',
      })}
      right={t('whatsNewPage.mockup.dailyAdjustment', {
        defaultValue: '≈ −550 kcal',
      })}
    />
  );
};

const LabResultsMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-cat-blue"
      icon="document-text"
      title={t('whatsNewPage.mockup.vitaminD', { defaultValue: 'Vitamin D' })}
      badge={t('whatsNewPage.mockup.labLow', { defaultValue: 'Low' })}
      left={t('whatsNewPage.mockup.labValue', { defaultValue: '18 ng/mL' })}
      right={t('whatsNewPage.mockup.labRange', {
        defaultValue: 'Range 30–100',
      })}
    />
  );
};

const NfcTagMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-hydration"
      icon="nfc"
      title={t('whatsNewPage.mockup.deskTag', { defaultValue: 'Desk tag' })}
      badge={t('whatsNewPage.mockup.tapped', { defaultValue: 'Tapped' })}
      left={t('whatsNewPage.mockup.tagWater', {
        defaultValue: 'Water • 500 mL',
      })}
      right={t('whatsNewPage.mockup.logged', { defaultValue: 'Logged' })}
    />
  );
};

const OfflineManagementMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-hydration"
      icon="cloud-offline"
      title={t('whatsNewPage.mockup.offlineWaiting', {
        defaultValue: 'Waiting to upload',
      })}
      badge={t('whatsNewPage.mockup.offlineBadge', {
        defaultValue: 'Offline',
      })}
      left={t('whatsNewPage.mockup.offlineQueueItems', {
        defaultValue: '1 workout, 2 foods, 1 drink',
      })}
      right={t('whatsNewPage.mockup.offlineQueueAction', {
        defaultValue: 'Upload now',
      })}
    />
  );
};

const CustomChartsMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-accent-primary"
      icon="chart-bar"
      title={t('whatsNewPage.mockup.customChartsTitle', {
        defaultValue: 'Weight and calories',
      })}
      badge={t('whatsNewPage.mockup.customChartsBadge', {
        defaultValue: 'Dashboard',
      })}
      left={t('whatsNewPage.mockup.customChartsSeries', {
        defaultValue: '2 series · weekly',
      })}
      right={t('whatsNewPage.mockup.customChartsTrend', {
        defaultValue: 'Trend −0.3 kg/wk',
      })}
    />
  );
};

const ClientCertificateMockup: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatCardMockup
      colorVariable="--color-accent-primary"
      icon="lock-closed"
      title={t('whatsNewPage.mockup.certificateTitle', {
        defaultValue: 'Client certificate',
      })}
      badge={t('whatsNewPage.mockup.certificateBadge', {
        defaultValue: 'Experimental',
      })}
      left={t('whatsNewPage.mockup.certificateInstalled', {
        defaultValue: 'Certificate installed',
      })}
      right={t('whatsNewPage.mockup.certificateExpires', {
        defaultValue: 'Expires in 2028',
      })}
    />
  );
};

const WhatsNewScreen: React.FC<WhatsNewScreenProps> = ({ navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const usesNativeHeader = useNativeIOSHeadersActive();
  const accentColor = useCSSVariable('--color-accent-primary') as string;

  // The Liquid Glass toggle only exists on iOS 26+ devices with the glass APIs,
  // so its card is gated on the same capability check the setting uses.
  const showLiquidGlassCard = canUseLiquidGlass();

  // The hook re-renders when pairing is discovered later (Android finds its
  // nodes asynchronously), so the watch button appears without a manual refresh.
  const { isSupported: watchSupported, isPaired: watchPaired } =
    useWatchConnectivity();
  const hasPairedWatch = watchSupported && watchPaired;

  // Settings lists NFC tags only on a phone with NFC, so the button follows it.
  const { supported: nfcSupported } = useNfcSupport();

  // A feature turned off in Settings → Features keeps its card, without a
  // button to open it.
  const { isEnabled: isFeatureOn } = useMobileFeatures();

  // Added or changed a card below? Bump WHATS_NEW_CONTENT_VERSION in
  // services/whatsNewBanner.ts so the banner re-appears for existing users.
  const features: Feature[] = [
    {
      eyebrow: t('whatsNewPage.features.offlineWorkouts.eyebrow', {
        defaultValue: 'OFFLINE',
      }),
      headline: t('whatsNewPage.features.offlineWorkouts.headline', {
        defaultValue: 'Workouts, food and water work offline',
      }),
      body: t('whatsNewPage.features.offlineWorkouts.body', {
        defaultValue:
          'Start, log and finish a workout, or log food and drinks, even when your server cannot be reached. Everything is kept on your phone and uploads by itself once you are back online. Settings → Offline shows what is still waiting, lets you upload now or choose a version when something changed elsewhere, and manages the data saved on this phone. Long-press exercises in your library to keep their pictures offline too.',
      }),
      hero: <OfflineManagementMockup />,
      cta: {
        label: t('whatsNewPage.features.offlineWorkouts.cta', {
          defaultValue: 'Offline settings',
        }),
        onPress: () => navigation.navigate('OfflineSettings'),
      },
    },
    {
      eyebrow: t('whatsNewPage.features.clientCertificate.eyebrow', {
        defaultValue: 'CLIENT CERTIFICATES',
      }),
      headline: t('whatsNewPage.features.clientCertificate.headline', {
        defaultValue: 'Lock your server to your own devices',
      }),
      body: t('whatsNewPage.features.clientCertificate.body', {
        defaultValue:
          'If your reverse proxy requires a client certificate (mTLS), import your .p12 file under Server settings → Advanced options and the app presents it when it connects. This is experimental, so remove the certificate if something stops working.',
      }),
      hero: <ClientCertificateMockup />,
      ...(isClientCertificateSupported()
        ? {
            cta: {
              label: t('whatsNewPage.features.clientCertificate.cta', {
                defaultValue: 'Server settings',
              }),
              onPress: () => navigation.navigate('ServerSettings'),
            },
          }
        : {}),
    },
    {
      eyebrow: t('whatsNewPage.features.labResults.eyebrow', {
        defaultValue: 'LAB RESULTS',
      }),
      headline: t('whatsNewPage.features.labResults.headline', {
        defaultValue: 'Keep your lab results in one place',
      }),
      body: t('whatsNewPage.features.labResults.body', {
        defaultValue:
          'Add blood test results by hand or import a lab report from a PDF or photo. See each marker against its reference range, chart it over time, and spot what is out of range from the dashboard.',
      }),
      hero: <LabResultsMockup />,
      ...(isFeatureOn('labResults')
        ? {
            cta: {
              label: t('whatsNewPage.features.labResults.cta', {
                defaultValue: 'Open lab results',
              }),
              onPress: () => navigation.navigate('LabResults'),
            },
          }
        : {}),
    },
    {
      eyebrow: t('whatsNewPage.features.nfcTags.eyebrow', {
        defaultValue: 'NFC TAGS',
      }),
      headline: t('whatsNewPage.features.nfcTags.headline', {
        defaultValue: 'Log with a tap',
      }),
      body: t('whatsNewPage.features.nfcTags.body', {
        defaultValue:
          'Stick an NFC tag on your water bottle, desk or kitchen cupboard and set it to log a drink, a food or a saved meal. Tap your phone on it to log, with Undo if you did not mean to.',
      }),
      hero: <NfcTagMockup />,
      ...(nfcSupported
        ? {
            cta: {
              label: t('whatsNewPage.features.nfcTags.cta', {
                defaultValue: 'Set up NFC tags',
              }),
              onPress: () => navigation.navigate('ActionTags'),
            },
          }
        : {}),
    },
    {
      eyebrow: t('whatsNewPage.features.running.eyebrow', {
        defaultValue: 'RUNNING',
      }),
      headline: t('whatsNewPage.features.running.headline', {
        defaultValue: 'Train with run programs',
      }),
      body: t('whatsNewPage.features.running.body', {
        defaultValue:
          'Follow a Zone 2 Base plan with heart rate guidance, set a weekly distance goal and race countdown, take a guided fitness test to set your paces, and review splits after every run.',
      }),
      hero: <RunningMockup />,
      cta: {
        label: t('whatsNewPage.features.running.cta', {
          defaultValue: 'Open run programs',
        }),
        onPress: () => navigation.navigate('RunPrograms'),
      },
    },
    {
      eyebrow: t('whatsNewPage.features.routes.eyebrow', {
        defaultValue: 'ROUTES',
      }),
      headline: t('whatsNewPage.features.routes.headline', {
        defaultValue: 'Plan and follow routes',
      }),
      body: t('whatsNewPage.features.routes.body', {
        defaultValue:
          'Draw routes on a satellite map, snap them to roads, generate loops of a set distance, and follow a saved route on your Apple Watch.',
      }),
      hero: <RoutesMockup />,
      cta: {
        label: t('whatsNewPage.features.routes.cta', {
          defaultValue: 'Open routes',
        }),
        onPress: () => navigation.navigate('Routes'),
      },
    },
    {
      eyebrow: t('whatsNewPage.features.checkIn.eyebrow', {
        defaultValue: 'GUIDED CHECK-IN',
      }),
      headline: t('whatsNewPage.features.checkIn.headline', {
        defaultValue: 'Check in in one flow',
      }),
      body: t('whatsNewPage.features.checkIn.body', {
        defaultValue:
          'Log your mood, measurements, and a progress photo in three quick steps. Find Daily Check-In in the + menu.',
      }),
      hero: <CheckInMockup />,
      cta: {
        label: t('whatsNewPage.features.checkIn.cta', {
          defaultValue: 'Start a check-in',
        }),
        onPress: () => {
          const date = getTodayDate();
          startGuidedCheckIn(date, t, (step, guidedCheckIn) =>
            navigation.navigate(step, { date, guidedCheckIn })
          );
        },
      },
    },
    {
      eyebrow: t('whatsNewPage.features.strength.eyebrow', {
        defaultValue: 'STRENGTH TOOLS',
      }),
      headline: t('whatsNewPage.features.strength.headline', {
        defaultValue: 'Smarter strength workouts',
      }),
      body: t('whatsNewPage.features.strength.body', {
        defaultValue:
          'Pin the set to do now, swap exercises in a tap, keep your sets when you replace an exercise, and load the bar with the plate calculator.',
      }),
      hero: <StrengthToolsMockup />,
      cta: {
        label: t('whatsNewPage.features.strength.cta', {
          defaultValue: 'Open workout settings',
        }),
        onPress: () => navigation.navigate('WorkoutSettings'),
      },
    },
    {
      eyebrow: t('whatsNewPage.features.heartRate.eyebrow', {
        defaultValue: 'HEART RATE',
      }),
      headline: t('whatsNewPage.features.heartRate.headline', {
        defaultValue: 'Heart rate zones, your way',
      }),
      body: t('whatsNewPage.features.heartRate.body', {
        defaultValue:
          'Set your own max and resting heart rate and zone method, then dig into detailed heart rate reports.',
      }),
      hero: <HeartRateMockup />,
      cta: {
        label: t('whatsNewPage.features.heartRate.cta', {
          defaultValue: 'Open zone settings',
        }),
        onPress: () => navigation.navigate('HeartRateZonesSettings'),
      },
    },
    {
      eyebrow: t('whatsNewPage.features.reports.eyebrow', {
        defaultValue: 'REPORTS & COMPARE',
      }),
      headline: t('whatsNewPage.features.reports.headline', {
        defaultValue: 'See how your habits connect',
      }),
      body: t('whatsNewPage.features.reports.body', {
        defaultValue:
          'Browse nutrition, hydration, sleep, mood, and measurement reports, then use Compare to see whether one habit goes with another, or whether something changed since you started a new habit.',
      }),
      hero: <ReportsMockup />,
      cta: {
        label: t('whatsNewPage.features.reports.cta', {
          defaultValue: 'Open reports',
        }),
        onPress: () => navigation.navigate('Reports'),
      },
    },
    {
      eyebrow: t('whatsNewPage.features.customCharts.eyebrow', {
        defaultValue: 'CUSTOM CHARTS',
      }),
      headline: t('whatsNewPage.features.customCharts.headline', {
        defaultValue: 'Build your own charts',
      }),
      body: t('whatsNewPage.features.customCharts.body', {
        defaultValue:
          'Plot any metrics side by side, each with its own axis, chart type, colour, smoothing and trend line, or add a formula such as weight divided by calories. Create and edit them here or on the web, and pin up to three to your Dashboard health trends.',
      }),
      hero: <CustomChartsMockup />,
      cta: {
        label: t('whatsNewPage.features.customCharts.cta', {
          defaultValue: 'Open custom charts',
        }),
        onPress: () => navigation.navigate('CustomReports'),
      },
    },
    {
      eyebrow: t('whatsNewPage.features.watch.eyebrow', {
        defaultValue: 'APPLE WATCH & WEAR OS',
      }),
      headline: t('whatsNewPage.features.watch.headline', {
        defaultValue: 'Your day on your wrist',
      }),
      body: t('whatsNewPage.features.watch.body', {
        defaultValue:
          'The watch app now comes to Apple Watch and Wear OS. See your goals, log water, weight, fasting, and medications, and run workouts that save to your diary, with effort ratings, jump rope, and route following on Apple Watch. Choose your pages in Watch settings.',
      }),
      hero: <WatchMockup />,
      // Settings only lists this row with a watch paired, because the screen
      // does nothing without one, so the button follows the same rule.
      ...(hasPairedWatch
        ? {
            cta: {
              label: t('whatsNewPage.features.watch.cta', {
                defaultValue: 'Open watch settings',
              }),
              onPress: () => navigation.navigate('WatchSettings'),
            },
          }
        : {}),
    },
    {
      eyebrow: t('whatsNewPage.features.weeklyGoal.eyebrow', {
        defaultValue: 'WEIGHT GOALS',
      }),
      headline: t('whatsNewPage.features.weeklyGoal.headline', {
        defaultValue: 'Set a weekly weight goal',
      }),
      body: t('whatsNewPage.features.weeklyGoal.body', {
        defaultValue:
          'Choose how much weight you want to lose or gain each week and Sparky works out your daily calorie target.',
      }),
      hero: <WeeklyGoalMockup />,
      cta: {
        label: t('whatsNewPage.features.weeklyGoal.cta', {
          defaultValue: 'Open calorie settings',
        }),
        onPress: () => navigation.navigate('CalorieSettings'),
      },
    },
    {
      eyebrow: t('whatsNewPage.features.medications.eyebrow', {
        defaultValue: 'MEDICATIONS',
      }),
      headline: t('whatsNewPage.features.medications.headline', {
        defaultValue: 'Track your medications',
      }),
      body: t('whatsNewPage.features.medications.body', {
        defaultValue:
          'Add your medications, set dose schedules, log each dose from the dashboard with optional reminders, and review adherence with a calendar and dose log.',
      }),
      hero: <MedicationsMockup />,
      ...(isFeatureOn('medications')
        ? {
            cta: {
              label: t('whatsNewPage.features.medications.cta', {
                defaultValue: 'Set up medications',
              }),
              onPress: () => navigation.navigate('MedicationsList'),
            },
          }
        : {}),
    },
    {
      eyebrow: t('whatsNewPage.features.cycle.eyebrow', {
        defaultValue: 'CYCLE & PREGNANCY',
      }),
      headline: t('whatsNewPage.features.cycle.headline', {
        defaultValue: 'Track your cycle & pregnancy',
      }),
      body: t('whatsNewPage.features.cycle.body', {
        defaultValue:
          'Comprehensive tracking for cycle phases, symptoms, flow, and pregnancy progress with tailored insights and goal adjustments.',
      }),
      hero: <CycleMockup />,
    },
    {
      eyebrow: t('whatsNewPage.features.workout.eyebrow', {
        defaultValue: 'WORKOUT & EXERCISES',
      }),
      headline: t('whatsNewPage.features.workout.headline', {
        defaultValue: 'Revamped workout workflows',
      }),
      body: t('whatsNewPage.features.workout.body', {
        defaultValue:
          'Streamlined exercise logging, updated exercise library management, and improved multi-set performance tracking.',
      }),
      hero: <WorkoutMockup />,
    },
    ...(showLiquidGlassCard
      ? [
          {
            eyebrow: t('whatsNewPage.features.ios.eyebrow', {
              defaultValue: 'iOS 26',
            }),
            headline: t('whatsNewPage.features.ios.headline', {
              defaultValue: 'A Liquid Glass look',
            }),
            body: t('whatsNewPage.features.ios.body', {
              defaultValue:
                'Turn on Liquid Glass navigation for translucent tabs and headers that pick up the color behind them. Toggle it anytime in App settings.',
            }),
            hero: <LiquidGlassMockup />,
            cta: {
              label: t('whatsNewPage.features.ios.cta', {
                defaultValue: 'Open settings',
              }),
              onPress: () => navigation.navigate('AppSettings'),
            },
          } satisfies Feature,
        ]
      : []),
    {
      eyebrow: t('whatsNewPage.features.chat.eyebrow', {
        defaultValue: 'ASK SPARKY',
      }),
      headline: t('whatsNewPage.features.chat.headline', {
        defaultValue: 'Chat with your AI coach',
      }),
      body: t('whatsNewPage.features.chat.body', {
        defaultValue:
          'Ask Sparky to log meals, plan what to eat, and answer questions about your day through chat.',
      }),
      hero: <ChatMockup />,
      cta: {
        label: t('whatsNewPage.features.chat.cta', {
          defaultValue: 'Start chatting',
        }),
        onPress: () => navigation.navigate('Chat'),
      },
    },
    {
      eyebrow: t('whatsNewPage.features.widget.eyebrow', {
        defaultValue: 'HOME SCREEN WIDGET',
      }),
      headline: t('whatsNewPage.features.widget.headline', {
        defaultValue: 'Calories on your home screen',
      }),
      body: t('whatsNewPage.features.widget.body', {
        defaultValue:
          "See where your day stands at a glance. Add SparkyFitness from your home screen's widget gallery.",
      }),
      hero: <WidgetMockup />,
    },
    {
      eyebrow: t('whatsNewPage.features.photo.eyebrow', {
        defaultValue: 'AI PHOTO SCAN',
      }),
      headline: t('whatsNewPage.features.photo.headline', {
        defaultValue: 'Snap a meal, log the macros',
      }),
      body: t('whatsNewPage.features.photo.body', {
        defaultValue:
          "Estimate nutrition from a photo when you're short on time.",
      }),
      hero: <PhotoMockup />,
      cta: {
        label: t('whatsNewPage.features.photo.cta', {
          defaultValue: 'Try it out',
        }),
        onPress: () =>
          navigation.navigate('FoodScan', {
            date: getTodayDate(),
            initialMode: 'photo',
          }),
      },
    },
  ];

  const header = useScreenHeader({
    title: t('whatsNewPage.title', { defaultValue: "What's New" }),
    left: { kind: 'back' },
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 16 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        {features.map((feature) => (
          <View
            key={feature.headline}
            className="bg-surface rounded-xl mb-4 shadow-sm overflow-hidden"
          >
            {feature.hero}

            <View className="p-4">
              <Text className="text-xs font-semibold tracking-wider text-accent-primary mb-1">
                {feature.eyebrow}
              </Text>
              <Text className="text-lg font-bold text-text-primary mb-1">
                {feature.headline}
              </Text>
              <Text className="text-text-secondary text-sm leading-5 mb-4">
                {feature.body}
              </Text>

              {feature.cta ? (
                <Pressable
                  onPress={feature.cta.onPress}
                  className="flex-row items-center self-end"
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text className="text-sm font-semibold text-accent-primary">
                    {feature.cta.label}
                  </Text>
                  <Icon
                    name="chevron-forward"
                    size={14}
                    color={accentColor}
                    weight="semibold"
                    style={{ marginLeft: 4 }}
                  />
                </Pressable>
              ) : null}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
};

export default WhatsNewScreen;
