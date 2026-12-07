import React from 'react';
import { Text, View } from 'react-native';
import { gymMachineTitle, type PresetExerciseMachine } from '@workspace/shared';

interface Props {
  /** The gym machine linked in the preset (#3990). */
  machine?: PresetExerciseMachine | null;
  /** The older free-text equipment field; shown only when no machine is linked. */
  equipmentBrand?: string | null;
  /** Also show the machine's settings (seat, pads, grip). */
  showNotes?: boolean;
  testID?: string;
}

/**
 * The line under an exercise name saying where it is done: the linked
 * machine ("R04 · Chest press") and its settings, else the free-text
 * equipment. Renders nothing when neither is set.
 */
const ExerciseMachineLine: React.FC<Props> = ({
  machine,
  equipmentBrand,
  showNotes = true,
  testID = 'exercise-machine-line',
}) => {
  if (machine) {
    return (
      <View testID={testID} className="mt-0.5">
        <Text className="text-xs text-text-muted" numberOfLines={1}>
          {gymMachineTitle(machine)}
        </Text>
        {showNotes && machine.notes ? (
          <Text className="text-xs text-text-muted" numberOfLines={3}>
            {machine.notes}
          </Text>
        ) : null}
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
