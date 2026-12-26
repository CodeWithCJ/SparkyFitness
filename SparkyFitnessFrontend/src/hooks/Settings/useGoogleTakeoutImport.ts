import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  previewGoogleTakeout,
  importGoogleTakeout,
} from '@/api/Settings/googleTakeoutApi';
import type {
  GoogleTakeoutFilePayload,
  GoogleTakeoutImportRequest,
} from '@workspace/shared';

export function useGoogleTakeoutImport() {
  const queryClient = useQueryClient();

  const previewMutation = useMutation({
    mutationFn: (files: GoogleTakeoutFilePayload[]) =>
      previewGoogleTakeout(files),
  });

  const importMutation = useMutation({
    mutationFn: (payload: GoogleTakeoutImportRequest) =>
      importGoogleTakeout(payload),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
  });

  return {
    previewTakeout: previewMutation.mutateAsync,
    importTakeout: importMutation.mutateAsync,
  };
}
