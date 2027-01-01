import { api } from '@/api/api';
import type {
  MovementGuideListResponse,
  MovementGuideResponse,
  SaveMovementGuideBody,
} from '@workspace/shared';

export const fetchMovementGuides = async (
  exerciseId?: string
): Promise<MovementGuideListResponse> =>
  api.get(
    '/v2/exercise-movement-guides',
    exerciseId ? { params: { exercise_id: exerciseId } } : undefined
  );

export const saveMovementGuide = async (
  body: SaveMovementGuideBody
): Promise<MovementGuideResponse> =>
  api.put('/v2/exercise-movement-guides', { body });

export const deleteMovementGuide = async (id: string): Promise<void> =>
  api.delete(`/v2/exercise-movement-guides/${id}`);
