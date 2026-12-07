import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  exerciseEntrySport,
  type ExerciseEntryResponse,
} from '@workspace/shared';

import Vo2EstimateCard from './Vo2EstimateCard';
import { cardioSessionDetailQueryKey } from '../hooks/queryKeys';
import { fetchExerciseEntry } from '../services/api/exerciseStatsApi';

interface Vo2EstimateForEntryProps {
  exerciseEntryId: string;
}

/**
 * The "use in VO2 max estimate" switch for a cardio session opened from the
 * stats lists, which carry no copy of the entry's setting. Reads the entry
 * under the same key as the shoe picker and the cardio detail hook, so it is
 * one request, and writes the new choice back into that cache. Shown only
 * for a run, decided from that entry with the shared `exerciseEntrySport`
 * (the server's `activity_sport`, the same reading as the VO2 max report), so
 * a provider run whose name does not say "run" still gets the switch.
 */
const Vo2EstimateForEntry: React.FC<Vo2EstimateForEntryProps> = ({
  exerciseEntryId,
}) => {
  const queryClient = useQueryClient();
  const queryKey = cardioSessionDetailQueryKey('entry', exerciseEntryId);
  const entryQuery = useQuery({
    queryKey,
    queryFn: () => fetchExerciseEntry(exerciseEntryId),
  });

  if (!entryQuery.data || exerciseEntrySport(entryQuery.data) !== 'running') {
    return null;
  }
  return (
    <Vo2EstimateCard
      exerciseEntryId={exerciseEntryId}
      excluded={entryQuery.data.exclude_from_vo2_estimate === true}
      onChanged={(excluded) =>
        queryClient.setQueryData<ExerciseEntryResponse>(queryKey, (old) =>
          old ? { ...old, exclude_from_vo2_estimate: excluded } : old
        )
      }
    />
  );
};

export default Vo2EstimateForEntry;
