import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, type QueryClient } from '@tanstack/react-query';

const STORAGE_KEY = 'garminProgramSentThrough';
const queryKey = ['garminProgramSentThrough'] as const;

/**
 * The last day (YYYY-MM-DD) of a run program the person has sent to Garmin
 * Connect in one go, remembered on this phone only so the Diary stops offering
 * to send what is already on their Garmin calendar. Null when nothing was sent.
 */
export function useGarminProgramSentThrough(): string | null {
  const query = useQuery({
    queryKey,
    queryFn: async () => (await AsyncStorage.getItem(STORAGE_KEY)) ?? null,
    staleTime: Infinity,
  });
  return query.data ?? null;
}

/** Remembers that the program was sent through `lastDay` (keeps the later day). */
export async function rememberProgramSentToGarmin(
  queryClient: QueryClient,
  lastDay: string
): Promise<void> {
  const current = await AsyncStorage.getItem(STORAGE_KEY);
  const next = current && current > lastDay ? current : lastDay;
  await AsyncStorage.setItem(STORAGE_KEY, next);
  queryClient.setQueryData(queryKey, next);
}
