import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import SettingsRow, { SettingsRowGroup } from '../../SettingsRow';
import Switch from '../../ui/Switch';
import { formatLocalizedNumber } from '../../../localization';
import type { DashboardEditorProps } from './defineDashboardCard';

export type Control<S> = {
  [K in keyof S]: {
    key: K;
    label: (t: TFunction) => string;
    options?: { value: S[K]; label?: (t: TFunction) => string }[];
  };
}[keyof S];

export default function createEditor<S>(controls: Control<S>[]) {
  return function CardEditor({ settings, onChange }: DashboardEditorProps<S>) {
    const { t } = useTranslation();
    return (
      <SettingsRowGroup>
        {controls.map(({ key, label, options }) => {
          const caption = label(t);
          const value = settings[key];
          return options ? (
            <View key={String(key)} className="gap-2 px-4 py-3">
              <Text className="font-semibold text-text-primary">{caption}</Text>
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel={caption}
                className="flex-row flex-wrap gap-2"
              >
                {options.map((option) => (
                  <Pressable
                    key={String(option.value)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: value === option.value }}
                    className={
                      value === option.value
                        ? 'rounded-xl bg-accent-primary/20 px-3 py-2'
                        : 'rounded-xl bg-control px-3 py-2'
                    }
                    onPress={() =>
                      onChange({ ...settings, [key]: option.value })
                    }
                  >
                    <Text className="text-text-primary">
                      {option.label
                        ? option.label(t)
                        : formatLocalizedNumber(Number(option.value))}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : (
            <SettingsRow
              key={String(key)}
              title={caption}
              rightAccessory={
                <Switch
                  accessibilityLabel={caption}
                  value={value === true}
                  onValueChange={(next) =>
                    onChange({ ...settings, [key]: next })
                  }
                />
              }
            />
          );
        })}
      </SettingsRowGroup>
    );
  };
}
