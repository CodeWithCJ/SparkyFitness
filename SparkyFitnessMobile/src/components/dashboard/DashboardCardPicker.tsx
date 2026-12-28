import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import { isShownByFeature } from '@workspace/shared';
import {
  DASHBOARD_INSTANCE_KEYS,
  dashboardCardDefinition,
  type DashboardInstanceKey,
} from '../../constants/dashboardCards';
import { useMobileFeatures } from '../../hooks/useMobileFeatures';
import { useDiscreetMode } from '../../hooks/useDiscreetMode';
import {
  canAddDashboardCard,
  type DashboardPage,
} from '../../utils/dashboardLayout';
import Icon from '../Icon';
import FeaturesOffNotice from '../FeaturesOffNotice';
import DashboardSheet from './DashboardSheet';
import DashboardCardPreview from './DashboardCardPreview';

export default function DashboardCardPicker({
  page,
  otherPages = [],
  onClose,
  onAdd,
  onManage,
}: {
  page: DashboardPage;
  otherPages?: DashboardPage[];
  onClose: () => void;
  onAdd: (key: DashboardInstanceKey) => void;
  onManage?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { isEnabled } = useMobileFeatures();
  const { discreetMode } = useDiscreetMode();
  const [search, setSearch] = useState('');
  const tone = useCSSVariable('--color-text-link') as string;
  const categories = [
    [
      'nutrition',
      t('dashboardPages.categoryNutrition', { defaultValue: 'Nutrition' }),
    ],
    [
      'activity',
      t('dashboardPages.categoryActivity', { defaultValue: 'Activity' }),
    ],
    [
      'wellness',
      t('dashboardPages.categoryWellness', { defaultValue: 'Wellness' }),
    ],
    [
      'general',
      t('dashboardPages.categoryGeneral', { defaultValue: 'General' }),
    ],
  ];
  const cards = DASHBOARD_INSTANCE_KEYS.map((key) => {
    const definition = dashboardCardDefinition(key);
    const title =
      key === 'cycle' && discreetMode
        ? t('dashboardSettings.wellness', { defaultValue: 'Wellness' })
        : definition.title(t);
    const description = definition.description(t);
    return { key, definition, title, description };
  });
  const available = cards.filter(({ definition }) =>
    isShownByFeature(definition.feature, isEnabled)
  );
  const term = search.trim().toLocaleLowerCase(i18n.language);
  const matches = available.filter(({ title, description }) =>
    `${title} ${description}`.toLocaleLowerCase(i18n.language).includes(term)
  );
  return (
    <DashboardSheet
      title={t('dashboardPages.addCard', { defaultValue: 'Add card' })}
      full
      onClose={onClose}
    >
      <TextInput
        className="rounded-xl bg-raised p-3 text-text-primary"
        accessibilityLabel={t('dashboardPages.search', {
          defaultValue: 'Search cards',
        })}
        placeholder={t('dashboardPages.search', {
          defaultValue: 'Search cards',
        })}
        value={search}
        onChangeText={setSearch}
        autoCorrect={false}
      />
      {available.length < cards.length && (
        <FeaturesOffNotice onManage={onManage} />
      )}
      {matches.some(({ definition }) => definition.Sample) && (
        <Text className="text-sm text-text-secondary">
          {t('dashboardPages.samplePreviewHelp', {
            defaultValue:
              'Card previews use sample data, so you can see how they look offline or before you log anything.',
          })}
        </Text>
      )}
      {!matches.length && (
        <Text className="text-text-secondary">
          {t('dashboardPages.noMatches', { defaultValue: 'No matching cards' })}
        </Text>
      )}
      {categories.map(([category, label]) => {
        const items = matches.filter(
          ({ definition }) => definition.category === category
        );
        if (!items.length) return null;
        return (
          <View key={category} className="gap-2">
            <Text
              accessibilityRole="header"
              className="font-semibold text-text-primary"
            >
              {label}
            </Text>
            {items.map(({ key, definition, title, description }) => {
              const added = !canAddDashboardCard(key, page, otherPages);
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: added }}
                  disabled={added}
                  onPress={() => onAdd(key)}
                  className="flex-row items-center gap-3 rounded-xl bg-raised p-3"
                >
                  <View className="h-12 w-12 overflow-hidden rounded-lg">
                    <DashboardCardPreview cardKey={key} />
                  </View>
                  <View className="flex-1 gap-1">
                    <Text className="font-semibold text-text-primary">
                      {title}
                    </Text>
                    <Text className="text-sm text-text-secondary">
                      {description}
                    </Text>
                    <View className="flex-row flex-wrap gap-2">
                      <View className="rounded-full bg-control px-2 py-0.5">
                        <Text className="text-xs text-text-secondary">
                          {definition.heightMode === 'intrinsic'
                            ? t('dashboardPages.fullWidth', {
                                defaultValue: 'Full width',
                              })
                            : t('dashboardPages.size', {
                                defaultValue: '{{columns}} × {{rows}}',
                                columns: definition.defaultSize.columnSpan,
                                rows: definition.defaultSize.rowSpan,
                              })}
                        </Text>
                      </View>
                      {definition.hidesWithoutData && (
                        <View className="rounded-full bg-control px-2 py-0.5">
                          <Text className="text-xs text-text-secondary">
                            {t('dashboardPages.autoHideBadge', {
                              defaultValue: 'Auto-hide',
                            })}
                          </Text>
                        </View>
                      )}
                      {definition.isNew && (
                        <Text className="rounded-full bg-accent-primary/15 px-2 text-xs text-text-link">
                          {t('dashboardPages.newCard', { defaultValue: 'New' })}
                        </Text>
                      )}
                    </View>
                  </View>
                  {added ? (
                    <View className="flex-row items-center gap-1 rounded-full bg-accent-primary/15 px-2 py-0.5">
                      <Icon name="checkmark-circle" size={12} color={tone} />
                      <Text className="text-xs text-text-link">
                        {t('dashboardPages.added', { defaultValue: 'Added' })}
                      </Text>
                    </View>
                  ) : (
                    <Icon name="add-circle" size={22} color={tone} />
                  )}
                </Pressable>
              );
            })}
          </View>
        );
      })}
    </DashboardSheet>
  );
}
