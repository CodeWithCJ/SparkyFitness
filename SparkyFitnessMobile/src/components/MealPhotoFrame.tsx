import React from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { useTranslation } from 'react-i18next';

interface Props {
  size: number;
  /** Lifts the frame above the camera controls. */
  marginBottom: number;
  captionBottom: number;
  onLayout?: (event: LayoutChangeEvent) => void;
  onCaptionLayout?: (event: LayoutChangeEvent) => void;
}

/** The square and caption that show how to frame a meal in the camera. */
const MealPhotoFrame: React.FC<Props> = ({
  size,
  marginBottom,
  captionBottom,
  onLayout,
  onCaptionLayout,
}) => {
  const { t } = useTranslation();
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      className="justify-center items-center"
      onLayout={onLayout}
    >
      <View
        style={{
          width: size,
          height: size,
          marginBottom,
          borderWidth: 2,
          borderColor: 'rgba(255,255,255,0.85)',
          borderRadius: 12,
        }}
      />
      <Text
        className="text-white text-sm mt-3"
        style={{ position: 'absolute', bottom: captionBottom }}
        onLayout={onCaptionLayout}
      >
        {t('foodScan.photo.frameMeal', {
          defaultValue: 'Frame the whole meal',
        })}
      </Text>
    </View>
  );
};

export default MealPhotoFrame;
