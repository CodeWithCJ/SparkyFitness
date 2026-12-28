import { randomUUID } from 'node:crypto';
// @ts-expect-error TS(7016): This package does not include supertest types.
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExerciseSessionResponse } from '@workspace/shared';
import { createTestApp, getSession } from './helpers/createTestApp.js';
import exerciseService from '../services/exerciseService.js';
import { getExerciseEntriesByDateV2 } from '../services/exerciseEntryHistoryService.js';
import { annotateUserExerciseSessions } from '../services/exerciseCalorieSplitService.js';

vi.mock('../models/userRepository.js', () => ({
  default: { ensureUserInitialization: vi.fn() },
}));
vi.mock('../services/exerciseService.js');
vi.mock('../services/exerciseEntryHistoryService.js');
vi.mock('../services/exerciseCalorieSplitService.js');

const app = createTestApp();
const userId = randomUUID();
const selectedDate = '2026-12-25';
const byDate = '/api/v2/exercise-entries/by-date';

describe('exercise diary route registration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockResolvedValue({
      user: { id: userId, lastLoginAt: new Date() },
    });
  });

  it('returns 404 for the retired path without looking up an entry or sessions', async () => {
    await request(app)
      .get('/api/exercise-entries/by-date')
      .query({ selectedDate })
      .expect(404);
    expect(exerciseService.getExerciseEntryById).not.toHaveBeenCalled();
    expect(getExerciseEntriesByDateV2).not.toHaveBeenCalled();
  });

  it('still validates and retrieves a single entry by UUID', async () => {
    await request(app).get('/api/exercise-entries/not-an-id').expect(400);
    const id = randomUUID();
    const entry = {
      id,
      activity_details: [],
      exclude_from_vo2_estimate: false,
    };
    vi.mocked(exerciseService.getExerciseEntryById).mockResolvedValue(entry);
    await request(app).get(`/api/exercise-entries/${id}`).expect(200, entry);
    expect(
      exerciseService.getExerciseEntryById
    ).toHaveBeenCalledExactlyOnceWith(userId, id);
  });

  it('rejects a missing or malformed date before reading the diary', async () => {
    await request(app).get(byDate).expect(400);
    await request(app)
      .get(byDate)
      .query({ selectedDate: '12/25/2026' })
      .expect(400);
    expect(getExerciseEntriesByDateV2).not.toHaveBeenCalled();
  });

  it('serves the annotated array of standalone and grouped sessions on v2', async () => {
    const entry = {
      id: randomUUID(),
      exercise_id: randomUUID(),
      entry_date: selectedDate,
      duration_minutes: 15,
      calories_burned: 90,
      source: 'manual',
      notes: null,
      distance: null,
      avg_heart_rate: null,
      superset_group: null,
      sets: [],
      exercise_snapshot: null,
      activity_details: [],
    };
    const individual = { ...entry, type: 'individual', name: 'Walk' } as const;
    const preset = {
      type: 'preset',
      id: randomUUID(),
      entry_date: selectedDate,
      name: 'Strength',
      description: null,
      notes: null,
      source: 'manual',
      workout_preset_id: null,
      status: 'completed',
      total_duration_minutes: 15,
      exercises: [{ ...entry, id: randomUUID(), exercise_id: randomUUID() }],
      activity_details: [],
    } satisfies ExerciseSessionResponse;
    const sessions = [individual, preset];
    const annotated = [{ ...individual, calorie_counted: true }, preset];
    vi.mocked(getExerciseEntriesByDateV2).mockResolvedValue(sessions);
    vi.mocked(annotateUserExerciseSessions).mockResolvedValue(annotated);

    await request(app)
      .get(byDate)
      .query({ selectedDate })
      .expect(200, annotated);
    expect(getExerciseEntriesByDateV2).toHaveBeenCalledExactlyOnceWith(
      userId,
      selectedDate
    );
    expect(annotateUserExerciseSessions).toHaveBeenCalledExactlyOnceWith(
      userId,
      sessions,
      selectedDate
    );
  });
});
