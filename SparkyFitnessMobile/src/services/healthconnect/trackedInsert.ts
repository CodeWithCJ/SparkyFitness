import {
  insertRecords,
  type HealthConnectRecord,
} from 'react-native-health-connect';
import type { WritebackAccount } from '../shared/writebackAccount';
import { recordIds } from '../shared/writebackTracking';
import { saveHealthPreference } from './preferences';

// Client IDs are known before the native call. A failed or interrupted batch
// may have written some records, so keep the whole reservation for cleanup.
export async function trackedInsert(
  account: WritebackAccount,
  key: string,
  records: HealthConnectRecord[]
) {
  const ids = recordIds(
    records.map((record) => record.metadata?.clientRecordId)
  );
  account.check();
  await saveHealthPreference(account.key(key), ids);
  if (records.length) {
    account.check();
    await insertRecords(records);
  }
}
