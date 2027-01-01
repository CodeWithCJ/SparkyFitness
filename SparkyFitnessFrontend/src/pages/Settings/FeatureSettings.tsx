import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  Apple,
  BookOpen,
  Gauge,
  HeartPulse,
  ListChecks,
  Snowflake,
  UsersRound,
  Sparkles,
  Timer,
  ToggleRight,
  type LucideIcon,
  Video,
  Toilet,
} from 'lucide-react';
import {
  FEATURE_GROUPS,
  FEATURE_KEYS,
  OPTIONAL_FEATURES,
  isFeatureOffered,
  type ChoiceFeatureKey,
  type FeatureGroup,
  type FeatureKey,
} from '@workspace/shared';
import { AccordionContent, AccordionTrigger } from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import {
  useAchievementsOverview,
  useAchievementsStatus,
  useLeaveAchievementLeaderboard,
} from '@/hooks/Achievements/useAchievements';
import { useSetWebFeatureChoice } from '@/hooks/Settings/useFeatureChoices';
import {
  useCycleSwitch,
  useWebFeatures,
} from '@/hooks/Settings/useWebFeatures';
import {
  choiceFeatureLabel,
  cycleTabIcon,
  cycleTabLabel,
  webTabIcon,
} from '@/constants/webTabs';
import Tooth from '@/components/icons/Tooth';
import { CycleSetupPrompt } from './CycleSetupPrompt';

function FeatureIcon({ icon: Icon }: { icon: LucideIcon }) {
  return <Icon className="h-4 w-4 text-muted-foreground" />;
}

function groupLabel(t: TFunction, group: FeatureGroup): string {
  switch (group) {
    case 'health':
      return t('settings.features.groups.health', 'Health');
    case 'nutrition':
      return t('settings.features.groups.nutrition', 'Nutrition');
    case 'training':
      return t('settings.features.groups.training', 'Training');
    case 'wellbeing':
      return t('settings.features.groups.wellbeing', 'Wellbeing');
  }
}

/**
 * Cycle tracking: one switch for the whole account, so it also shows or hides
 * cycle in the mobile app. Named like its tab, so discreet mode never says
 * Cycle here either.
 */
