import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import type { ScreenHeaderConfig } from '../hooks/useScreenHeader';
import Icon from './Icon';
import Button from './ui/Button';

interface DiaryEntrySelectionBarProps {
  selectedCount: number;
  isPending: boolean;
  cancelSelection: () => void;
  confirmDelete: () => void;
  openMove: () => void;
  openCopy: () => void;
  openSetTime?: () => void;
}

export function createDiaryEntrySelectionHeader(
  t: TFunction,
  {
    selectedCount,
    isPending,
    cancelSelection,
    confirmDelete,
    openMove,
    openCopy,
    openSetTime,
  }: DiaryEntrySelectionBarProps
) {
  const disabled = selectedCount === 0 || isPending;
  return {
    title: t('diarySelection.count', {
      count: selectedCount,
      defaultValue: '{{count}} selected',
    }),
    left: {
      kind: 'dismiss',
      accessibilityLabel: t('common.cancel', { defaultValue: 'Cancel' }),
      identifier: 'diary-selection-cancel',
      onPress: cancelSelection,
      disabled: isPending,
    },
    right: [
      {
        kind: 'icon',
        sfSymbol: 'doc.on.doc',
        ionicon: 'copy-outline',
        accessibilityLabel: t('copyMeal.copy', { defaultValue: 'Copy' }),
        identifier: 'diary-selection-copy',
        onPress: () => openCopy(),
        disabled,
      },
      ...(openSetTime
        ? [
            {
              kind: 'icon' as const,
              sfSymbol: 'clock',
              ionicon: 'time-outline',
              accessibilityLabel: t('diarySelection.setTime', {
                defaultValue: 'Time',
              }),
              identifier: 'diary-selection-time',
              onPress: () => openSetTime(),
              disabled,
            },
          ]
        : []),
      {
        kind: 'icon',
        sfSymbol: 'arrow.left.arrow.right',
        ionicon: 'swap-horizontal-outline',
        accessibilityLabel: t('diarySelection.move', { defaultValue: 'Move' }),
        identifier: 'diary-selection-move',
        onPress: () => openMove(),
        disabled,
      },
      {
        kind: 'icon',
        sfSymbol: 'trash',
        ionicon: 'trash-outline',
        accessibilityLabel: t('common.delete', { defaultValue: 'Delete' }),
        identifier: 'diary-selection-delete',
        onPress: confirmDelete,
        disabled,
      },
    ],
  } satisfies ScreenHeaderConfig;
}

export default function DiaryEntrySelectionBar(
  props: DiaryEntrySelectionBarProps
) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const textColor = useCSSVariable('--color-text-primary') as string;
  const { title, left, right } = createDiaryEntrySelectionHeader(t, props);
  return (
    <View style={{ paddingTop: insets.top }}>
      <View className="flex-row flex-wrap items-center gap-1 border-b border-border px-2 py-2">
        <Pressable
          className="h-11 w-11 items-center justify-center"
          accessibilityRole="button"
          accessibilityLabel={left.accessibilityLabel}
          onPress={left.onPress}
          disabled={left.disabled}
        >
          <Icon name="close" color={textColor} size={24} />
        </Pressable>
        <Text className="mr-auto text-sm font-semibold text-text-primary">
          {title}
        </Text>
        {right.map((action) => (
          <Button
            key={action.identifier}
            variant="header"
            className="px-1 min-w-11 min-h-11"
            accessibilityRole="button"
            accessibilityLabel={action.accessibilityLabel}
            onPress={action.onPress}
            disabled={action.disabled}
          >
            {action.accessibilityLabel}
          </Button>
        ))}
      </View>
    </View>
  );
}
