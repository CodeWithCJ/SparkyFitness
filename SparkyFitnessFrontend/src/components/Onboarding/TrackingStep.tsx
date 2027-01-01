import { useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  FEATURE_PLATFORMS,
  isFeatureEnabled,
  type ChoiceFeatureKey,
  type FeatureChoices,
  type FeatureChoicesPatch,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { choiceFeatureLabel } from '@/constants/webTabs';
import {
  useFeatureChoicesQuery,
  useUpdateFeatureChoices,
} from '@/hooks/Settings/useFeatureChoices';

/**
 * What the step offers: the features stored in `feature_choices` that are on
 * by default. Cycle is not one of them (the sex step covers it), nor are the
 * features that start off.
 */
const TRACKING_FEATURES = [
  'medications',
  'labResults',
  'immunizations',
  'bloodPressure',
  'oralCare',
  'bowelTracking',
  'routines',
  'injuries',
  'symptoms',
  'fasting',
  'recipeBook',
  'mindfulness',
  'social',
  'achievements',
] as const satisfies readonly ChoiceFeatureKey[];
type TrackingFeature = (typeof TRACKING_FEATURES)[number];
type TrackingDraft = Partial<Record<TrackingFeature, boolean>>;

function trackingHint(t: TFunction, feature: TrackingFeature): string {
  switch (feature) {
    case 'medications':
      return t(
        'onboarding.tracking.medications',
        'Medicines, supplements and GLP-1 doses'
      );
    case 'labResults':
      return t('onboarding.tracking.labResults', 'Blood test values over time');
    case 'immunizations':
      return t(
        'onboarding.tracking.immunizations',
        'Vaccines and when the next one is due'
      );
    case 'injuries':
      return t('onboarding.tracking.injuries', 'Injuries and how they feel');
    case 'bloodPressure':
      return t('onboarding.tracking.bloodPressure', 'Readings and their trend');
    case 'oralCare':
      return t('onboarding.tracking.oralCare', 'Brushing and flossing');
    case 'bowelTracking':
      return t('onboarding.tracking.bowelTracking', 'Bowel movements');
    case 'routines':
      return t(
        'onboarding.tracking.routines',
        'Personal care to tick off each day'
      );
    case 'symptoms':
      return t(
        'onboarding.tracking.symptoms',
        'How you feel, and what sets it off'
      );
    case 'fasting':
      return t('onboarding.tracking.fasting', 'A fasting timer and history');
    case 'recipeBook':
      return t('onboarding.tracking.recipeBook', 'Recipes and cooking steps');
    case 'mindfulness':
      return t('onboarding.tracking.mindfulness', 'Breathing and meditation');
    case 'social':
      return t(
        'onboarding.tracking.social',
        'Share meals and workouts with people on this server'
      );
    case 'achievements':
      return t(
        'onboarding.tracking.achievements',
        'XP, levels and badges for what you log'
      );
  }
}

/**
 * The change that puts each answered feature at its answer in both apps. Only
 * what differs is sent, so a feature nobody touched, or one already as
 * answered, stays without an explicit choice. Null when nothing differs.
 */
function trackingPatch(
  draft: TrackingDraft,
  choices: FeatureChoices
): FeatureChoicesPatch | null {
  const patch: FeatureChoicesPatch = {};
  for (const feature of TRACKING_FEATURES) {
    const on = draft[feature];
    if (on === undefined) continue;
    for (const platform of FEATURE_PLATFORMS) {
      const current = isFeatureEnabled(feature, platform, {
        choices,
        cycleEnabled: undefined,
      });
      if (current !== on) {
        patch[platform] = { ...patch[platform], [feature]: on };
      }
    }
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

interface TrackingStepProps {
  onContinue: () => void;
}

/**
 * "What do you want to track?" (#3746): one answer per feature for the website
 * and the mobile app. It starts from the current choices, so doing the
 * onboarding again never turns anything back on; a feature that is on in only
 * one app shows as mixed and keeps both choices until it is answered. The form
 * leaves this step out until the choices have loaded.
 */
export const TrackingStep = ({ onContinue }: TrackingStepProps) => {
  const { t } = useTranslation();
  const { data } = useFeatureChoicesQuery();
  const { mutate: updateChoices, isPending } = useUpdateFeatureChoices();
  const [draft, setDraft] = useState<TrackingDraft>({});

  if (!data) return null;
  const choices = data.feature_choices;

  const handleContinue = () => {
    const patch = trackingPatch(draft, choices);
    if (!patch) {
      onContinue();
      return;
    }
    // Not called once this step is left (Back while it saves). On an error the
    // API client shows the message and the answers stay here.
    updateChoices(patch, { onSuccess: () => onContinue() });
  };

  return (
    <>
      <h1
        id="onboarding-tracking-title"
        className="text-3xl font-bold text-foreground mb-2"
      >
        {t('onboarding.tracking.title', 'What do you want to track?')}
      </h1>
      <p
        id="onboarding-tracking-description"
        className="text-muted-foreground mb-6"
      >
        {t(
          'onboarding.tracking.description',
          "Untick what you don't need. It is then hidden on this website and in the mobile app. Its phone reminders stop by the next time you open the app. Nothing is deleted, and you can change this anytime in Settings → Features, separately for each app."
        )}
      </p>

      <div
        role="group"
        aria-labelledby="onboarding-tracking-title"
        aria-describedby="onboarding-tracking-description"
        className="divide-y divide-border rounded-xl border border-border bg-card"
      >
        {TRACKING_FEATURES.map((feature) => {
          const [web, mobile] = FEATURE_PLATFORMS.map((platform) =>
            isFeatureEnabled(feature, platform, {
              choices,
              cycleEnabled: undefined,
            })
          );
          const answer = draft[feature];
          const mixed = answer === undefined && web !== mobile;
          const id = `onboarding-tracking-${feature}`;
          return (
            <label
              key={feature}
              htmlFor={id}
              className="flex min-h-14 cursor-pointer items-center gap-4 px-4 py-2"
            >
              <Checkbox
                id={id}
                className="h-5 w-5"
                aria-labelledby={`${id}-label`}
                aria-describedby={`${id}-hint`}
                checked={mixed ? 'indeterminate' : (answer ?? web)}
                disabled={isPending}
                onCheckedChange={(checked) =>
                  setDraft((prev) => ({ ...prev, [feature]: checked === true }))
                }
              />
              <span className="min-w-0">
                <span
                  id={`${id}-label`}
                  className="block font-medium text-foreground"
                >
                  {choiceFeatureLabel(t, feature)}
                </span>
                <span
                  id={`${id}-hint`}
                  className="block text-sm text-muted-foreground"
                >
                  {trackingHint(t, feature)}
                  {mixed && (
                    <span className="block text-foreground">
                      {web
                        ? t(
                            'onboarding.tracking.offInMobileApp',
                            'Currently off in the mobile app'
                          )
                        : t(
                            'onboarding.tracking.offOnWebsite',
                            'Currently off on the website'
                          )}
                    </span>
                  )}
                </span>
              </span>
            </label>
          );
        })}
      </div>

      <Button
        onClick={handleContinue}
        disabled={isPending}
        className="w-full mt-8 h-14 text-lg rounded-full"
      >
        {isPending
          ? t('common.saving', 'Saving...')
          : t('onboarding.continue', 'Continue')}
      </Button>
      <Button
        variant="ghost"
        onClick={onContinue}
        disabled={isPending}
        className="w-full mt-2 h-11 rounded-full text-muted-foreground"
      >
        {t('onboarding.tracking.skip', 'Skip this step')}
      </Button>
    </>
  );
};
