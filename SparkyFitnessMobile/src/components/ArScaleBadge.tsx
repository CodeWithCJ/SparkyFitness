import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { ArScaleStatus } from '../../modules/ar-food-camera';
import { describeArScale } from '../services/arScaleLog';
import { usePreferences } from '../hooks/usePreferences';
import { arScaleHint, formatArLength } from '../utils/arScaleLabel';

interface Props {
  /** False while the standard camera is used instead of the AR one. */
  active: boolean;
  status: ArScaleStatus | null;
  /** Makes the badge a switch for the AR scale. */
  onToggle?: () => void;
}

/** Live table scale over the camera: its state, the reading and what to do. */
const ArScaleBadge: React.FC<Props> = ({ active, status, onToggle }) => {
  const { t } = useTranslation();
  const { preferences } = usePreferences();
  const unit =
    preferences?.default_measurement_unit === 'inches' ? 'inches' : 'cm';
  const ready = active && !!status?.planeDetected;
  const hint = active ? arScaleHint(status) : null;
  const hintText =
    hint === 'findTable'
      ? t('foodScan.photo.arHintFindTable', {
          defaultValue: 'Slide the phone slowly side to side over the table',
        })
      : hint === 'tiltDown'
        ? t('foodScan.photo.arHintTiltDown', {
            defaultValue: 'Tilt the phone to look down',
          })
        : hint === 'moveHigher'
          ? t('foodScan.photo.arHintMoveHigher', {
              defaultValue: 'Move a little higher',
            })
          : null;

  return (
    <>
      <TouchableOpacity
        onPress={onToggle}
        disabled={!onToggle}
        accessibilityRole={onToggle ? 'button' : 'text'}
        accessibilityLabel={
          onToggle
            ? t('foodScan.accessibility.toggleArScale', {
                defaultValue: 'Toggle AR table scale',
              })
            : undefined
        }
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        className="bg-black/55 rounded-full px-3 py-1.5 flex-row items-center gap-1.5"
      >
        <View
          className={`w-2 h-2 rounded-full ${ready ? 'bg-white' : 'bg-white/40'}`}
        />
        <Text className="text-white text-xs font-semibold">
          {!active
            ? t('foodScan.photo.arScaleOff', { defaultValue: 'AR scale off' })
            : ready
              ? t('foodScan.photo.arScaleReady', {
                  defaultValue: 'Table scale ready',
                })
              : t('foodScan.photo.arScaleDetecting', {
                  defaultValue: 'Detecting table...',
                })}
        </Text>
      </TouchableOpacity>
      {ready && status?.cameraDistanceCm != null ? (
        <Text className="text-white text-xs mt-1 bg-black/55 rounded-full px-3 py-1 overflow-hidden">
          {/* Not the photo's size: it covers more than the preview shows. */}
          {t('foodScan.photo.arScaleDistance', {
            defaultValue: '{{distance}} {{unit}} away',
            distance: formatArLength(status.cameraDistanceCm, unit),
            unit: unit === 'inches' ? 'in' : 'cm',
          })}
        </Text>
      ) : null}
      {hintText ? (
        <Text className="text-white text-xs text-center mt-1 bg-black/55 rounded-full px-3 py-1 overflow-hidden">
          {hintText}
        </Text>
      ) : null}
      {__DEV__ && active && status ? (
        <Text className="text-white text-xs text-center mt-1 bg-black/55 rounded-lg px-3 py-1 overflow-hidden">
          {describeArScale(status)}
        </Text>
      ) : null}
    </>
  );
};

export default ArScaleBadge;
