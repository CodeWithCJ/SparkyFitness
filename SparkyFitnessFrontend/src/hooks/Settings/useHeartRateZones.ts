import { preferencesKeys } from '@/api/keys/settings';
import { garminKeys } from '@/api/keys/integrations';
import { fetchGarminStatus } from '@/api/Settings/externalProviderService';
import {
  getGarminHeartRateZones,
  getHeartRateZones,
  updateHeartRateZones,
} from '@/api/Settings/heartRateZones';
import { zone2TrendKey } from '@/hooks/Reports/useZone2Trend';
import { useAuth } from '@/hooks/useAuth';
import { useProfileQuery } from '@/hooks/Settings/useProfile';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  defaultHeartRateZones,
  heartRateDisplayBands,
  resolveHeartRateZones,
  resolvedHeartRateZonesFromResponse,
  todayInZone,
  type HeartRateZonesResponse,
  type UpdateHeartRateZonesBody,
} from '@workspace/shared';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

const safeTodayInZone = (timezone?: string): string => {
  const tz = timezone?.trim() || 'UTC';
  try {
    return todayInZone(tz);
  } catch {
    return todayInZone('UTC');
  }
};

export const useHeartRateZones = () => {
  const { user } = useAuth();
  const { t } = useTranslation();
  // /v2/heart-rate-zones is owner-only (requireSelfActor); skip it while
  // acting on behalf of a family member to avoid 403 error toasts and never
  // apply the delegate's own settings to the target user.
  const isActingOnBehalf = Boolean(
    user?.activeUserId && user.activeUserId !== user.id
  );
  return useQuery({
    queryKey: preferencesKeys.heartRateZones(),
    queryFn: getHeartRateZones,
    enabled: !!user && !isActingOnBehalf,
    meta: {
      errorMessage: t(
        'settings.heartRateZones.failedToLoad',
        'Failed to load heart rate zones.'
      ),
    },
  });
};

export const useUpdateHeartRateZonesMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (body: UpdateHeartRateZonesBody) => updateHeartRateZones(body),
    onSuccess: (data: HeartRateZonesResponse) => {
      queryClient.setQueryData(preferencesKeys.heartRateZones(), data);
      // The Zone 2 trend is measured against these zones.
      queryClient.invalidateQueries({ queryKey: zone2TrendKey });
    },
    meta: {
      errorMessage: t(
        'settings.heartRateZones.failedToSave',
        'Failed to save heart rate zones. Check the values and try again.'
      ),
      successMessage: t(
        'settings.heartRateZones.saved',
        'Heart rate zones saved.'
      ),
    },
  });
};

/**
 * The person's resolved zones for a chart or legend. Until their zones load
 * (or when the request fails) this is the shared default, `isDefault` true,
 * so a report can say the zones are not confirmed yet. `bands` is what to
 * draw: five zones, or four tiers if the person chose that.
 *
 * While acting on behalf of another user (family/delegate context), the
 * owner-only `/v2/heart-rate-zones` endpoint is skipped and zones are resolved
 * from the target user's profile (`date_of_birth`) instead of the delegate's
 * own settings.
 */
export const useResolvedHeartRateZones = (timezone?: string) => {
  const { user } = useAuth();
  const activeUserId = user?.activeUserId || user?.id || undefined;
  const isActingOnBehalf = Boolean(
    user?.activeUserId && user.activeUserId !== user.id
  );
  const { data } = useHeartRateZones();
  const { data: targetProfile } = useProfileQuery(
    isActingOnBehalf ? activeUserId : undefined
  );
  return useMemo(() => {
    if (isActingOnBehalf) {
      const resolved = targetProfile
        ? resolveHeartRateZones({
            dateOfBirth: targetProfile.date_of_birth,
            today: safeTodayInZone(timezone),
          })
        : defaultHeartRateZones();
      return {
        resolved,
        isDefault: !targetProfile,
        displayZones: 5 as const,
        bands: heartRateDisplayBands(resolved.zones, 5),
      };
    }
    const resolved = resolvedHeartRateZonesFromResponse(data);
    const displayZones = data?.settings.display_zones ?? 5;
    return {
      resolved,
      isDefault: !data,
      displayZones,
      bands: heartRateDisplayBands(resolved.zones, displayZones),
    };
  }, [isActingOnBehalf, targetProfile, timezone, data]);
};

/** Whether a Garmin Connect account is linked (shares the status query's cache). */
export const useGarminLinkedForZones = () => {
  const { user } = useAuth();
  const { data } = useQuery({
    queryKey: garminKeys.status,
    queryFn: fetchGarminStatus,
    enabled: !!user,
  });
  return Boolean(data?.isLinked);
};

/** Reads the zones set on the linked Garmin account; the caller decides what to apply. */
export const useGarminHeartRateZonesMutation = () => {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: getGarminHeartRateZones,
    meta: {
      errorMessage: t(
        'settings.heartRateZones.garminFailed',
        'Could not read heart rate zones from Garmin Connect.'
      ),
    },
  });
};
