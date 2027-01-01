import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  View,
  Text,
  Pressable,
  LayoutAnimation,
  ActivityIndicator,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import {
  BottomSheetModal,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import { useTranslation } from 'react-i18next';

import AddMenuIconTile, {
  AddMenuStatusBadge,
  useAddMenuTintColors,
  type AddMenuTileStatus,
} from './AddMenuIconTile';
import Icon, { type IconName } from './Icon';
import {
  useSheetBackdrop,
  useSheetHardwareBack,
  SheetScrollBody,
} from './ui/sheetChrome';
import {
  ADD_MENU_CARD_LABELS,
  ADD_MENU_ITEM_ICONS,
  ADD_MENU_ITEM_KEYS,
  ADD_MENU_ITEM_LABELS,
  ADD_MENU_ITEM_TINTS,
  isAddMenuSyncKey,
  type AddMenuItemKey,
  type AddMenuRowStyle,
} from '../constants/addMenuItems';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useAddMenuItemAvailable } from '../hooks/useAddMenuItemAvailable';
import { useManualSyncItems } from '../hooks/useManualSyncItems';
import { formatCompactRelativeTime } from '../utils/dateUtils';
import { useAppLocale } from '../localization';
import {
  chunkIntoLines,
  groupRowsByStyle,
  isAddMenuItemShown,
  resolveAddMenuCards,
  rowKeys,
} from '../utils/addMenu';
import { useSideInsets } from '../hooks/useVerticalBar';
import { useActiveAiServiceSetting } from '../hooks/useActiveAiServiceSetting';
import { isFoodPhotoAvailable } from '../services/api/aiSettingsApi';

/** A chooser shown in place of the main menu. */
type AddSheetSubMenu = 'exercise' | 'labResults';

export interface AddSheetRef {
  present: (options?: { initialMenu?: 'exercise' }) => void;
  dismiss: () => void;
}

export const addSheetRef = React.createRef<AddSheetRef>();

interface AddSheetProps {
  onAddFood: () => void;
  onStartWorkout: () => void;
  onAddActivity: () => void;
  onLogWorkout: () => void;
  onSyncHealthData: () => void;
  onBarcodeScan: () => void;
  onAddMeasurements: () => void;
  onAddProgressPhotos: () => void;
  onAskSparky: () => void;
  onAddJournal?: () => void;
  onOpenSocial?: () => void;
  /** Starts the guided check-in. */
  onStartCheckIn?: () => void;
  onAddSymptoms?: () => void;
  onAddMood?: () => void;
  onAddMindfulness?: () => void;
  onAddOralCare?: () => void;
  onAddBowel?: () => void;
  onAddBloodPressure?: () => void;
  onAddLabResult?: () => void;
  onImportLabResult?: () => void;
  onCopyFromYesterday?: () => void;
  onDescribeMeal?: () => void;
  onRecordActivity?: () => void;
  onOpenCycle?: () => void;
  cycleLabel?: string;
  cycleIcon?: IconName;
  onDismissWithoutAction?: () => void;
}

/** What one item in the sheet looks like and does, as a card or a row. */
interface MenuItemDef {
  label: string;
  /** A word at the right of a list row, or under the label of a compact one. */
  hint?: string;
  icon: IconName;
  /** Missing when `subMenu` opens a chooser instead. */
  onPress?: () => void;
  /** Opens that chooser in place of the main menu instead of navigating. */
  subMenu?: AddSheetSubMenu;
  /** A sync item: its spinner or badge, and it leaves the sheet open. */
  status?: AddMenuTileStatus;
  keepOpen?: boolean;
}

