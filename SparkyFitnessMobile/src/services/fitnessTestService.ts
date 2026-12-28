import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type {
  CreateFitnessTestBody,
  CreateFitnessTestFromActivityBody,
  FitnessTestResponse,
} from '@workspace/shared';
import { queryClient } from '../hooks/queryClient';
import {
  fitnessTestCandidatesQueryKey,
  fitnessTestsQueryKey,
} from '../hooks/queryKeys';
import {
  createFitnessTest,
  createFitnessTestFromActivity,
  deleteFitnessTest,
  fetchFitnessTestCandidatesForActivity,
  fetchFitnessTests,
} from './api/fitnessTestApi';
import type { ServerConfig } from './storage';

/**
 * The person's running fitness tests. They live on the server so the AI
 * assistant and every device read the same paces; this keeps the React Query
 * copy in step after each change.
 */

async function load(): Promise<FitnessTestResponse[]> {
  return (await fetchFitnessTests()).tests;
}

/** Tests newest first, and the latest one. */
export function useFitnessTests(enabled = true) {
  const query = useQuery({
    queryKey: fitnessTestsQueryKey,
    queryFn: load,
    enabled,
    // The assistant or another device may have added a test.
    staleTime: 30_000,
  });
  const tests = useMemo(() => query.data ?? [], [query.data]);
  return {
    tests,
    latest: tests[0] ?? null,
    loaded: query.data !== undefined,
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}

/** Saves a test and refreshes the list. */
export async function saveFitnessTest(
  body: CreateFitnessTestBody,
  serverConfig?: ServerConfig
): Promise<FitnessTestResponse> {
  const saved = await createFitnessTest(body, serverConfig);
  await queryClient.invalidateQueries({ queryKey: fitnessTestsQueryKey });
  return saved;
}

export async function removeFitnessTest(id: string): Promise<void> {
  await deleteFitnessTest(id);
  await queryClient.invalidateQueries({ queryKey: fitnessTestsQueryKey });
}

/**
 * The tests a recorded run can count as (a synced Garmin run: its fastest
 * 5 km, farthest 12 or 30 minutes), measured on the server from its track.
 */
export function useFitnessTestCandidates(
  exerciseEntryId: string,
  enabled = true
) {
  return useQuery({
    queryKey: fitnessTestCandidatesQueryKey(exerciseEntryId),
    queryFn: () => fetchFitnessTestCandidatesForActivity(exerciseEntryId),
    enabled,
  });
}

/** Saves a recorded run as a test and refreshes the tests and the run's candidates. */
export async function saveFitnessTestFromActivity(
  body: CreateFitnessTestFromActivityBody
): Promise<FitnessTestResponse> {
  const saved = await createFitnessTestFromActivity(body);
  await queryClient.invalidateQueries({ queryKey: fitnessTestsQueryKey });
  return saved;
}
