import type {
  CreateFitnessTestBody,
  CreateFitnessTestFromActivityBody,
  FitnessTestActivityCandidatesResponse,
  FitnessTestListResponse,
  FitnessTestResponse,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import { cachedRead } from '../../offline/cachedRead';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import type { ServerConfig } from '../storage';

const SERVICE = 'Fitness Test API';

/** The person's fitness tests, newest first. */
export const fetchFitnessTestsFromServer =
  (): Promise<FitnessTestListResponse> =>
    apiFetch<FitnessTestListResponse>({
      endpoint: '/api/v2/fitness-tests',
      serviceName: SERVICE,
      operation: 'fetch fitness tests',
    });

export const fetchFitnessTests = (): Promise<FitnessTestListResponse> =>
  cachedRead(
    CACHE_COLLECTIONS.fitnessTests,
    SINGLE_DOCUMENT_KEY,
    fetchFitnessTestsFromServer
  );

/** Saves a test; the server works the result and paces out from the measurements. */
export const createFitnessTest = (
  body: CreateFitnessTestBody,
  serverConfig?: ServerConfig
): Promise<FitnessTestResponse> =>
  apiFetch<FitnessTestResponse>({
    endpoint: '/api/v2/fitness-tests',
    serviceName: SERVICE,
    operation: 'save fitness test',
    method: 'POST',
    body,
    serverConfig,
  });

export const deleteFitnessTest = (id: string): Promise<void> =>
  apiFetch<void>({
    endpoint: `/api/v2/fitness-tests/${id}`,
    serviceName: SERVICE,
    operation: 'delete fitness test',
    method: 'DELETE',
  });

/** The tests a recorded run (a synced Garmin run) can count as; nothing is saved. */
export const fetchFitnessTestCandidatesForActivity = (
  exerciseEntryId: string
): Promise<FitnessTestActivityCandidatesResponse> =>
  apiFetch<FitnessTestActivityCandidatesResponse>({
    endpoint: `/api/v2/fitness-tests/from-activity/${encodeURIComponent(exerciseEntryId)}`,
    serviceName: SERVICE,
    operation: 'fetch fitness test candidates for activity',
  });

/** Saves a recorded run as a test; the server measures it from the stored track. */
export const createFitnessTestFromActivity = (
  body: CreateFitnessTestFromActivityBody
): Promise<FitnessTestResponse> =>
  apiFetch<FitnessTestResponse>({
    endpoint: '/api/v2/fitness-tests/from-activity',
    serviceName: SERVICE,
    operation: 'save fitness test from activity',
    method: 'POST',
    body,
  });
