import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  getAIServices,
  getPreferences,
  addAIService,
  updateAIService,
  deleteAIService,
  updateUserPreferences,
  getActiveAiServiceSetting,
} from '@/api/Settings/aiServiceSettingsService';
import { aiServiceKeys, userPreferencesKeys } from '@/api/keys/admin';
import { UserPreferencesChat } from '@/types/settings';
import {
  CreateAiServiceSettingsRequest,
  UpdateAiServiceSettingsRequest,
} from '@workspace/shared';
import { useAuth } from '@/hooks/useAuth';
import { rotateAllChatConversationIds } from '@/utils/chatConversationId';

// Query hooks for fetching data
export const useAIServices = (options?: { enabled?: boolean }) => {
  const { t } = useTranslation();
  const { user } = useAuth();

  return useQuery({
    queryKey: aiServiceKeys.user(),
    queryFn: () => getAIServices(),
    // Wait until the identity lookup has actually told us which account this
    // is. Firing on "not yet known" means every page load spends one doomed
    // 403 against an endpoint the demo sandbox can never use.
    enabled: (options?.enabled ?? true) && user?.isDemo === false,
    staleTime: 0,
    meta: {
      errorMessage: t(
        'settings.aiService.userSettings.errorLoading',
        'Failed to load AI services.'
      ),
    },
  });
};

export const useActiveAIService = (enabled: boolean) => {
  const { t } = useTranslation();
  const { user } = useAuth();

  return useQuery({
    queryKey: aiServiceKeys.active(),
    queryFn: () => getActiveAiServiceSetting(),
    // The demo sandbox is barred from /api/chat server-side, so asking can only
    // ever return 403. Skip it rather than firing a request whose answer is
    // already known.
    enabled: enabled && user?.isDemo === false,
    meta: {
      errorMessage: t(
        'settings.aiService.userSettings.errorLoading',
        'Failed to load active AI service.'
      ),
    },
  });
};

export const useUserAIPreferences = () => {
  const { t } = useTranslation();

  return useQuery({
    queryKey: userPreferencesKeys.ai(),
    queryFn: () => getPreferences(),
    staleTime: 0,
    meta: {
      errorMessage: t(
        'settings.aiService.userSettings.errorLoadingPreferences',
        'Failed to load preferences.'
      ),
    },
  });
};

// Mutation hooks for modifying data
export const useAddAIService = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (serviceData: CreateAiServiceSettingsRequest) =>
      addAIService(serviceData),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: aiServiceKeys.user() });
      queryClient.invalidateQueries({ queryKey: aiServiceKeys.active() });
      // Saving an active service syncs active_ai_service_id in preferences.
      queryClient.invalidateQueries({ queryKey: userPreferencesKeys.ai() });
    },
    meta: {
      successMessage: t(
        'settings.aiService.userSettings.successAdding',
        'AI service added successfully.'
      ),
      errorMessage: t(
        'settings.aiService.userSettings.errorAdding',
        'Failed to add AI service.'
      ),
    },
  });
};

export const useUpdateAIService = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: ({
      serviceId,
      serviceData,
    }: {
      serviceId: string;
      serviceData: UpdateAiServiceSettingsRequest;
    }) => updateAIService(serviceId, serviceData),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: aiServiceKeys.user() });
      queryClient.invalidateQueries({ queryKey: aiServiceKeys.active() });
      // Toggling is_active syncs active_ai_service_id in preferences, which
      // drives the rendered switch state; refetch so the toggle reflects it.
      queryClient.invalidateQueries({ queryKey: userPreferencesKeys.ai() });
    },
    meta: {
      successMessage: t(
        'settings.aiService.userSettings.successUpdating',
        'AI service updated successfully.'
      ),
      errorMessage: t(
        'settings.aiService.userSettings.errorUpdating',
        'Failed to update AI service.'
      ),
    },
  });
};

export const useDeleteAIService = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (serviceId: string) => deleteAIService(serviceId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: aiServiceKeys.user() });
      queryClient.invalidateQueries({ queryKey: aiServiceKeys.active() });
      // Deleting the active service clears active_ai_service_id (ON DELETE SET NULL).
      queryClient.invalidateQueries({ queryKey: userPreferencesKeys.ai() });
    },
    meta: {
      successMessage: t(
        'settings.aiService.userSettings.successDeleting',
        'AI service deleted successfully.'
      ),
      errorMessage: t(
        'settings.aiService.userSettings.errorDeleting',
        'Failed to delete AI service.'
      ),
    },
  });
};

export const useUpdateUserAIPreferences = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (preferences: Partial<UserPreferencesChat>) =>
      updateUserPreferences(preferences),
    onMutate: () => ({
      previousServiceId:
        queryClient.getQueryData<Partial<UserPreferencesChat>>(
          userPreferencesKeys.ai()
        )?.active_ai_service_id ?? null,
    }),
    onSuccess: (data, variables, context) => {
      if (
        variables.active_ai_service_id !== undefined &&
        variables.active_ai_service_id !== context.previousServiceId
      ) {
        rotateAllChatConversationIds();
      }
      queryClient.setQueryData(userPreferencesKeys.ai(), data);
      queryClient.invalidateQueries({ queryKey: userPreferencesKeys.ai() });
      // Changing active_ai_service_id (Settings dropdown or chat switcher) must
      // also refetch the active-service query, since the next chat stream sends
      // service_config_id from it; otherwise it keeps using the stale provider.
      queryClient.invalidateQueries({ queryKey: aiServiceKeys.active() });
    },
    meta: {
      successMessage: t(
        'settings.aiService.userSettings.successUpdatingPreferences',
        'Preferences updated successfully.'
      ),
      errorMessage: t(
        'settings.aiService.userSettings.errorUpdatingPreferences',
        'Failed to update preferences.'
      ),
    },
  });
};
