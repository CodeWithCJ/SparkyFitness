import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { newUuid } from '../utils/ids';
import {
  DASHBOARD_BACKUP_LIMIT,
  DashboardBackupError,
  type DashboardImport,
} from '../utils/dashboardBackup';
import {
  deleteDashboardImage,
  restoreDashboardImage,
  withDashboardImageImport,
} from './dashboardImages';

const FILE_NAME = 'sparky-dashboard.json';

export async function shareDashboardLayout(json: string) {
  // The receiving Android app may read the attachment after the chooser
  // closes. Keep the shared file in cache for it to open.
  const file = new File(Paths.cache, `sparky-dashboard-${newUuid()}.json`);
  file.create();
  await file.write(json);
  if ((file.size ?? 0) > DASHBOARD_BACKUP_LIMIT) {
    if (file.exists) file.delete();
    throw new DashboardBackupError('large');
  }
  await Sharing.shareAsync(file.uri, {
    mimeType: 'application/json',
    UTI: 'public.json',
    dialogTitle: FILE_NAME,
  });
}

export async function pickDashboardLayout() {
  const result = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    multiple: false,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return undefined;
  const asset = result.assets[0];
  const file = new File(asset.uri);
  try {
    if ((file.size ?? asset.size ?? 0) > DASHBOARD_BACKUP_LIMIT)
      throw new DashboardBackupError('large');
    return await file.text();
  } finally {
    try {
      file.delete();
    } catch {
      /* Temp cache. */
    }
  }
}

export async function stageDashboardImages(
  backup: DashboardImport,
  commit: (ids: ReadonlyMap<string, string>) => void | Promise<void>,
  restore = restoreDashboardImage
) {
  await withDashboardImageImport(async () => {
    const ids = new Map<string, string>();
    try {
      for (const [key, data] of Object.entries(backup.images))
        ids.set(key, await restore(data));
      await commit(ids);
    } catch (error) {
      for (const id of ids.values()) deleteDashboardImage(id);
      throw error;
    }
  });
}
