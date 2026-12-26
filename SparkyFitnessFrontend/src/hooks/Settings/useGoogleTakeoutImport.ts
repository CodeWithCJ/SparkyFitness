import { useMutation, useQueryClient } from '@tanstack/react-query';
import { HttpApiError } from '@/api/api';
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
    mutationFn: ({
      files,
      ownerUserId,
    }: {
      files: GoogleTakeoutFilePayload[];
      ownerUserId?: string;
    }) => previewGoogleTakeout(files, ownerUserId),
  });

  const importMutation = useMutation({
    mutationFn: async ({
      payload,
      ownerUserId,
    }: {
      payload: GoogleTakeoutImportRequest;
      ownerUserId?: string;
    }) => {
      let attempt = 0;
      for (;;) {
        try {
          return await importGoogleTakeout(payload, ownerUserId);
        } catch (err: unknown) {
          if (
            err instanceof HttpApiError &&
            err.status === 429 &&
            attempt < 3
          ) {
            attempt += 1;
            const retryAfterMs = Math.max(1, err.retryAfter ?? 5) * 1000;
            await new Promise((resolve) => setTimeout(resolve, retryAfterMs));
            continue;
          }
          throw err;
        }
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
  });

  return {
    previewTakeout: previewMutation.mutateAsync,
    importTakeout: importMutation.mutateAsync,
  };
}
