import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import i18n from 'i18next';
import {
  dailyVo2MaxReadings,
  VO2_MAX_CUSTOM_CATEGORY,
  type Vo2MaxDayReading,
} from '@workspace/shared';
import { getCategories } from '@/api/Settings/customCategoryService';
import { fetchCustomMeasurementsRange } from '@/api/CheckIn/checkInService';
import { checkInKeys } from '@/api/keys/checkin';
import { useDailyHealthMetrics } from '@/hooks/useGenericHealth';

/**
 * VO2 max readings over the window, one per day, oldest first. Health sync
 * files a `vo2_max` custom measurement and providers such as Garmin fill the
 * daily health metrics; `dailyVo2MaxReadings` (shared with the mobile app)
 * merges both without averaging sources.
 */
export const useVo2MaxReadings = (
  startDate: string,
  endDate: string,
  userId?: string
): Vo2MaxDayReading[] => {
  const { data: daily } = useDailyHealthMetrics(startDate, endDate, userId);
  const { data: custom } = useQuery({
    queryKey: checkInKeys.vo2MaxCustom(startDate, endDate, userId),
    queryFn: async () => {
      const categories = await getCategories();
      const category = categories.find(
        (c) => c.name === VO2_MAX_CUSTOM_CATEGORY
      );
      if (!category) return [];
      return fetchCustomMeasurementsRange(category.id, startDate, endDate);
    },
    enabled: Boolean(startDate && endDate),
    meta: {
      errorMessage: i18n.t(
        'hooks.useVo2MaxReadings.failedToLoad',
        'Failed to load VO2 max readings.'
      ),
    },
  });
  return useMemo(() => dailyVo2MaxReadings(custom, daily), [custom, daily]);
};
