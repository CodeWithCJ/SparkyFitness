import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  COACH_WRITE_MODES,
  coachWriteModeSchema,
  strictestChatWriteMode,
  type ChatWriteMode,
  type CoachWriteMode,
} from '@workspace/shared';
import BottomSheetPicker from './BottomSheetPicker';
import SettingsRow from './SettingsRow';
import { chatWriteModeLabel } from '../utils/chatWriteMode';

const SAME = 'same';

interface Props {
  value: CoachWriteMode | null;
  /** The person's own setting, when it has loaded. */
  mainMode: ChatWriteMode | undefined;
  onChange: (value: CoachWriteMode | null) => void;
}

/** How one coach may change data. It can only be stricter than Sparky. */
const CoachWriteModeRow: React.FC<Props> = ({ value, mainMode, onChange }) => {
  const { t } = useTranslation();
  const title = t('coaches.writeMode.title', {
    defaultValue: 'Changes to your data',
  });
  const overruled =
    value !== null &&
    !!mainMode &&
    strictestChatWriteMode(mainMode, value) !== value;
  return (
    <SettingsRow
      title={title}
      subtitle={
        overruled
          ? t('coaches.writeMode.overruled', {
              defaultValue:
                'Your main Sparky setting is stricter, so it applies.',
            })
          : undefined
      }
      subtitleNumberOfLines={0}
      rightAccessory={
        <BottomSheetPicker
          value={value ?? SAME}
          options={[
            {
              value: SAME,
              label: t('coaches.writeMode.same', {
                defaultValue: 'Same as Sparky',
              }),
            },
            ...COACH_WRITE_MODES.map((mode) => ({
              value: mode as string,
              label: chatWriteModeLabel(t, mode),
            })),
          ]}
          title={title}
          containerStyle={{ minWidth: 150 }}
          onSelect={(next) =>
            onChange(next === SAME ? null : coachWriteModeSchema.parse(next))
          }
        />
      }
    />
  );
};

export default CoachWriteModeRow;
