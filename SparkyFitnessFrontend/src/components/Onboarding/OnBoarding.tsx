import {
  useMostRecentWeightQuery,
  useMostRecentHeightQuery,
} from '@/hooks/Diary/useDailyProgress';
import { useProfileQuery } from '@/hooks/Settings/useProfile';
import { useExternalProvidersQuery } from '@/hooks/Settings/useExternalProviderSettings';
import { useFeatureChoicesQuery } from '@/hooks/Settings/useFeatureChoices';
import { OnBoardingForm } from './OnBoardingForm';
import { useAuth } from '@/hooks/useAuth';

interface OnBoardingProps {
  onOnboardingComplete: () => void;
}

const OnBoarding = ({ onOnboardingComplete }: OnBoardingProps) => {
  const { user } = useAuth();
  const { data: profileData, isPending: isProfilePending } = useProfileQuery(
    user?.activeUserId
  );
  const { data: weightData, isPending: isWeightPending } =
    useMostRecentWeightQuery();
  const { data: heightData, isPending: isHeightPending } =
    useMostRecentHeightQuery();
  const { isPending: isProvidersPending } = useExternalProvidersQuery();
  // Not waited for: only the optional tracking step needs the choices.
  const { data: featureChoices } = useFeatureChoicesQuery();

  if (
    isProfilePending ||
    isWeightPending ||
    isHeightPending ||
    isProvidersPending
  ) {
    return null;
  }

  return (
    <OnBoardingForm
      onOnboardingComplete={onOnboardingComplete}
      profileData={profileData ?? undefined}
      weightData={weightData ?? undefined}
      heightData={heightData ?? undefined}
      canChooseTracking={Boolean(featureChoices)}
    />
  );
};

export default OnBoarding;
