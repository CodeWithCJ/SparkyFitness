import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';

export function fireLongPressHaptic(): void {
  if (!useAppPreferencesStore.getState().hapticsEnabled) return;
  const feedback =
    Platform.OS === 'android'
      ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Long_Press)
      : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  feedback.catch(() => {});
}

export function fireSuccessHaptic(): void {
  if (!useAppPreferencesStore.getState().hapticsEnabled) return;
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
    () => {}
  );
}

/** Light selection tick — used for drag-reorder position changes. */
export function fireSelectionHaptic(): void {
  if (!useAppPreferencesStore.getState().hapticsEnabled) return;
  Haptics.selectionAsync().catch(() => {});
}

/** Medium impact pulse — used for interval phase transitions. */
export function fireImpactHaptic(): void {
  if (!useAppPreferencesStore.getState().hapticsEnabled) return;
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
}
