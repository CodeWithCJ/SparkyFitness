import { AppState } from 'react-native';
import { getGrantedPermissions } from 'react-native-health-connect';

export class DuplicateCheckUnavailable extends Error {
  constructor(
    message: string,
    readonly reason:
      | 'history access unavailable'
      | 'background access unavailable'
      | 'read permission unavailable'
      | 'read or permission lookup failed' = 'read or permission lookup failed'
  ) {
    super(message);
  }
}

// Health Connect can return only our own records without throwing. Filtering
// those out would turn a restricted read into a false "no other app" result.
// Guard the entire paginated read, including a trip to the background and back.
export async function readForDuplicateCheck<T>(
  recordType: string,
  read: () => Promise<T>,
  requiresHistory = false
): Promise<T> {
  let stayedActive = AppState.currentState === 'active';
  const subscription = AppState.addEventListener('change', (state) => {
    if (state !== 'active') stayedActive = false;
  });
  try {
    const checkAccess = async () => {
      const grants = await getGrantedPermissions();
      const canRead = (type: string) =>
        grants.some((p) => p.accessType === 'read' && p.recordType === type);
      const hasReadAccess = canRead(recordType);
      if (requiresHistory && !canRead('ReadHealthDataHistory')) {
        throw new DuplicateCheckUnavailable(
          'Cannot check older records without Health Connect history access',
          'history access unavailable'
        );
      }
      if (
        !hasReadAccess ||
        ((!stayedActive || AppState.currentState !== 'active') &&
          !canRead('BackgroundAccessPermission'))
      ) {
        throw new DuplicateCheckUnavailable(
          `Cannot check other apps' ${recordType} records right now`,
          hasReadAccess
            ? 'background access unavailable'
            : 'read permission unavailable'
        );
      }
    };
    if (!stayedActive || requiresHistory) await checkAccess();
    const records = await read();
    await checkAccess();
    return records;
  } catch (error) {
    // A failed page or permission lookup is also inconclusive. Retain the
    // native message so the sync engine still recognizes quota errors.
    if (error instanceof DuplicateCheckUnavailable) throw error;
    throw new DuplicateCheckUnavailable(
      error instanceof Error ? error.message : String(error)
    );
  } finally {
    subscription.remove();
  }
}
