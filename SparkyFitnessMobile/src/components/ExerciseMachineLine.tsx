import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import {
  gymMachineTitle,
  isFixedWeight,
  type PresetExerciseMachine,
} from '@workspace/shared';
import FoodThumbnail from './FoodThumbnail';
import { useFoodImageSourceContext } from './FoodImageSourceProvider';
import { useOpenLightbox } from './LightboxProvider';

interface Props {
  /** The gym machine linked in the preset (#3990). */
  machine?: PresetExerciseMachine | null;
  /** The older free-text equipment field; shown only when no machine is linked. */
  equipmentBrand?: string | null;
  /** Also show the machine's settings (seat, pads, grip) and its photo. */
  showNotes?: boolean;
  /** Shows an "Edit settings" link, for a machine only (fixed weights have none). */
  onEditSettings?: (machine: PresetExerciseMachine) => void;
  testID?: string;
}

const PHOTO_SIZE = 44;

/**
 * The line under an exercise name saying where it is done: the linked
 * machine ("R04 · Chest press"), its photo and its settings, else the
 * free-text equipment. Renders nothing when neither is set.
 */
const ExerciseMachineLine: React.FC<Props> = ({
  machine,
  equipmentBrand,
  showNotes = true,
  onEditSettings,
  testID = 'exercise-machine-line',
}) => {
  const { t } = useTranslation();
  const getImageSource = useFoodImageSourceContext();
  const openLightbox = useOpenLightbox();

  if (machine) {
    const title = gymMachineTitle(machine);
    const image = showNotes ? machine.image_url : null;
    return (
      <View testID={testID} className="mt-0.5 flex-row items-start gap-2">
        {image ? (
          <FoodThumbnail
            image={image}
            getImageSource={getImageSource}
            size={PHOTO_SIZE}
            showFallback={false}
            onPress={() => openLightbox([image], 0, title)}
            testID={`${testID}-photo`}
          />
        ) : null}
        <View className="min-w-0 flex-1">
          <Text className="text-xs text-text-muted" numberOfLines={1}>
            {title}
          </Text>
          {showNotes && machine.notes ? (
            <Text className="text-xs text-text-muted" numberOfLines={3}>
              {machine.notes}
            </Text>
          ) : null}
          {showNotes && onEditSettings && !isFixedWeight(machine) ? (
            <Pressable
              onPress={() => onEditSettings(machine)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel={t('machines.editSettingsFor', {
                defaultValue: 'Edit settings for {{name}}',
                name: machine.name,
              })}
              testID={`${testID}-edit`}
            >
              <Text className="text-xs font-semibold text-accent-primary mt-0.5">
                {t('machines.editSettings', { defaultValue: 'Edit settings' })}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  }
  if (equipmentBrand) {
    return (
      <Text testID={testID} className="text-xs text-text-muted mt-0.5">
        {equipmentBrand}
      </Text>
    );
  }
  return null;
};

export default ExerciseMachineLine;
