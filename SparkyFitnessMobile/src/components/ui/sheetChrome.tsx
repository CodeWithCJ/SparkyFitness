import React, { useCallback, useEffect, useMemo } from 'react';
import {
  BackHandler,
  Platform,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  BottomSheetBackdrop,
  type BottomSheetBackdropProps,
  BottomSheetScrollView,
} from '@gorhom/bottom-sheet';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { FullWindowOverlay } from 'react-native-screens';
import { useUniwind } from 'uniwind';
import { useSideInsets } from '../../hooks/useVerticalBar';

// Render the sheet inside an iOS UIWindow so it sits above any native modal
// presentation. No-op on Android.
export const sheetContainer =
  Platform.OS === 'ios'
    ? ({ children }: React.PropsWithChildren) => (
        <FullWindowOverlay>{children}</FullWindowOverlay>
      )
    : undefined;

/**
 * The app's standard bottom-sheet backdrop: dimmed, tap-to-dismiss, darker in
 * dark themes. Pass the result to BottomSheetModal's `backdropComponent`.
 */
export function useSheetBackdrop() {
  const { theme } = useUniwind();
  const isDarkMode = theme === 'dark' || theme === 'amoled';

  return useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...props}
        opacity={isDarkMode ? 0.7 : 0.5}
        disappearsOnIndex={-1}
        appearsOnIndex={0}
      />
    ),
    [isDarkMode]
  );
}

/**
 * Gives an open sheet Android's hardware Back. `BottomSheetModal` does not
 * handle it, so without this the press falls through to navigation with the
 * sheet still up: it pops the screen under the sheet, switches another tab to
 * the Dashboard, or exits the app from the Dashboard. `onBack` decides what
 * Back does inside the sheet.
 *
 * Owners set `isOpen` when the sheet opens, from both `onAnimate` and
 * `onChange` (the library drops `onAnimate` when the open finishes before it
 * reaches JS), and clear it in `onDismiss`.
 */
export function useSheetHardwareBack(isOpen: boolean, onBack: () => void) {
  useEffect(() => {
    if (!isOpen || Platform.OS !== 'android') return;
    // Registered while open (after any screen handlers), so the sheet wins
    // Back and the press can't fall through and pop the screen.
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        onBack();
        return true;
      }
    );
    return () => subscription.remove();
  }, [isOpen, onBack]);
}

/**
 * Edge insets for a bottom sheet. Beside the iPhone Duo's vertical bar the side
 * inset is the status strip: the whole sheet (background, grabber and content)
 * has to dodge it, not just its content, or the grabber stays centred on the
 * full window while the rows are not. Pass `sheetStyle` to the
 * modal as `style` (the sheet container; the backdrop stays full width). Read live, never
 * cached: the strip swaps edge between poses. Call it in the component that
 * owns the modal, not in sheet content, which renders outside the safe-area
 * provider.
 */
export function useSheetEdgeInsets() {
  const side = useSideInsets();
  return {
    sheetStyle: { marginLeft: side.left, marginRight: side.right },
  };
}

/**
 * Keeps a tap on an empty part of a sheet from closing it. Android sheets turn
 * off the content panning gesture, and without any gesture on the content the
 * backdrop's tap took a tap on a gap in the sheet (between calendar days, next
 * to a label) and dismissed it. Buttons, switches and scrolling inside are
 * unaffected. Wrap the sheet's content in it; `SheetScrollBody` already does.
 */
export function SheetTapGuard({ children }: { children: React.ReactElement }) {
  // A gesture that never activates; being there is enough for the backdrop's
  // tap to leave a tap on the sheet alone. One per sheet: a gesture object
  // cannot be shared between detectors.
  const gesture = useMemo(
    () => (Platform.OS === 'android' ? Gesture.Manual() : null),
    []
  );
  if (gesture == null) return children;
  return <GestureDetector gesture={gesture}>{children}</GestureDetector>;
}

/**
 * The body of a sheet sized to its content. It scrolls, because a phone in
 * landscape is shorter than most sheets and a plain `BottomSheetView` leaves
 * the rest out of reach (#3912). It measures again when the phone is rotated.
 */
export function SheetScrollBody({
  className,
  style,
  children,
}: {
  className?: string;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  // A sheet sized to its content measures that content once. After a rotation
  // the stale height is kept, so a sheet opened in portrait is left a short
  // strip in landscape (#4438). Keying the scroll view on the orientation
  // remounts it and makes the sheet measure its content again. The key is the
  // orientation and not the size, so a keyboard shrinking the window does not
  // remount the sheet and drop what was typed in it.
  const { width, height } = useWindowDimensions();
  return (
    <BottomSheetScrollView
      key={width > height ? 'landscape' : 'portrait'}
      keyboardShouldPersistTaps="handled"
    >
      <SheetTapGuard>
        <View className={className} style={style}>
          {children}
        </View>
      </SheetTapGuard>
    </BottomSheetScrollView>
  );
}
