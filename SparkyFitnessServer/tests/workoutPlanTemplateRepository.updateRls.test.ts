import { describe, expect, it, vi } from 'vitest';
import { updateWorkoutPlanTemplateWithClient as update } from '../models/workoutPlanTemplateRepository.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));

describe('updateWorkoutPlanTemplateWithClient', () => {
  it('changes no assignment or set when the plan update matches no row', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
    const client = { query } as never;
    const input = { plan_name: 'Plan', assignments: [] } as never;
    await expect(update(client, 42, 'owner', input)).rejects.toThrow(
      'Workout plan template not found.'
    );
    expect(query).toHaveBeenCalledTimes(1);
  });
});
