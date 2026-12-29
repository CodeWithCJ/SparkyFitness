import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { v4 as uuidv4 } from 'uuid';
import {
  exerciseDistanceFromKm,
  exerciseDistanceToKm,
  exerciseDistanceUnitLabel,
  ownDistanceUnit,
} from '@workspace/shared';
import exerciseDb from '../models/exercise.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));

vi.mock('../config/logging', () => ({ log: vi.fn() }));

describe('ownDistanceUnit', () => {
  it('is the exercise setting for cardio', () => {
    expect(
      ownDistanceUnit({ distance_unit: 'm', modality: 'duration_distance' })
    ).toBe('m');
    expect(ownDistanceUnit({ distance_unit: 'm', category: 'Cardio' })).toBe(
      'm'
    );
  });

  it('is null when unset, unknown, or not cardio', () => {
    expect(ownDistanceUnit(null)).toBeNull();
    expect(ownDistanceUnit({ category: 'cardio' })).toBeNull();
    expect(
      ownDistanceUnit({ distance_unit: 'furlong', category: 'cardio' })
    ).toBeNull();
    expect(
      ownDistanceUnit({ distance_unit: 'm', modality: 'weight_distance' })
    ).toBeNull();
  });
});

describe('exercise distance conversion', () => {
  it('round-trips each unit through km', () => {
    expect(exerciseDistanceToKm(2000, 'm')).toBe(2);
    expect(exerciseDistanceFromKm(2, 'm')).toBe(2000);
    expect(exerciseDistanceToKm(1.5, 'miles')).toBeCloseTo(2.414, 3);
    expect(exerciseDistanceFromKm(5, 'km')).toBe(5);
    expect(exerciseDistanceUnitLabel('miles')).toBe('mi');
    expect(exerciseDistanceUnitLabel('m')).toBe('m');
  });
});

describe('exercise distance_unit writers', () => {
  const query = vi.fn();

  beforeEach(() => {
    vi.mocked(getClient).mockResolvedValue({
      query,
      release: vi.fn(),
    } as unknown as Awaited<ReturnType<typeof getClient>>);
    query.mockResolvedValue({ rows: [{ id: uuidv4() }] });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  async function created(value: unknown) {
    await exerciseDb.createExercise({
      user_id: uuidv4(),
      name: 'Rower',
      category: 'Cardio',
      distance_unit: value,
    });
    const [sql, params] = query.mock.lastCall as [string, unknown[]];
    expect(sql).toContain('distance_unit');
    return params[21];
  }

  it('stores a known unit on create, else null', async () => {
    expect(await created('m')).toBe('m');
    expect(await created('furlong')).toBeNull();
    expect(await created(undefined)).toBeNull();
  });

  async function updated(data: Record<string, unknown>) {
    await exerciseDb.updateExercise(uuidv4(), uuidv4(), data);
    const [sql, params] = query.mock.lastCall as [string, unknown[]];
    expect(sql).toContain(
      'distance_unit = CASE WHEN $22::boolean THEN $23::text'
    );
    return params.slice(21, 23);
  }

  it('sets, clears or keeps the unit on update', async () => {
    expect(await updated({ distance_unit: 'm' })).toEqual([true, 'm']);
    expect(await updated({ distance_unit: null })).toEqual([true, null]);
    expect(await updated({ name: 'Rower' })).toEqual([false, null]);
    expect(await updated({ distance_unit: 'furlong' })).toEqual([false, null]);
  });
});
