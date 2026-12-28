import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  GARMIN_PROVIDER_TYPES,
  type HeartRateZonesResponse,
  type UpdateHeartRateZonesBody,
} from '@workspace/shared';
import {
  fetchGarminHeartRateZones,
  fetchHeartRateZones,
  saveHeartRateZones,
} from '../services/api/heartRateZonesApi';
import { heartRateZonesQueryKey } from './queryKeys';
import { useExternalProviders } from './useExternalProviders';
import { useRefetchOnFocus } from './useRefetchOnFocus';

// Both kinds of Garmin connection (sign-in and Personal API key) read zones.
const GARMIN_ONLY = new Set<string>(GARMIN_PROVIDER_TYPES);

/**
 * The person's heart rate zones as the server works them out (their own
 * settings, else their date of birth). Every screen that needs a bpm range
 * reads it here, so suggestions and charts follow the Settings screen.
 */
export function useHeartRateZones(enabled = true) {
  const query = useQuery({
    queryKey: heartRateZonesQueryKey,
    queryFn: fetchHeartRateZones,
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled);
  return {
    zones: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

export function useUpdateHeartRateZones() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateHeartRateZonesBody) => saveHeartRateZones(body),
    onSuccess: (data: HeartRateZonesResponse) => {
      queryClient.setQueryData(heartRateZonesQueryKey, data);
    },
  });
}

/**
 * Whether a Garmin Connect account is linked, and a call that reads the zones
 * set on it. Reading saves nothing; the screen fills its form and the person
 * presses Save.
 */
export function useGarminHeartRateZones() {
  const { providers } = useExternalProviders({ filterSet: GARMIN_ONLY });
  return {
    linked: providers.length > 0,
    read: fetchGarminHeartRateZones,
  };
}
