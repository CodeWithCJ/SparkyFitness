import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import Icon from './Icon';

const POSES = {
  best: { icon: 'checkmark', phone: { top: 8, alignSelf: 'center' } },
  ok: {
    icon: 'warning',
    phone: { top: 24, left: 8, transform: [{ rotate: '-42deg' }] },
  },
  steep: {
    icon: 'close',
    phone: { top: 44, left: 0, transform: [{ rotate: '-75deg' }] },
  },
} as const;

/** Side view of a phone over a plate, from flat (best) to nearly upright. */
const Pose: React.FC<{
  pose: keyof typeof POSES;
  color: string;
  caption: string;
}> = ({ pose, color, caption }) => (
  <View
    className="flex-1 items-center rounded-lg border p-2"
    style={{ borderColor: color }}
    accessible
    accessibilityLabel={caption}
  >
    <Icon name={POSES[pose].icon} size={20} color={color} />
    <View className="w-full h-24 mt-1">
      <View
        className="absolute h-2 w-14 rounded-full bg-text-primary"
        style={POSES[pose].phone}
      />
      <View
        className="absolute h-6 w-6 rounded-full self-center bg-cat-orange"
        style={{ bottom: 6 }}
      />
      <View className="absolute bottom-0 h-1.5 w-full rounded-full bg-border-subtle" />
    </View>
    <Text className="text-text-secondary text-sm text-center mt-2">
      {caption}
    </Text>
  </View>
);

const ArScaleGuide: React.FC = () => {
  const { t } = useTranslation();
  const [success, warning, danger] = useCSSVariable([
    '--color-text-success',
    '--color-text-warning',
    '--color-text-danger-subtle',
  ]) as [string, string, string];
  return (
    <View className="flex-row gap-2 mb-4">
      <Pose
        pose="best"
        color={success}
        caption={t('foodPhotoIntro.tableScaleFlat', {
          defaultValue: 'Hold flat, 35–50 cm up',
        })}
      />
      <Pose
        pose="ok"
        color={warning}
        caption={t('foodPhotoIntro.tableScaleTilted', {
          defaultValue: 'Tilted: less accurate',
        })}
      />
      <Pose
        pose="steep"
        color={danger}
        caption={t('foodPhotoIntro.tableScaleSteep', {
          defaultValue: 'Too steep',
        })}
      />
    </View>
  );
};

export default ArScaleGuide;
