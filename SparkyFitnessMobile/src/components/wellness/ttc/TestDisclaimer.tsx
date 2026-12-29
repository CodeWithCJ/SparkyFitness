import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native';

/** Shown wherever a test result is logged or acted on. Not dismissible. */
const TestDisclaimer: React.FC = () => {
  const { t } = useTranslation();
  return (
    <Text className="text-text-secondary text-xs leading-normal">
      {t('cycleTests.disclaimer', {
        defaultValue:
          'For tracking only. Results and estimates may not be accurate. This is not a diagnosis or a method of birth control. Talk with your healthcare provider.',
      })}
    </Text>
  );
};

export default TestDisclaimer;
