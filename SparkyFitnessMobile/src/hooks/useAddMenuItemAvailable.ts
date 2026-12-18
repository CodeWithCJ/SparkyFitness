import { useCallback } from 'react';
import { isShownByFeature } from '@workspace/shared';

import { useMobileFeatures } from './useMobileFeatures';
import { useManualSyncProviders } from './useManualSyncProviders';
import {
  ADD_MENU_ITEM_FEATURES,
  syncTypeOfKey,
  type AddMenuItemKey,
} from '../constants/addMenuItems';

/**
 * Whether the + sheet can show an item right now. An item of an optional
 * feature (`ADD_MENU_ITEM_FEATURES`: the cycle, symptoms, oral care and
 * mindfulness rows) needs that feature on in Settings → Features. A sync item
 * needs its service connected (`sync:<type>`), or at least one connected
 * (`syncAll`). Every other item is always offered, and hiding one is the
 * user's call in Quick Actions. The sheet, its settings and the settings
 * preview all ask this, so they agree.
 */
export function useAddMenuItemAvailable(): (key: AddMenuItemKey) => boolean {
  const { isEnabled } = useMobileFeatures();
  const { types } = useManualSyncProviders();
  return useCallback(
    (key) => {
      if (key === 'syncAll') return types.length > 0;
      const syncType = syncTypeOfKey(key);
      if (syncType != null) return types.includes(syncType);
      return isShownByFeature(ADD_MENU_ITEM_FEATURES[key], isEnabled);
    },
    [isEnabled, types]
  );
}
