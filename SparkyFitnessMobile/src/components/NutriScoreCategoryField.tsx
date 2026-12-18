import React from 'react';
import { Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  NUTRI_SCORE_CATEGORIES,
  type NutriScoreCategory,
} from '@workspace/shared';
import BottomSheetPicker from './BottomSheetPicker';
import { useMobileFeatures } from '../hooks/useMobileFeatures';

interface NutriScoreCategoryFieldProps {
  value: NutriScoreCategory | '';
  onSelect: (value: NutriScoreCategory | '') => void;
}

/** The food's Nutri-Score table; '' leaves it unset. Hidden while the `nutriScore` feature is off. */
const NutriScoreCategoryField: React.FC<NutriScoreCategoryFieldProps> = ({
  value,
  onSelect,
}) => {
  const { t } = useTranslation();
  const { isEnabled } = useMobileFeatures();
  if (!isEnabled('nutriScore')) return null;

  const labels: Record<NutriScoreCategory, string> = {
    general: t('foodForm.nutriScoreCategoryGeneral', {
      defaultValue: 'General',
    }),
    beverage: t('foodForm.nutriScoreCategoryBeverage', {
      defaultValue: 'Beverage',
    }),
    fat_oil_nut: t('foodForm.nutriScoreCategoryFatOilNut', {
      defaultValue: 'Fat, oil & nut',
    }),
    cheese: t('foodForm.nutriScoreCategoryCheese', {
      defaultValue: 'Cheese',
    }),
    red_meat: t('foodForm.nutriScoreCategoryRedMeat', {
      defaultValue: 'Red meat',
    }),
  };
  const title = t('foodForm.nutriScoreCategory', {
    defaultValue: 'Nutri-Score category',
  });

  return (
    <>
      <Text className="text-sm font-medium text-text-secondary mb-1">
        {title}
      </Text>
      <BottomSheetPicker<NutriScoreCategory | ''>
        value={value}
        options={[
          {
            value: '',
            label: t('foodForm.nutriScoreCategoryUnset', {
              defaultValue: 'Not set',
            }),
          },
          ...NUTRI_SCORE_CATEGORIES.map((category) => ({
            value: category,
            label: labels[category],
          })),
        ]}
        onSelect={onSelect}
        title={title}
      />
      <Text className="text-xs text-text-muted mt-1 mb-4">
        {t('foodForm.nutriScoreCategoryHint', {
          defaultValue:
            'Beverages, fats, oils and nuts, cheese and red meat are scored differently from other foods.',
        })}
      </Text>
    </>
  );
};

export default NutriScoreCategoryField;