const AddSheet = React.forwardRef<AddSheetRef, AddSheetProps>(
  (
    {
      onAddFood,
      onStartWorkout,
      onAddActivity,
      onLogWorkout,
      onSyncHealthData,
      onBarcodeScan,
      onAddMeasurements,
      onAddProgressPhotos,
      onAskSparky,
      onAddJournal,
      onOpenSocial,
      onStartCheckIn,
      onAddSymptoms,
      onAddMood,
      onAddMindfulness,
      onAddOralCare,
      onAddBowel,
      onAddBloodPressure,
      onAddLabResult,
      onImportLabResult,
      onCopyFromYesterday,
      onDescribeMeal,
      onRecordActivity,
      onOpenCycle,
      cycleLabel,
      cycleIcon,
      onDismissWithoutAction,
    },
    ref
  ) => {
    const { t } = useTranslation();
    const isItemAvailable = useAddMenuItemAvailable();
    const bottomSheetRef = useRef<BottomSheetModal>(null);
    // The camera cutout and status icons sit in the safe area on the Duo's
    // folded and unfolded-portrait poses; keep the sheet clear of them.
    const sheetInsets = useSafeAreaInsets();
    // Follows the window, so a rotation with the sheet open gives it the new
    // height instead of the one it was measured at (#4438).
    const { width: windowWidth, height: windowHeight } = useWindowDimensions();
    const maxSheetHeight = Math.max(
      windowHeight - sheetInsets.top - sheetInsets.bottom - 24,
      0
    );
    const isLandscape = windowWidth > windowHeight;
    const side = useSideInsets();
    // Without a vertical bar the side insets are a notch: keep the content
    // clear of it as before. Beside a bar the sheet itself moves instead.
    const notchPadding =
      side.left + side.right === 0
        ? { paddingLeft: sheetInsets.left, paddingRight: sheetInsets.right }
        : undefined;
    const isDismissingRef = useRef(false);
    const isOpenRef = useRef(false);
    const isPresentingRef = useRef(false);
    const selectedActionRef = useRef(false);
    const pendingPresentRef = useRef(false);
    const pendingInitialMenuRef = useRef<AddSheetSubMenu | null>(null);
    const presentFrameRef = useRef<number | null>(null);
    const [activeSubMenu, setActiveSubMenu] = useState<AddSheetSubMenu | null>(
      null
    );
    // The close that a rotation starts is not the person's: while it runs, a
    // tap on the backdrop is theirs and must cancel the reopen.
    const [isRotationReopening, setIsRotationReopening] = useState(false);
    // A rotation with the sheet open can leave it at the height and position
    // it had in the other orientation (cut off below the screen after going
    // back to portrait). Opening the sheet measures it from scratch in either
    // orientation, so close it and open it again, on the same menu. The close
    // is a present that waits for the dismiss, as when a caller presents it
    // while it is closing.
    const wasLandscapeRef = useRef(isLandscape);
    useEffect(() => {
      if (wasLandscapeRef.current === isLandscape) return;
      wasLandscapeRef.current = isLandscape;
      if (!isOpenRef.current || isDismissingRef.current) return;
      pendingPresentRef.current = true;
      pendingInitialMenuRef.current = activeSubMenu;
      isDismissingRef.current = true;
      setIsRotationReopening(true);
      bottomSheetRef.current?.dismiss();
    }, [isLandscape, activeSubMenu]);
    const addMenuCards = useAppPreferencesStore((st) => st.addMenuCards);
    const addMenuOrder = useAppPreferencesStore((st) => st.addMenuOrder);
    const addMenuRowStyles = useAppPreferencesStore(
      (st) => st.addMenuRowStyles
    );
    const hiddenAddMenuItems = useAppPreferencesStore(
      (st) => st.hiddenAddMenuItems
    );
    const shownOptInAddMenuItems = useAppPreferencesStore(
      (st) => st.shownOptInAddMenuItems
    );
    const { stateOf, syncItem, refreshProviders } = useManualSyncItems();
    const dateLocale = useAppLocale();
    // "Synced 2m ago" ages while the sheet is open, so it re-reads every 30 s.
    const [nowMs, setNowMs] = useState(() => Date.now());
    // Mirrors the modal's open state for the Android hardware-back listener.
    // Cleared in onDismiss (the terminal signal), not at dismissal start, so a
    // Back press during the close animation is still swallowed by the sheet.
    const [isOpen, setIsOpen] = useState(false);
    const { data: activeAiSetting } = useActiveAiServiceSetting({
      enabled: isOpen,
      staleTime: 0,
    });
    const describeMealAvailable =
      !!onDescribeMeal && isFoodPhotoAvailable(activeAiSetting ?? null);
    useEffect(() => {
      if (!isOpen) return;
      setNowMs(Date.now());
      refreshProviders?.();
      const timer = setInterval(() => setNowMs(Date.now()), 30000);
      return () => clearInterval(timer);
    }, [isOpen, refreshProviders]);

    const [
      surfaceBg,
      textMuted,
      accentPrimary,
      raisedBg,
      textSecondary,
      borderSubtle,
    ] = useCSSVariable([
      '--color-surface',
      '--color-text-muted',
      '--color-accent-primary',
      '--color-raised',
      '--color-text-secondary',
      '--color-border-subtle',
    ]) as string[];
    const tintColors = useAddMenuTintColors();

    const clearScheduledPresent = useCallback(() => {
      if (presentFrameRef.current != null) {
        cancelAnimationFrame(presentFrameRef.current);
        presentFrameRef.current = null;
      }
    }, []);

    const schedulePresent = useCallback(() => {
      clearScheduledPresent();
      isPresentingRef.current = true;
      presentFrameRef.current = requestAnimationFrame(() => {
        presentFrameRef.current = null;
        bottomSheetRef.current?.present();
      });
    }, [clearScheduledPresent]);

    const dismissSheet = useCallback(() => {
      setIsRotationReopening(false);
      pendingPresentRef.current = false;
      pendingInitialMenuRef.current = null;
      isPresentingRef.current = false;
      isDismissingRef.current = true;
      clearScheduledPresent();
      bottomSheetRef.current?.dismiss();
    }, [clearScheduledPresent]);

    useImperativeHandle(
      ref,
      () => ({
        present: (options) => {
          const initialMenu = options?.initialMenu ?? null;
          if (isDismissingRef.current) {
            pendingPresentRef.current = true;
            pendingInitialMenuRef.current = initialMenu;
            setActiveSubMenu(initialMenu);
            return;
          }

          if (isOpenRef.current || isPresentingRef.current) {
            return;
          }

          pendingPresentRef.current = false;
          pendingInitialMenuRef.current = null;
          selectedActionRef.current = false;
          setActiveSubMenu(initialMenu);
          schedulePresent();
        },
        dismiss: dismissSheet,
      }),
      [dismissSheet, schedulePresent]
    );

    useEffect(() => {
      const sheetRef = bottomSheetRef.current;
      return () => {
        clearScheduledPresent();
        sheetRef?.dismiss();
      };
    }, [clearScheduledPresent]);

    const renderSheetBackdrop = useSheetBackdrop();
    const renderBackdrop = useCallback(
      (props: BottomSheetBackdropProps) => (
        <>
          {renderSheetBackdrop(props)}
          {isRotationReopening ? (
            <Pressable
              testID="add-sheet-rotation-backdrop"
              accessible={false}
              style={StyleSheet.absoluteFill}
              onPress={dismissSheet}
            />
          ) : null}
        </>
      ),
      [renderSheetBackdrop, isRotationReopening, dismissSheet]
    );

    const handleAction = useCallback(
      (action?: () => void) => {
        pendingPresentRef.current = false;
        pendingInitialMenuRef.current = null;
        selectedActionRef.current = true;
        isPresentingRef.current = false;
        isDismissingRef.current = true;
        clearScheduledPresent();
        bottomSheetRef.current?.dismiss();
        action?.();
      },
      [clearScheduledPresent]
    );

    const handleDismiss = useCallback(() => {
      setIsRotationReopening(false);
      isDismissingRef.current = false;
      isOpenRef.current = false;
      setIsOpen(false);
      if (pendingPresentRef.current) {
        const initialMenu = pendingInitialMenuRef.current;
        pendingPresentRef.current = false;
        pendingInitialMenuRef.current = null;
        selectedActionRef.current = false;
        setActiveSubMenu(initialMenu);
        schedulePresent();
      } else {
        if (!selectedActionRef.current) {
          onDismissWithoutAction?.();
        }
        selectedActionRef.current = false;
        isPresentingRef.current = false;
        pendingInitialMenuRef.current = null;
      }
    }, [onDismissWithoutAction, schedulePresent]);

    // The sheet is opening or open. Called from onAnimate and from onChange:
    // when the open finishes before onAnimate reaches JS (Android's "Remove
    // animations", or a busy JS thread), the library drops onAnimate, and
    // onChange is the only signal that arrives.
    const markOpen = useCallback(() => {
      isDismissingRef.current = false;
      isOpenRef.current = true;
      isPresentingRef.current = false;
      pendingPresentRef.current = false;
      pendingInitialMenuRef.current = null;
      clearScheduledPresent();
      setIsOpen(true);
    }, [clearScheduledPresent]);

    const handleAnimate = useCallback(
      (fromIndex: number, toIndex: number) => {
        if (fromIndex >= 0 && toIndex === -1) {
          isDismissingRef.current = true;
          isOpenRef.current = false;
          isPresentingRef.current = false;
          return;
        }

        if (toIndex >= 0 && !pendingPresentRef.current) {
          markOpen();
        }
      },
      [markOpen]
    );

    // Exercise and Lab Results have no action of their own: they open their
    // chooser, wherever they sit.
    const press = (def: MenuItemDef) => {
      // A sync item stays in the sheet, so its spinner and result are seen.
      if (def.keepOpen) {
        if (def.status !== 'running') def.onPress?.();
        return;
      }
      if (def.onPress) {
        handleAction(def.onPress);
        return;
      }
      if (!def.subMenu) return;
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setActiveSubMenu(def.subMenu);
    };

    const handleChange = useCallback(
      (index: number) => {
        if (index >= 0 && !pendingPresentRef.current) {
          markOpen();
        }
      },
      [markOpen]
    );

    const showMainMenu = useCallback(() => {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setActiveSubMenu(null);
    }, []);

    // Android's hardware Back is the only way out of a chooser without
    // closing the whole sheet (there is no on-screen Back): from a chooser it
    // returns to the main menu, and from the main menu it closes the sheet.
    const handleHardwareBack = useCallback(() => {
      // Already closing (an option was picked, or Back was pressed twice):
      // only swallow the press, so the menu does not change as the sheet goes.
      if (isDismissingRef.current) return;
      if (activeSubMenu) {
        showMainMenu();
      } else {
        dismissSheet();
      }
    }, [dismissSheet, activeSubMenu, showMainMenu]);

    useSheetHardwareBack(isOpen, handleHardwareBack);

    const renderCard = (key: AddMenuItemKey, def: MenuItemDef) => (
      <Pressable
        key={key}
        className="flex-1 items-center px-0.5"
        accessibilityRole="button"
        accessibilityLabel={itemA11yLabel(def)}
        accessibilityState={{ busy: def.status === 'running' }}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        onPress={() => press(def)}
      >
        <AddMenuIconTile
          icon={def.icon}
          color={tintColors[ADD_MENU_ITEM_TINTS[key]]}
          size="card"
          status={def.status}
          ringColor={raisedBg}
        />
        <Text
          className="text-text-primary text-sm font-medium mt-2 text-center"
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
        >
          {ADD_MENU_CARD_LABELS[key]?.(t) ?? def.label}
        </Text>
      </Pressable>
    );

    const renderListRow = (key: AddMenuItemKey, def: MenuItemDef) => (
      <Pressable
        key={key}
        className="flex-row items-center px-4 py-3"
        accessibilityRole="button"
        accessibilityLabel={itemA11yLabel(def)}
        accessibilityState={{ busy: def.status === 'running' }}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        onPress={() => press(def)}
      >
        <AddMenuIconTile
          icon={def.icon}
          color={tintColors[ADD_MENU_ITEM_TINTS[key]]}
          size="row"
          status={def.status}
          ringColor={raisedBg}
        />
        <Text
          className="flex-1 text-text-primary text-base font-medium ml-3"
          numberOfLines={1}
        >
          {def.label}
        </Text>
        {def.hint ? (
          <Text className="text-sm mr-2" style={{ color: textMuted }}>
            {def.hint}
          </Text>
        ) : null}
        <Icon name="chevron-forward" size={14} color={textMuted} />
      </Pressable>
    );

    const renderCompactRow = (key: AddMenuItemKey, def: MenuItemDef) => (
      <Pressable
        key={key}
        className="flex-1 flex-row items-center px-4 py-3"
        accessibilityRole="button"
        accessibilityLabel={itemA11yLabel(def)}
        accessibilityState={{ busy: def.status === 'running' }}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        onPress={() => press(def)}
      >
        <AddMenuIconTile
          icon={def.icon}
          color={tintColors[ADD_MENU_ITEM_TINTS[key]]}
          size="row"
          status={def.status}
          ringColor={raisedBg}
        />
        <View className="flex-1 ml-3">
          <Text
            className="text-text-primary text-base font-medium"
            numberOfLines={1}
          >
            {def.label}
          </Text>
          {def.hint ? (
            <Text
              className="text-xs mt-0.5"
              numberOfLines={1}
              style={{ color: textSecondary }}
            >
              {def.hint}
            </Text>
          ) : null}
        </View>
      </Pressable>
    );

    const renderActionButton = (key: AddMenuItemKey, def: MenuItemDef) => {
      const isAccent = key === 'askSparky';
      return (
        <Pressable
          key={key}
          className="flex-1 flex-row items-center justify-center px-3 py-3.5 rounded-2xl mx-1.5"
          accessibilityRole="button"
          accessibilityLabel={itemA11yLabel(def)}
          accessibilityState={{ busy: def.status === 'running' }}
          style={({ pressed }) => ({
            backgroundColor: isAccent ? 'transparent' : raisedBg,
            borderWidth: 1,
            borderColor: isAccent ? accentPrimary : borderSubtle,
            opacity: pressed ? 0.7 : 1,
          })}
          onPress={() => press(def)}
        >
          {isAccent ? (
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                {
                  borderRadius: 16,
                  backgroundColor: accentPrimary,
                  opacity: 0.1,
                },
              ]}
            />
          ) : null}
          {def.status === 'running' ? (
            // The spinner takes the icon's footprint (20 pt) and never
            // shrinks, so a long label cannot push it out of the button.
            <View
              style={{ width: 20, height: 20 }}
              className="shrink-0 items-center justify-center"
            >
              <ActivityIndicator
                testID="add-menu-status-running"
                size="small"
                color={textSecondary}
              />
            </View>
          ) : (
            <View>
              <Icon
                name={def.icon}
                size={20}
                color={isAccent ? accentPrimary : textSecondary}
              />
              {def.status ? (
                <View style={{ position: 'absolute', right: -7, bottom: -7 }}>
                  <AddMenuStatusBadge
                    status={def.status}
                    ringColor={raisedBg}
                    size={16}
                  />
                </View>
              ) : null}
            </View>
          )}
          <View className="ml-2 shrink items-center">
            <Text
              className="text-text-primary text-base font-medium"
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={isAccent ? { color: accentPrimary } : undefined}
            >
              {def.label}
            </Text>
            {def.hint ? (
              <Text
                className="text-xs mt-0.5"
                numberOfLines={1}
                style={{ color: textSecondary }}
              >
                {def.hint}
              </Text>
            ) : null}
          </View>
        </Pressable>
      );
    };

    // A screen reader hears a sync item's state with its name.
    const itemA11yLabel = (def: MenuItemDef) =>
      def.hint && def.keepOpen ? `${def.label}, ${def.hint}` : def.label;

    // A row of a chooser (Exercise, Lab Results): a tinted tile, the name,
    // what it does underneath, and a chevron, like the rows of the main menu.
    const renderSubMenuOption = (
      label: string,
      subtitle: string | undefined,
      icon: IconName,
      tint: keyof typeof tintColors,
      onPress: () => void
    ) => (
      <Pressable
        key={label}
        className="flex-row items-center px-4 py-3"
        accessibilityRole="button"
        accessibilityLabel={label}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        onPress={() => handleAction(onPress)}
      >
        <AddMenuIconTile icon={icon} color={tintColors[tint]} size="row" />
        <View className="flex-1 ml-3">
          <Text
            className="text-text-primary text-base font-medium"
            numberOfLines={1}
          >
            {label}
          </Text>
          {subtitle ? (
            <Text
              className="text-xs mt-0.5"
              numberOfLines={1}
              style={{ color: textSecondary }}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
        <Icon name="chevron-forward" size={14} color={textMuted} />
      </Pressable>
    );

    // The sheet's title on the left and Done on the right, the same on the
    // main menu and every chooser, so Done always closes the whole sheet and
    // the title never shifts side depending on what is showing.
    const renderSheetHeader = (title: string) => (
      <View className="flex-row items-center justify-between px-3 pt-1 pb-3">
        <Text className="text-text-primary text-2xl font-bold">{title}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.done', { defaultValue: 'Done' })}
          hitSlop={10}
          onPress={dismissSheet}
        >
          <Text
            className="text-base font-semibold"
            style={{ color: accentPrimary }}
          >
            {t('common.done', { defaultValue: 'Done' })}
          </Text>
        </Pressable>
      </View>
    );

    // A chooser's own panel: the same header as the main menu naming it
    // instead, then its rows in a rounded, hairline-divided panel.
    const renderSubMenuPanel = (title: string, rows: React.ReactNode[]) => (
      <>
        {renderSheetHeader(title)}
        <View
          className="rounded-2xl mx-1.5 overflow-hidden"
          style={{ backgroundColor: raisedBg }}
        >
          {rows.map((row, index) => (
            <View key={index}>
              {index > 0 ? (
                <View
                  style={{
                    height: StyleSheet.hairlineWidth,
                    backgroundColor: borderSubtle,
                  }}
                />
              ) : null}
              {row}
            </View>
          ))}
        </View>
      </>
    );

    // Everything the app can offer right now, keyed so the saved arrangement
    // from Settings → Quick Actions can place it. An item whose handler or
    // feature is off is simply absent, whatever the arrangement says
    // (`itemDefs` drops the items of features turned off in Settings →
    // Features, as Quick Actions settings and its preview do). Names come from
    // the shared labels so the sheet and its settings cannot drift; only the
    // hints are the sheet's own, and the cycle row is named by the cycle mode.
    const labelOf = (key: AddMenuItemKey) => ADD_MENU_ITEM_LABELS[key](t);
    const allItemDefs: Partial<Record<AddMenuItemKey, MenuItemDef>> = {
      food: {
        label: labelOf('food'),
        icon: ADD_MENU_ITEM_ICONS.food,
        onPress: onAddFood,
      },
      exercise: {
        label: labelOf('exercise'),
        icon: ADD_MENU_ITEM_ICONS.exercise,
        subMenu: 'exercise',
      },
      measurements: {
        label: labelOf('measurements'),
        icon: ADD_MENU_ITEM_ICONS.measurements,
        onPress: onAddMeasurements,
      },
      scanFood: {
        label: labelOf('scanFood'),
        icon: ADD_MENU_ITEM_ICONS.scanFood,
        onPress: onBarcodeScan,
      },
      describeMeal: describeMealAvailable
        ? {
            label: labelOf('describeMeal'),
            hint: t('addSheet.describeMealHint', {
              defaultValue: 'Type or speak',
            }),
            icon: ADD_MENU_ITEM_ICONS.describeMeal,
            onPress: onDescribeMeal,
          }
        : undefined,
      checkIn: onStartCheckIn
        ? {
            label: labelOf('checkIn'),
            hint: t('addSheet.checkInHint', { defaultValue: 'Habits' }),
            icon: ADD_MENU_ITEM_ICONS.checkIn,
            onPress: onStartCheckIn,
          }
        : undefined,
      progressPhotos: {
        label: labelOf('progressPhotos'),
        hint: t('addSheet.photosHint', { defaultValue: 'Visual' }),
        icon: ADD_MENU_ITEM_ICONS.progressPhotos,
        onPress: onAddProgressPhotos,
      },
      journal: onAddJournal && {
        label: labelOf('journal'),
        hint: t('addSheet.journalHint', { defaultValue: 'Reflect' }),
        icon: ADD_MENU_ITEM_ICONS.journal,
        onPress: onAddJournal,
      },
      social: onOpenSocial && {
        label: labelOf('social'),
        hint: t('addSheet.socialHint', { defaultValue: 'Share' }),
        icon: ADD_MENU_ITEM_ICONS.social,
        onPress: onOpenSocial,
      },
      wellness: onOpenCycle && {
        label: cycleLabel ?? labelOf('wellness'),
        icon: cycleIcon ?? ADD_MENU_ITEM_ICONS.wellness,
        onPress: onOpenCycle,
      },
      symptoms: onAddSymptoms && {
        label: labelOf('symptoms'),
        hint: t('addSheet.symptomsHint', { defaultValue: 'Log' }),
        icon: ADD_MENU_ITEM_ICONS.symptoms,
        onPress: onAddSymptoms,
      },
      mood: onAddMood && {
        label: labelOf('mood'),
        hint: t('addSheet.moodHint', { defaultValue: 'Track state' }),
        icon: ADD_MENU_ITEM_ICONS.mood,
        onPress: onAddMood,
      },
      mindfulness: onAddMindfulness && {
        label: labelOf('mindfulness'),
        hint: t('addSheet.mindfulnessHint', {
          defaultValue: 'Breathing, zen',
        }),
        icon: ADD_MENU_ITEM_ICONS.mindfulness,
        onPress: onAddMindfulness,
      },
      oralCare: onAddOralCare && {
        label: labelOf('oralCare'),
        hint: t('addSheet.oralCareHint', {
          defaultValue: 'Brush, floss',
        }),
        icon: ADD_MENU_ITEM_ICONS.oralCare,
        onPress: onAddOralCare,
      },
      bowel: onAddBowel && {
        label: labelOf('bowel'),
        hint: t('addSheet.bowelHint', {
          defaultValue: 'Type and details',
        }),
        icon: ADD_MENU_ITEM_ICONS.bowel,
        onPress: onAddBowel,
      },
      bloodPressure: onAddBloodPressure && {
        label: labelOf('bloodPressure'),
        hint: t('addSheet.bloodPressureHint', { defaultValue: 'Reading' }),
        icon: ADD_MENU_ITEM_ICONS.bloodPressure,
        onPress: onAddBloodPressure,
      },
      labResults: (onAddLabResult || onImportLabResult) && {
        label: labelOf('labResults'),
        icon: ADD_MENU_ITEM_ICONS.labResults,
        subMenu: 'labResults',
      },
      copyFromYesterday: onCopyFromYesterday && {
        label: labelOf('copyFromYesterday'),
        hint: t('addSheet.copyFromYesterdayHint', {
          defaultValue: 'Repeat meals',
        }),
        icon: ADD_MENU_ITEM_ICONS.copyFromYesterday,
        onPress: onCopyFromYesterday,
      },
      askSparky: {
        label: labelOf('askSparky'),
        icon: ADD_MENU_ITEM_ICONS.askSparky,
        onPress: onAskSparky,
      },
      syncHealth: {
        label: labelOf('syncHealth'),
        icon: ADD_MENU_ITEM_ICONS.syncHealth,
        onPress: onSyncHealthData,
      },
    };
    // The sync items: one per connected service and Sync all. Their hint is
    // when they last synced (the phone's own syncs and the server's, so the
    // web and background ones show too); a tap syncs and keeps the sheet open.
    const syncedAgo = (at: number, now: number) =>
      formatCompactRelativeTime(
        new Date(at),
        t,
        dateLocale,
        now
      ).toLocaleLowerCase(dateLocale);
    for (const key of ADD_MENU_ITEM_KEYS) {
      if (!isAddMenuSyncKey(key)) continue;
      const { status, syncedAt } = stateOf(key);
      allItemDefs[key] = {
        label: labelOf(key),
        hint:
          status === 'running'
            ? t('addSheet.syncing', { defaultValue: 'Syncing…' })
            : status === 'failed'
              ? // The warning badge says the last try did not work, so the
                // line says so too rather than "Synced" or "Not synced yet".
                t('addSheet.syncLastFailed', {
                  defaultValue: 'Last attempt failed',
                })
              : syncedAt != null
                ? status === 'partial'
                  ? t('addSheet.syncedPartlyAgo', {
                      defaultValue: 'Partly synced {{time}}',
                      time: syncedAgo(syncedAt, nowMs),
                    })
                  : t('addSheet.syncedAgo', {
                      defaultValue: 'Synced {{time}}',
                      time: syncedAgo(syncedAt, nowMs),
                    })
                : t('addSheet.syncNever', { defaultValue: 'Not synced yet' }),
        icon: ADD_MENU_ITEM_ICONS[key],
        status: status === 'idle' ? undefined : status,
        keepOpen: true,
        onPress: () => syncItem(key),
      };
    }
    const itemDefs: Partial<Record<AddMenuItemKey, MenuItemDef>> = {};
    for (const key of ADD_MENU_ITEM_KEYS) {
      const def = allItemDefs[key];
      if (def && isItemAvailable(key)) itemDefs[key] = def;
    }
    const cardKeys = resolveAddMenuCards(addMenuCards);
    // The four cards share one panel. An unavailable one leaves its slot
    // empty so the others keep their width.
    const cards = cardKeys.map((key) => {
      const def = itemDefs[key];
      return def ? (
        renderCard(key, def)
      ) : (
        <View
          key={key}
          testID={`add-sheet-empty-card-${key}`}
          className="flex-1"
        />
      );
    });
    // Below the cards, each style gathers in its own place, keeping the
    // arranged order within it: list rows and compact pairs in one panel,
    // actions side by side at the foot.
    const shown = groupRowsByStyle(
      rowKeys(addMenuOrder, cardKeys).filter(
        (key) =>
          itemDefs[key] &&
          isAddMenuItemShown(key, hiddenAddMenuItems, shownOptInAddMenuItems)
      ),
      addMenuRowStyles
    );
    const withStyle = (style: AddMenuRowStyle) =>
      shown[style].flatMap((key) => {
        const def = itemDefs[key];
        return def ? [{ key, def }] : [];
      });
    const listRows = withStyle('list').map(({ key, def }) =>
      renderListRow(key, def)
    );
    const compactLines = chunkIntoLines(withStyle('compact')).map(
      (items, lineIndex) => {
        const line = items.map(({ key, def }) => renderCompactRow(key, def));
        // A pair puts a hairline between its two; one on its own takes the
        // whole line.
        if (line.length === 2) {
          line.splice(
            1,
            0,
            <View
              key={`divider-${lineIndex}`}
              style={{
                width: StyleSheet.hairlineWidth,
                backgroundColor: borderSubtle,
              }}
            />
          );
        }
        return (
          <View key={`compact-${lineIndex}`} className="flex-row">
            {line}
          </View>
        );
      }
    );
    // Buttons go two to a line too, so three do not squeeze into one.
    const actionLines = chunkIntoLines(withStyle('action')).map(
      (items, lineIndex) => (
        <View key={`action-${lineIndex}`} className="flex-row mt-3">
          {items.map(({ key, def }) => renderActionButton(key, def))}
        </View>
      )
    );
    // Hairlines between the panel's lines, in place of a border on each row.
    const panelLines = [...listRows, ...compactLines];

    const exerciseRows = [
      renderSubMenuOption(
        t('addSheet.workout', { defaultValue: 'Workout' }),
        t('addSheet.liveSets', { defaultValue: 'Live sets & reps' }),
        'exercise-weights',
        'accent',
        onStartWorkout
      ),
      renderSubMenuOption(
        t('addSheet.activity', { defaultValue: 'Activity' }),
        t('addSheet.durationDistance', { defaultValue: 'Duration & distance' }),
        'exercise-running-filled',
        'green',
        onAddActivity
      ),
      renderSubMenuOption(
        t('addSheet.logWorkout', { defaultValue: 'Log Workout' }),
        t('addSheet.pastSets', { defaultValue: 'Past sets & reps' }),
        'pencil',
        'violet',
        onLogWorkout
      ),
      ...(onRecordActivity
        ? [
            renderSubMenuOption(
              t('addSheet.recordActivity', { defaultValue: 'Record Activity' }),
              t('addSheet.recordActivityHint', {
                defaultValue: 'Track a walk, run or ride with GPS',
              }),
              'location',
              'amber',
              onRecordActivity
            ),
          ]
        : []),
    ];

    const labResultsRows = [
      ...(onAddLabResult
        ? [
            renderSubMenuOption(
              t('addSheet.addManually', { defaultValue: 'Add manually' }),
              undefined,
              'pencil',
              'violet',
              onAddLabResult
            ),
          ]
        : []),
      ...(onImportLabResult
        ? [
            renderSubMenuOption(
              t('labs.import.cta', { defaultValue: 'Import from a report' }),
              undefined,
              'scan',
              'sky',
              onImportLabResult
            ),
          ]
        : []),
    ];

    return (
      <BottomSheetModal
        ref={bottomSheetRef}
        enableDynamicSizing
        maxDynamicContentSize={maxSheetHeight}
        topInset={sheetInsets.top}
        style={{
          marginLeft: side.left,
          marginRight: side.right,
        }}
        backdropComponent={renderBackdrop}
        backgroundStyle={{ backgroundColor: surfaceBg }}
        handleIndicatorStyle={{ backgroundColor: textMuted }}
        onAnimate={handleAnimate}
        onChange={handleChange}
        onDismiss={handleDismiss}
      >
        <SheetScrollBody className="pb-safe-or-5 px-2.5" style={notchPadding}>
          {activeSubMenu === 'exercise' ? (
            renderSubMenuPanel(
              t('addSheet.exercise', { defaultValue: 'Exercise' }),
              exerciseRows
            )
          ) : activeSubMenu === 'labResults' ? (
            renderSubMenuPanel(
              t('addSheet.labResults', { defaultValue: 'Lab Results' }),
              labResultsRows
            )
          ) : (
            <>
              {renderSheetHeader(
                t('addSheet.title', { defaultValue: 'Quick Actions' })
              )}
              <View
                className="flex-row rounded-2xl mx-1.5 px-2 py-4"
                style={{ backgroundColor: raisedBg }}
              >
                {cards}
              </View>
              {panelLines.length > 0 ? (
                <View
                  className="rounded-2xl mx-1.5 mt-3 overflow-hidden"
                  style={{ backgroundColor: raisedBg }}
                >
                  {panelLines.map((line, index) => (
                    <View key={index}>
                      {index > 0 ? (
                        <View
                          style={{
                            height: StyleSheet.hairlineWidth,
                            backgroundColor: borderSubtle,
                          }}
                        />
                      ) : null}
                      {line}
                    </View>
                  ))}
                </View>
              ) : null}
              {actionLines}
            </>
          )}
        </SheetScrollBody>
      </BottomSheetModal>
    );
  }
);

AddSheet.displayName = 'AddSheet';

export default AddSheet;