function CycleFeatureRow() {
  const { t } = useTranslation();
  const cycle = useCycleSwitch();
  const discreet = cycle.settings?.discreet_mode === true;

  // Until the settings are known, so is discreet mode: show nothing that
  // could name cycle.
  if (cycle.state === 'loading') {
    return (
      <div className="h-10 animate-pulse rounded-md bg-muted/40" aria-hidden />
    );
  }
  if (cycle.state === 'loadFailed') {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-sm text-destructive">
          {t('settings.features.loadError', 'Could not load this setting.')}
        </p>
        <Button variant="outline" size="sm" onClick={cycle.reload}>
          {t('common.retry', 'Retry')}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-0.5">
          <Label htmlFor="feature-cycle" className="flex items-center gap-2">
            <FeatureIcon icon={cycleTabIcon(cycle.settings)} />
            {cycleTabLabel(t, cycle.settings)}
          </Label>
          {!discreet && (
            <p className="text-sm text-muted-foreground">
              {t(
                'settings.features.cycle.description',
                'Track periods, fertility and pregnancy.'
              )}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {t(
              'settings.features.cycle.scope',
              'One switch for the website and the mobile app.'
            )}
          </p>
        </div>
        <Switch
          id="feature-cycle"
          checked={cycle.on}
          disabled={cycle.state !== 'ready' || cycle.isPending}
          onCheckedChange={cycle.setOn}
        />
      </div>
      {cycle.needsSetup && <CycleSetupPrompt onOpen={cycle.openSetup} />}
    </div>
  );
}

/**
 * A feature with one choice per platform (`feature_choices`): this switch
 * changes the website only. It can be used once the choices have loaded;
 * until then, and on a server older than Features, it shows the default, so
 * nothing looks off that is not.
 */
function ChoiceFeatureRow({
  feature,
  icon,
  label,
  description,
  children,
}: {
  feature: ChoiceFeatureKey;
  icon: LucideIcon;
  label: string;
  description: string;
  /** Shown under the switch while the feature is on. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const { isEnabled } = useWebFeatures();
  const choice = useSetWebFeatureChoice();
  const switchId = `feature-${feature}`;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-0.5">
          <Label htmlFor={switchId} className="flex items-center gap-2">
            <FeatureIcon icon={icon} />
            {label}
          </Label>
          <p className="text-sm text-muted-foreground">{description}</p>
          <p className="text-xs text-muted-foreground">
            {t(
              'settings.features.webOnly',
              'Only this website. The mobile app has its own switch.'
            )}
          </p>
          {choice.state === 'serverTooOld' && (
            <p className="text-xs text-muted-foreground">
              {t(
                'settings.features.serverTooOld',
                'Update your SparkyFitness server to change this.'
              )}
            </p>
          )}
        </div>
        <Switch
          id={switchId}
          checked={isEnabled(feature)}
          disabled={choice.state !== 'ready' || choice.isPending}
          onCheckedChange={(on) => choice.setFeatureOn(feature, on)}
        />
      </div>
      {isEnabled(feature) && children}
      {choice.state === 'loadFailed' && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-destructive">
            {t('settings.features.loadError', 'Could not load this setting.')}
          </p>
          <Button variant="outline" size="sm" onClick={choice.reload}>
            {t('common.retry', 'Retry')}
          </Button>
        </div>
      )}
    </div>
  );
}

function MedicationsFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="medications"
      icon={webTabIcon('medications')}
      label={choiceFeatureLabel(t, 'medications')}
      description={t(
        'settings.features.medications.description',
        'Medications, supplements and GLP-1 tracking. Supplement nutrients still count in your totals.'
      )}
    />
  );
}

function LabResultsFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="labResults"
      icon={webTabIcon('labs')}
      label={choiceFeatureLabel(t, 'labResults')}
      description={t(
        'settings.features.labResults.description',
        'Record blood tests and follow each marker over time.'
      )}
    />
  );
}

function InjuriesFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="injuries"
      icon={webTabIcon('injuries')}
      label={choiceFeatureLabel(t, 'injuries')}
      description={t(
        'settings.features.injuries.description',
        'Follow an injury with 0 to 10 pain ratings beside your running and lifting.'
      )}
    />
  );
}

function ImmunizationsFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="immunizations"
      icon={webTabIcon('immunizations')}
      label={choiceFeatureLabel(t, 'immunizations')}
      description={t(
        'settings.features.immunizations.description',
        'Keep a record of the vaccines you have had, with dose, lot and next-due date.'
      )}
    />
  );
}

function BloodPressureFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="bloodPressure"
      icon={Gauge}
      label={choiceFeatureLabel(t, 'bloodPressure')}
      description={t(
        'settings.features.bloodPressure.description',
        'Log blood pressure readings and follow the trend in Check-In.'
      )}
    />
  );
}

function OralCareFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="oralCare"
      icon={Tooth}
      label={choiceFeatureLabel(t, 'oralCare')}
      description={t(
        'settings.features.oralCare.description',
        'Log brushing, flossing and the rest, with a daily goal and a streak.'
      )}
    />
  );
}

function BowelTrackingFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="bowelTracking"
      icon={Toilet}
      label={choiceFeatureLabel(t, 'bowelTracking')}
      description={t(
        'settings.features.bowelTracking.description',
        'Log bowel movements with the Bristol scale and see how often and what kind.'
      )}
    />
  );
}

function RoutinesFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="routines"
      icon={ListChecks}
      label={choiceFeatureLabel(t, 'routines')}
      description={t(
        'settings.features.routines.description',
        'Scheduled personal-care routines to tick off each day, with streaks and reminders in the mobile app.'
      )}
    >
      <p className="text-sm text-muted-foreground">
        {t(
          'settings.features.routines.setupNote',
          'Routines are Yes / No custom categories. Add and edit them in Settings → Custom categories.'
        )}{' '}
        <Link
          to="/settings?section=custom-categories&add=routine"
          className="underline underline-offset-2"
        >
          {t('settings.features.routines.setupAction', 'Add a routine')}
        </Link>
      </p>
    </ChoiceFeatureRow>
  );
}

function SymptomsFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="symptoms"
      icon={HeartPulse}
      label={choiceFeatureLabel(t, 'symptoms')}
      description={t(
        'settings.features.symptoms.description',
        'Log symptoms and episodes with their severity, triggers and what helped, and see patterns in Reports.'
      )}
    />
  );
}

function FastingFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="fasting"
      icon={Timer}
      label={choiceFeatureLabel(t, 'fasting')}
      description={t(
        'settings.features.fasting.description',
        'Time your fasts, with a goal, a history and a report. Mood check-ins stay in Check-In, and a fast already running keeps running.'
      )}
    />
  );
}

/** Named and drawn like its Check-In tab. */
function MindfulnessFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="mindfulness"
      icon={Sparkles}
      label={choiceFeatureLabel(t, 'mindfulness')}
      description={t(
        'settings.features.mindfulness.description',
        'Log breathing and meditation sessions, with a breathing pacer and a meditation timer.'
      )}
    />
  );
}

function AiCoachesFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="aiCoaches"
      icon={Sparkles}
      label={choiceFeatureLabel(t, 'aiCoaches')}
      description={t(
        'settings.features.aiCoaches.description',
        'AI coaches that watch your food, training and sleep and send a short message when something is worth saying. Set them up in Settings → Wellness → Coaches.'
      )}
    />
  );
}

function RecipeBookFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="recipeBook"
      icon={BookOpen}
      label={choiceFeatureLabel(t, 'recipeBook')}
      description={t(
        'settings.features.recipeBook.description',
        'Show recipe details, filters, cooking instructions and imports from a link, text or photo. Saved meals stay available when this is off.'
      )}
    />
  );
}

function SeasonalFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="seasonal"
      icon={Snowflake}
      label={choiceFeatureLabel(t, 'seasonal')}
      description={t(
        'settings.features.seasonal.description',
        'Snow around Christmas, fireworks around New Year, and your Year in Review on the Diary around them.'
      )}
    />
  );
}

function SocialFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="social"
      icon={UsersRound}
      label={choiceFeatureLabel(t, 'social')}
      description={t(
        'settings.features.social.description',
        'A feed where you share posts, meals and workouts with followers, family or everyone on this server. Turning it off hides it; your posts stay.'
      )}
    />
  );
}

function AchievementsFeatureRow() {
  const { t } = useTranslation();
  const { isEnabled } = useWebFeatures();
  const serverOn = useAchievementsStatus().data?.enabled === true;
  const off = !isEnabled('achievements');
  // Off here only: the mobile app may still show it, and so may the board.
  const { data } = useAchievementsOverview(serverOn && off);
  const leave = useLeaveAchievementLeaderboard();
  return (
    <div className="space-y-2">
      <ChoiceFeatureRow
        feature="achievements"
        icon={webTabIcon('achievements')}
        label={choiceFeatureLabel(t, 'achievements')}
        description={t(
          'settings.features.achievements.description',
          'XP, levels and badges for what you already log, weekly quests and an optional leaderboard. Scoring goes on while it is off, so you lose nothing.'
        )}
      />
      {off && data?.leaderboard.joined && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">
            {t(
              'settings.features.achievements.stillJoined',
              'You joined the leaderboard. Others stop seeing you once Achievements is also off in the mobile app, or when you leave.'
            )}
          </p>
          <Button
            variant="outline"
            size="sm"
            disabled={leave.isPending}
            onClick={() => leave.mutate()}
          >
            {t('achievements.leaderboard.leave', 'Leave leaderboard')}
          </Button>
        </div>
      )}
    </div>
  );
}

function NutriScoreFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="nutriScore"
      icon={Apple}
      label={choiceFeatureLabel(t, 'nutriScore')}
      description={t(
        'settings.features.nutriScore.description',
        'Show the Nutri-Score grade (A to E) on foods. It is a European label, so it is off by default.'
      )}
    />
  );
}

function RepCountingFeatureRow() {
  const { t } = useTranslation();
  return (
    <ChoiceFeatureRow
      feature="repCounting"
      icon={Video}
      label={choiceFeatureLabel(t, 'repCounting')}
      description={t(
        'settings.features.repCounting.description',
        'Teach your own movement from a video, for the app to count reps with. Beta.'
      )}
    />
  );
}

/** One row per feature. A new registry key needs its own row here. */
function FeatureRow({ feature }: { feature: FeatureKey }): ReactElement {
  switch (feature) {
    case 'cycle':
      return <CycleFeatureRow />;
    case 'medications':
      return <MedicationsFeatureRow />;
    case 'labResults':
      return <LabResultsFeatureRow />;
    case 'injuries':
      return <InjuriesFeatureRow />;
    case 'immunizations':
      return <ImmunizationsFeatureRow />;
    case 'bloodPressure':
      return <BloodPressureFeatureRow />;
    case 'oralCare':
      return <OralCareFeatureRow />;
    case 'bowelTracking':
      return <BowelTrackingFeatureRow />;
    case 'routines':
      return <RoutinesFeatureRow />;
    case 'symptoms':
      return <SymptomsFeatureRow />;
    case 'fasting':
      return <FastingFeatureRow />;
    case 'mindfulness':
      return <MindfulnessFeatureRow />;
    case 'aiCoaches':
      return <AiCoachesFeatureRow />;
    case 'recipeBook':
      return <RecipeBookFeatureRow />;
    case 'recipesTab':
      // App-only for now (`platforms: ['mobile']`), so the website never
      // offers it; an empty row keeps this switch total.
      return <></>;
    case 'nutriScore':
      return <NutriScoreFeatureRow />;
    case 'repCounting':
      return <RepCountingFeatureRow />;
    case 'seasonal':
      return <SeasonalFeatureRow />;
    case 'social':
      return <SocialFeatureRow />;
    case 'achievements':
      return <AchievementsFeatureRow />;
  }
}

/**
 * Settings > Profile & Account > Features: turn whole features on or off on
 * this website, grouped as in the shared registry. Only the account owner can
 * change them; someone acting for them gets a note instead of the switches.
 */
export const FeatureSettings = () => {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();

  return (
    <>
      <AccordionTrigger
        className="flex items-center gap-2 p-4 hover:no-underline"
        description={t(
          'settings.features.description',
          'Turn whole features on or off on this website'
        )}
      >
        <ToggleRight className="h-5 w-5" />
        {t('settings.features.title', 'Features')}
      </AccordionTrigger>
      <AccordionContent className="p-4 pt-0 space-y-4">
        {isActingOnBehalf ? (
          <p className="text-sm text-muted-foreground">
            {t(
              'settings.features.actingOnBehalf',
              'Only the account owner can turn features on or off.'
            )}
          </p>
        ) : (
          FEATURE_GROUPS.map((group) => {
            const keys = FEATURE_KEYS.filter(
              (key) =>
                OPTIONAL_FEATURES[key].group === group &&
                isFeatureOffered(key, 'web')
            );
            if (keys.length === 0) return null;
            return (
              <section key={group} className="space-y-3">
                <h3 className="text-sm font-semibold">
                  {groupLabel(t, group)}
                </h3>
                {keys.map((key) => (
                  <FeatureRow key={key} feature={key} />
                ))}
              </section>
            );
          })
        )}
        <p className="text-sm text-muted-foreground">
          {t(
            'settings.features.footnote',
            'Turning a feature off only hides it: nothing is deleted, and syncs and imports keep running.'
          )}
        </p>
      </AccordionContent>
    </>
  );
};
