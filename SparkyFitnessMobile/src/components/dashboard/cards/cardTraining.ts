import { usePreferences } from '../../../hooks/usePreferences';

export function useTrainingFirstDay() {
  const { preferences } = usePreferences();
  const first = preferences?.first_day_of_week;
  return typeof first === 'number' && first >= 0 && first <= 6 ? first : 0;
}
