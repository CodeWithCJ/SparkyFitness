import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useTranslation } from 'react-i18next';
import { DASHBOARD_PAGE_ICONS } from '../../constants/dashboardCards';
import {
  deleteDashboardImage,
  saveDashboardImage,
} from '../../services/dashboardImages';
import {
  dashboardIconSchema,
  DASHBOARD_NAME_LIMIT,
  type DashboardPageIcon,
} from '../../utils/dashboardLayout';
import { DashboardIcon } from './DashboardPageBar';
import DashboardSheet from './DashboardSheet';
import Button from '../ui/Button';

const emojiChoices = ['🏠', '🏃', '🌙', '🥗', '💧', '❤️', '🧘', '⭐'];

export default function DashboardIdentitySheet({
  initialName,
  initialIcon,
  onClose,
  onSave,
}: {
  initialName: string;
  initialIcon: DashboardPageIcon;
  onClose: () => void;
  onSave: (name: string, icon: DashboardPageIcon, image?: string) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initialName);
  const [icon, setIcon] = useState(initialIcon);
  const [emoji, setEmoji] = useState(
    initialIcon.type === 'emoji' ? initialIcon.value : ''
  );
  const [busy, setBusy] = useState(false);
  const staged = useRef<string | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (staged.current) deleteDashboardImage(staged.current);
    };
  }, []);
  const selectIcon = (next: DashboardPageIcon) => {
    if (
      staged.current &&
      (next.type !== 'image' || next.id !== staged.current)
    ) {
      deleteDashboardImage(staged.current);
      staged.current = undefined;
    }
    setIcon(next);
  };
  const pickImage = async () => {
    setBusy(true);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: false,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      const id = await saveDashboardImage(asset.uri, asset.width, asset.height);
      if (!mounted.current) {
        deleteDashboardImage(id);
        return;
      }
      selectIcon({ type: 'image', id });
      staged.current = id;
    } catch {
      if (mounted.current)
        Alert.alert(
          t('dashboardPages.imageError', {
            defaultValue: 'Could not use that image',
          })
        );
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const close = () => {
    if (
      name === initialName &&
      JSON.stringify(icon) === JSON.stringify(initialIcon)
    ) {
      onClose();
      return;
    }
    Alert.alert(
      t('dashboardPages.discardTitle', {
        defaultValue: 'Discard page changes?',
      }),
      undefined,
      [
        {
          text: t('dashboardPages.continueEditing', {
            defaultValue: 'Continue editing',
          }),
          style: 'cancel',
        },
        {
          text: t('dashboardPages.discard', { defaultValue: 'Discard' }),
          style: 'destructive',
          onPress: onClose,
        },
      ]
    );
  };
  const iconLabels = [
    t('dashboardPages.iconHome', { defaultValue: 'Home grid' }),
    t('dashboardPages.iconTraining', { defaultValue: 'Training' }),
    t('dashboardPages.iconSleep', { defaultValue: 'Sleep' }),
    t('dashboardPages.iconNutrition', { defaultValue: 'Nutrition' }),
    t('dashboardPages.iconWater', { defaultValue: 'Water' }),
    t('dashboardPages.iconHeart', { defaultValue: 'Heart' }),
    t('dashboardPages.iconPulse', { defaultValue: 'Pulse' }),
    t('dashboardPages.iconStar', { defaultValue: 'Star' }),
    t('dashboardPages.iconJournal', { defaultValue: 'Journal' }),
    t('dashboardPages.iconProfile', { defaultValue: 'Profile' }),
  ];
  return (
    <DashboardSheet
      title={t('dashboardPages.identity', {
        defaultValue: 'Page name and icon',
      })}
      onClose={close}
    >
      <View className="flex-row items-center gap-3 p-3 rounded-xl bg-control">
        <DashboardIcon icon={icon} />
        <Text className="flex-1 text-text-primary font-semibold">
          {name || t('dashboardPages.unnamed', { defaultValue: 'New page' })}
        </Text>
      </View>
      <TextInput
        className="rounded-xl bg-raised p-3 text-text-primary"
        value={name}
        onChangeText={setName}
        maxLength={DASHBOARD_NAME_LIMIT}
        accessibilityLabel={t('dashboardPages.name', {
          defaultValue: 'Page name',
        })}
        placeholder={t('dashboardPages.name', { defaultValue: 'Page name' })}
      />
      <View className="flex-row flex-wrap gap-2">
        {DASHBOARD_PAGE_ICONS.map((symbol, index) => {
          const selected = icon.type === 'symbol' && icon.name === symbol;
          return (
            <Pressable
              key={symbol}
              accessibilityRole="button"
              accessibilityLabel={iconLabels[index]}
              accessibilityState={{ selected }}
              onPress={() => selectIcon({ type: 'symbol', name: symbol })}
              className={
                selected
                  ? 'h-12 w-12 rounded-xl bg-accent-primary/20 items-center justify-center'
                  : 'h-12 w-12 rounded-xl bg-raised items-center justify-center'
              }
            >
              <DashboardIcon icon={{ type: 'symbol', name: symbol }} />
            </Pressable>
          );
        })}
      </View>
      <View className="flex-row flex-wrap gap-2">
        {emojiChoices.map((value) => (
          <Pressable
            key={value}
            accessibilityRole="button"
            accessibilityLabel={value}
            accessibilityState={{
              selected: icon.type === 'emoji' && icon.value === value,
            }}
            onPress={() => {
              setEmoji(value);
              selectIcon({ type: 'emoji', value });
            }}
            className="h-12 w-12 bg-raised rounded-xl items-center justify-center"
          >
            <DashboardIcon icon={{ type: 'emoji', value }} />
          </Pressable>
        ))}
      </View>
      <TextInput
        className="rounded-xl bg-raised p-3 text-text-primary"
        value={emoji}
        accessibilityLabel={t('dashboardPages.emoji', {
          defaultValue: 'Custom emoji',
        })}
        placeholder={t('dashboardPages.emoji', {
          defaultValue: 'Custom emoji',
        })}
        maxLength={32}
        onChangeText={(value) => {
          setEmoji(value);
          const result = dashboardIconSchema.safeParse({
            type: 'emoji',
            value,
          });
          if (result.success) selectIcon(result.data);
        }}
      />
      <Button
        accessibilityRole="button"
        variant="secondary"
        loading={busy}
        onPress={() => void pickImage()}
      >
        {t('dashboardPages.gallery', {
          defaultValue: 'Choose image from device',
        })}
      </Button>
      <Button
        accessibilityRole="button"
        disabled={!name.trim() || busy}
        onPress={() => {
          const image = staged.current;
          staged.current = undefined;
          onSave(name.trim(), icon, image);
        }}
      >
        {t('common.done', { defaultValue: 'Done' })}
      </Button>
    </DashboardSheet>
  );
}
