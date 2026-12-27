import { useCallback } from 'react';
import { isShownByFeature } from '@workspace/shared';

import { useMobileFeatures } from './useMobileFeatures';
import { useActiveAiServiceSetting } from './useActiveAiServiceSetting';
import { isFoodPhotoAvailable } from '../services/api/aiSettingsApi';
import { useManualSyncProviders } from './useManualSyncProviders';
import { useSocialStatus } from './useSocial';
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
 * (`syncAll`). Describe Meal needs an AI service, as the photo estimate
 * does. Social needs it on at the server too. Every other item is always offered, and hiding one is the
 * user's call in Quick Actions. The sheet, its settings and the settings
 * preview all ask this, so they agree.
 */
export function useAddMenuItemAvailable(): (key: AddMenuItemKey) => boolean {
  const { isEnabled } = useMobileFeatures();
  const { types } = useManualSyncProviders();
  const { data: activeAiSetting } = useActiveAiServiceSetting();
  const aiAvailable = isFoodPhotoAvailable(activeAiSetting ?? null);
  // Off on the server, or a server without Social: the item is not offered.
  const { isAvailable: socialAvailable } = useSocialStatus();
  return useCallback(
    (key) => {
      if (key === 'describeMeal') return aiAvailable;
      if (key === 'social') return socialAvailable;
      if (key === 'syncAll') return types.length > 0;
      const syncType = syncTypeOfKey(key);
      if (syncType != null) return types.includes(syncType);
      return isShownByFeature(ADD_MENU_ITEM_FEATURES[key], isEnabled);
    },
    [aiAvailable, isEnabled, socialAvailable, types]
  );
}
