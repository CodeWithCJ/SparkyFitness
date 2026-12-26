import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import {
  DASHBOARD_BACKUP_LIMIT,
  DashboardBackupError,
  type DashboardImport,
} from '../utils/dashboardBackup';
import { newUuid } from '../utils/ids';
import { deleteDashboardImage, restoreDashboardImage } from './dashboardImages';

const FILE_NAME = 'sparky-dashboard.json';

export async function shareDashboardLayout(json: string) {
  const directory = new Directory(Paths.cache, 'dashboard-backup-' + newUuid());
  directory.create({ idempotent: true });
  const file = new File(directory, FILE_NAME);
  try {
    await file.write(json);
    if ((file.size ?? 0) > DASHBOARD_BACKUP_LIMIT)
      throw new DashboardBackupError('large');
    await Sharing.shareAsync(file.uri, {
      mimeType: 'application/json',
      UTI: 'public.json',
      dialogTitle: FILE_NAME,
    });
  } finally {
    try {
      directory.delete();
    } catch {
      /* Temp cache. */
    }
  }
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
  const ids = new Map<string, string>();
  try {
    for (const [key, data] of Object.entries(backup.images))
      ids.set(key, await restore(data));
    await commit(ids);
  } catch (error) {
    for (const id of ids.values()) deleteDashboardImage(id);
    throw error;
  }
}
