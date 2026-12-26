import { userKeys } from '@/api/keys/admin';
import { userManagementService } from '@/api/Admin/userManagementService';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

export const useUsers = (
  searchTerm: string,
  sortBy: string,
  sortOrder: string
) => {
  const { t } = useTranslation();

  return useQuery({
    queryKey: userKeys.list({ searchTerm, sortBy, sortOrder }),
    queryFn: () => userManagementService.getUsers(searchTerm),
    meta: {
      errorTitle: t('admin.userManagement.error', 'Error'),
      errorMessage: t(
        'admin.userManagement.errorLoadingUsers',
        'Failed to fetch user data.'
      ),
    },
  });
};

export const useUpdateUserFullName = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: ({ userId, fullName }: { userId: string; fullName: string }) =>
      userManagementService.updateUserFullName(userId, fullName),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: userKeys.all }),
    meta: {
      errorMessage: t('error', 'Error'),
      successMessage: (_data: unknown, variables: unknown) => {
        const { fullName: newFullName } = variables as { fullName: string };
        // Construct a clear message using the new name.
        // If newFullName is empty or null, provide a generic fallback.
        const descriptiveMessage = newFullName
          ? `User name updated to ${newFullName} successfully.`
          : 'User name updated successfully.';

        // The English text names {{currentFullName}}, and only the new name is
        // known here.
        return t('admin.userManagement.fullNameUpdated', {
          currentFullName: newFullName,
          defaultValue: descriptiveMessage,
        });
      },
    },
  });
};

export const useDeleteUser = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: ({
      userId,
      currentPassword,
    }: {
      userId: string;
      currentPassword: string;
    }) => userManagementService.deleteUser(userId, currentPassword),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: userKeys.all }),
    meta: {
      errorMessage: t('error', 'Error'),
      successMessage: (_data: unknown, variables: unknown) =>
        t('admin.userManagement.deleteSuccess', {
          userId: (variables as { userId: string }).userId,
          defaultValue: 'User with ID {{userId}} deleted successfully.',
        }),
    },
  });
};

export const useResetUserPassword = () => {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: ({ userId }: { userId: string; userName: string }) =>
      userManagementService.resetUserPassword(userId),
    meta: {
      errorMessage: t('error', 'Error'),
      successMessage: (_data: unknown, variables: unknown) => {
        const { userName } = variables as {
          userId: string;
          userName: string;
        };
        return t('admin.userManagement.resetPasswordInitiated', {
          userName: userName || 'User',
          defaultValue: `Password reset initiated for ${userName || 'User'}.`,
        });
      },
    },
  });
};

export const useUpdateUserStatus = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      userId,
      isActive,
    }: {
      userId: string;
      isActive: boolean;
      userName?: string;
    }) => userManagementService.updateUserStatus(userId, isActive),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: userKeys.all }),
    meta: {
      errorMessage: t('error', 'Error'),
      successMessage: (_data: unknown, variables: unknown) => {
        const { isActive, userName } = variables as {
          userId: string;
          isActive: boolean;
          userName?: string;
        };
        const actionText = isActive ? 'activate' : 'deactivate';
        const nameText = userName || 'User';
        return t('admin.userManagement.userStatusUpdated', {
          userName: nameText,
          action: actionText,
          defaultValue: `User ${nameText} ${actionText}d successfully.`,
        });
      },
    },
  });
};

export const useUpdateUserRole = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      userId,
      role,
      currentPassword,
    }: {
      userId: string;
      role: 'user' | 'admin';
      currentPassword: string;
    }) => userManagementService.updateUserRole(userId, role, currentPassword),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: userKeys.all }),
  });
};

export const useSeedSampleData = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId }: { userId: string; userName: string }) =>
      userManagementService.seedSampleData(userId),
    // The reset rewrites the account's food, water, workout, sleep, weight and
    // health records, so every cached page can be stale. The account may be the
    // admin's own, which is why this is not limited to the user list.
    onSuccess: () => queryClient.invalidateQueries(),
    meta: {
      errorMessage: t('error', 'Error'),
      successMessage: (_data: unknown, variables: unknown) => {
        const { userName } = variables as {
          userId: string;
          userName: string;
        };
        const name = userName || t('admin.userManagement.unknownUser', 'User');
        return t('admin.userManagement.seedSampleDataSuccess', {
          userName: name,
          defaultValue: `Sample data reset for ${name}.`,
        });
      },
    },
  });
};

export const useRemoveSampleData = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId }: { userId: string; userName: string }) =>
      userManagementService.removeSampleData(userId),
    onSuccess: () => queryClient.invalidateQueries(),
    meta: {
      errorMessage: t('error', 'Error'),
      successMessage: (_data: unknown, variables: unknown) => {
        const { userName } = variables as {
          userId: string;
          userName: string;
        };
        const name = userName || t('admin.userManagement.unknownUser', 'User');
        return t('admin.userManagement.removeSampleDataSuccess', {
          userName: name,
          defaultValue: `Sample data removed from ${name}'s account.`,
        });
      },
    },
  });
};

export const useResetUserMfa = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      userId,
      currentPassword,
    }: {
      userId: string;
      userName: string;
      currentPassword: string;
    }) => userManagementService.resetUserMfa(userId, currentPassword),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: userKeys.all }),
    meta: {
      errorMessage: t('error', 'Error'),
      successMessage: (_data: unknown, variables: unknown) => {
        const { userName } = variables as {
          userId: string;
          userName: string;
        };
        return t('admin.userManagement.resetMfaSuccess', {
          userName: userName || 'User',
          defaultValue: `MFA reset successfully for ${userName || 'User'}.`,
        });
      },
    },
  });
};
