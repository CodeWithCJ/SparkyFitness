import { usePreferences } from '../../../hooks/usePreferences';

export function useTrainingFirstDay(isConnected: boolean) {
  const { preferences } = usePreferences({ enabled: isConnected });
  const first = preferences?.first_day_of_week;
  return typeof first === 'number' && first >= 0 && first <= 6 ? first : 0;
}
