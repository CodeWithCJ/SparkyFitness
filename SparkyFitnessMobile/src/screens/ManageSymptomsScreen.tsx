import { View, Text, ScrollView, TouchableOpacity } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useScreenHeader } from '../hooks/useScreenHeader';
import Icon from '../components/Icon';
import { useSymptomActions, useSymptomDefinitions } from '../hooks/useSymptoms';
import {
  buildSymptomChoices,
  definitionBodyFromChoice,
  type SymptomChoice,
} from '@workspace/shared';
import { useAppLocale } from '../localization';
import {
  getBuiltInSymptomLabels,
  getSymptomCategoryLabel,
  getSymptomNameLabel,
  getSymptomScaleLabel,
  isBuiltInSymptom,
  sortBySymptomLabel,
} from '../utils/symptomLabels';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<RootStackParamList, 'ManageSymptoms'>;

export default function ManageSymptomsScreen({ navigation }: Props) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const builtInLabels = getBuiltInSymptomLabels(t);
  const { definitions, isLoaded } = useSymptomDefinitions();
  const { saveDefinition, updateDefinition } = useSymptomActions();

  const labelFor = (c: { name: string; displayName: string }) =>
    getSymptomNameLabel(builtInLabels, c.name, c.displayName);
  const choices = sortBySymptomLabel(
    buildSymptomChoices(definitions),
    labelFor,
    locale,
    (c) => c.isPinned
  );
  const hidden = sortBySymptomLabel(
    definitions.filter((d) => d.is_archived),
    (d) => getSymptomNameLabel(builtInLabels, d.name, d.display_name || d.name),
    locale
  );

  const hide = (c: SymptomChoice) =>
    c.definitionId
      ? updateDefinition.mutate({
          id: c.definitionId,
          body: { is_archived: true },
        })
      : saveDefinition.mutate(
          definitionBodyFromChoice(c, { is_archived: true })
        );

  const header = useScreenHeader({
    title: t('symptoms.manageTitle', { defaultValue: 'Manage Symptoms' }),
    left: { kind: 'back' },
    right: {
      kind: 'icon',
      sfSymbol: 'plus',
      ionicon: 'add-outline',
      onPress: () => navigation.navigate('SymptomDefinitionEditor'),
      accessibilityLabel: t('symptoms.createFirst', {
        defaultValue: '+ Create Custom Symptom',
      }),
      identifier: 'manage-symptoms-add',
    },
  });

  return (
    <View className="flex-1 bg-background">
      {header}

      <ScrollView className="flex-1 px-4 py-4 space-y-5">
        <View className="space-y-3">
          <Text className="text-xs font-bold text-text-muted uppercase tracking-wider">
            {t('symptoms.yourSymptoms', { defaultValue: 'Your Symptoms' })}
          </Text>
          {choices.map((c) => {
            const name = labelFor(c);
            const builtIn = isBuiltInSymptom(c.name);
            return (
              <View
                key={c.name}
                className="bg-surface border border-border rounded-2xl flex-row items-center"
              >
                <TouchableOpacity
                  disabled={!c.definitionId}
                  onPress={() =>
                    c.definitionId &&
                    navigation.navigate('SymptomDefinitionEditor', {
                      definitionId: c.definitionId,
                    })
                  }
                  className="flex-1 p-4 space-y-1"
                >
                  <View className="flex-row items-center space-x-2">
                    {c.isPinned && (
                      <Icon name="star" size={14} color="#f59e0b" />
                    )}
                    <Text className="text-base font-bold text-text-primary">
                      {name}
                    </Text>
                    {builtIn && (
                      <View className="bg-raised px-2 py-0.5 rounded-md">
                        <Text className="text-[10px] font-semibold text-text-muted uppercase">
                          {t('common.builtIn', { defaultValue: 'Built-in' })}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text className="text-xs text-text-muted">
                    {getSymptomCategoryLabel(t, c.category)} ·{' '}
                    {getSymptomScaleLabel(t, c.scaleType)}
                    {c.isEpisodic
                      ? ` · ${t('symptoms.isEpisodic', { defaultValue: 'Duration-based episodes' })}`
                      : ''}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  // A built-in with no saved definition is hidden by saving
                  // it, which would overwrite a saved one the app has not
                  // loaded yet.
                  disabled={!c.definitionId && !isLoaded}
                  onPress={() => hide(c)}
                  accessibilityRole="button"
                  accessibilityLabel={t('symptoms.hideA11y', {
                    defaultValue: 'Hide {{name}}',
                    name,
                  })}
                  className="px-4 py-3"
                >
                  <Text className="text-xs font-semibold text-accent-primary">
                    {t('symptoms.hide', { defaultValue: 'Hide' })}
                  </Text>
                </TouchableOpacity>
              </View>
            );
          })}
        </View>

        {hidden.length > 0 && (
          <View className="space-y-3">
            <Text className="text-xs font-bold text-text-muted uppercase tracking-wider">
              {t('symptoms.hiddenSection', { defaultValue: 'Hidden' })}
            </Text>
            {hidden.map((d) => {
              const name = labelFor({
                name: d.name,
                displayName: d.display_name || d.name,
              });
              return (
                <View
                  key={d.id}
                  className="bg-surface border border-border rounded-2xl p-4 flex-row items-center justify-between"
                >
                  <Text className="text-base text-text-muted flex-1">
                    {name}
                  </Text>
                  <TouchableOpacity
                    onPress={() =>
                      updateDefinition.mutate({
                        id: d.id,
                        body: { is_archived: false },
                      })
                    }
                    accessibilityRole="button"
                    accessibilityLabel={t('symptoms.showA11y', {
                      defaultValue: 'Show {{name}}',
                      name,
                    })}
                  >
                    <Text className="text-xs font-semibold text-accent-primary">
                      {t('symptoms.show', { defaultValue: 'Show' })}
                    </Text>
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>
        )}

        <View className="h-16" />
      </ScrollView>
    </View>
  );
}
