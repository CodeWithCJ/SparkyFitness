import { api } from '@/api/api';
import type {
  ExerciseEquipmentLink,
  GetExerciseEquipmentLinksResponse,
  SetExerciseEquipmentLinkBody,
} from '@workspace/shared';

/** An older server without the route answers 404: no links then. */
export const fetchExerciseEquipmentLinks =
  async (): Promise<GetExerciseEquipmentLinksResponse> => {
    const response: GetExerciseEquipmentLinksResponse | null = await api.get(
      '/v2/exercise-equipment-links',
      { suppress404Toast: true }
    );
    return response ?? { links: [] };
  };

export const setExerciseEquipmentLink = async (
  exerciseId: string,
  body: SetExerciseEquipmentLinkBody
): Promise<ExerciseEquipmentLink> => {
  return api.put(
    `/v2/exercise-equipment-links/${encodeURIComponent(exerciseId)}`,
    { body }
  );
};

/** Clearing a link that is already gone (404) is not an error. */
export const clearExerciseEquipmentLink = async (
  exerciseId: string
): Promise<void> => {
  await api.delete(
    `/v2/exercise-equipment-links/${encodeURIComponent(exerciseId)}`,
    { suppress404Toast: true }
  );
};
