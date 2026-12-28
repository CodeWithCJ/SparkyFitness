import {
  fetchBackupSettings,
  restoreBackup,
  saveBackupSettings,
  triggerManualBackup,
  listBackups,
  downloadBackupFile,
} from '@/api/Admin/backup';
import { backupKeys } from '@/api/keys/admin';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BackupSettingsMutator } from '@workspace/shared';
import { useTranslation } from 'react-i18next';

import i18n from 'i18next';
export const useBackupSettings = () => {
  const { t } = useTranslation();

  return useQuery({
    queryKey: backupKeys.all,
    queryFn: fetchBackupSettings,
    meta: {
      errorTitle: t('admin.backupSettings.error', 'Error'),
      errorMessage: t(
        'admin.backupSettings.failedToFetchSettings',
        'Failed to fetch backup settings.'
      ),
    },
  });
};

export const useUpdateBackupSettings = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (data: BackupSettingsMutator) => saveBackupSettings(data),
    onSuccess: () => {
      return queryClient.invalidateQueries({ queryKey: backupKeys.all });
    },
    meta: {
      successMessage: (data: unknown) => {
        const response = data as { schedulerFailed?: boolean };
        return response?.schedulerFailed
          ? t(
              'admin.backupSettings.saveWarningSchedulerFailed',
              'Settings saved, but the live scheduler could not be updated. Changes will take effect on next server restart.'
            )
          : t('admin.backupSettings.backupSettingsSaved', 'Saved');
      },
      errorMessage: t('error', 'Error'),
    },
  });
};

export const useTriggerManualBackup = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: triggerManualBackup,
    onSuccess: () => {
      return queryClient.invalidateQueries({ queryKey: backupKeys.all });
    },
    meta: {
      successMessage: (_data, variables) => {
        const typedVars = variables as { message: string };
        return typedVars.message ? typedVars.message : 'Backup done';
      },
    },
  });
};

export const useRestoreBackup = (onSuccess: () => Promise<void>) => {
  return useMutation({
    mutationFn: restoreBackup,
    onSuccess,
    retry: false,
    meta: {
      successMessage: i18n.t(
        'hooks.useBackups.restoredLoggingOut',
        'Restored. Logging out..'
      ),
    },
  });
};

export const useBackupList = (enabled: boolean) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: backupKeys.list(),
    queryFn: listBackups,
    enabled,
    meta: {
      errorTitle: t('admin.backupSettings.error', 'Error'),
      errorMessage: t(
        'admin.backupSettings.failedToFetchBackups',
        'Failed to fetch backup files.'
      ),
    },
  });
};

export const useDownloadBackupFile = () => {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: downloadBackupFile,
    meta: {
      successMessage: t(
        'admin.backupSettings.downloadBackupSuccess',
        'Backup downloaded successfully.'
      ),
      errorMessage: t(
        'admin.backupSettings.failedToDownloadBackup',
        'Failed to download backup.'
      ),
    },
  });
};
