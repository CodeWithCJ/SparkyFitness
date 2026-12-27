import { useEffect } from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { useTranslation } from 'react-i18next';

const GREETING_MS = 4000;

/** The splash on the first open of the day; a tap or four seconds ends it. */
export function SeasonalGreeting({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const { width, height } = useWindowDimensions();

  useEffect(() => {
    const timer = setTimeout(onDone, GREETING_MS);
    return () => clearTimeout(timer);
  }, [onDone]);

  return (
    <Pressable
      // The poster's own blue, for the margins on a wide screen.
      style={[StyleSheet.absoluteFill, { backgroundColor: '#003b85' }]}
      accessibilityRole="button"
      accessibilityLabel={t('seasonal.posterLabel', {
        defaultValue: 'Merry Christmas and Happy New Year from SparkyFitness',
      })}
      onPress={onDone}
      testID="seasonal-greeting"
    >
      <Image
        source={require('../../../assets/images/holiday-greeting.jpg')}
        style={{ width: '100%', height: '100%' }}
        // Fill a phone-shaped screen; show all of it on anything wider.
        resizeMode={width / height < 0.65 ? 'cover' : 'contain'}
      />
    </Pressable>
  );
}
