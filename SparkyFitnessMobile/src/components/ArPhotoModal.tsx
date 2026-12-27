import React, { useRef, useState } from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArFoodCameraView,
  captureArFoodPhoto,
  type ArFoodPhotoCapture,
  type ArScaleStatus,
} from '../../modules/ar-food-camera';
import {
  logArCapture,
  logArCaptureError,
  logArUnavailable,
} from '../services/arScaleLog';
import ArScaleBadge from './ArScaleBadge';
import ArScaleGuide from './ArScaleGuide';
import Icon from './Icon';
import MealPhotoFrame from './MealPhotoFrame';
import Button from './ui/Button';

interface Props {
  visible: boolean;
  onCapture: (capture: ArFoodPhotoCapture) => void;
  onCancel: () => void;
  /** AR stopped working; called once the modal has closed. */
  onUnavailable: () => void;
}

/** Full-screen AR camera for adding one more photo to an estimate. */
const ArPhotoModal: React.FC<Props> = ({
  visible,
  onCapture,
  onCancel,
  onUnavailable,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const shortWindow = height < 500;
  const controlsBottom = Math.max(insets.bottom + 8, 24);
  const [helpVisible, setHelpVisible] = useState(false);
  const [status, setStatus] = useState<ArScaleStatus | null>(null);
  const capturing = useRef(false);
  const failed = useRef(false);
  // A capture still running when the camera is closed must not add a photo.
  const closed = useRef(false);
  // Counts camera openings, so a capture started in an earlier one is dropped
  // even if the modal has been reopened since.
  const opening = useRef(0);

  const close = () => {
    closed.current = true;
    onCancel();
  };

  const fail = () => {
    failed.current = true;
    close();
  };

  const capture = async () => {
    if (capturing.current) return;
    capturing.current = true;
    const startedIn = opening.current;
    try {
      const photo = await captureArFoodPhoto(logArCaptureError);
      if (closed.current || opening.current !== startedIn) return;
      if (photo) {
        logArCapture(photo.scaleMetadata);
        onCapture(photo);
      } else fail();
    } finally {
      capturing.current = false;
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onShow={() => {
        failed.current = false;
        closed.current = false;
        opening.current += 1;
      }}
      onRequestClose={close}
      onDismiss={() => {
        setStatus(null);
        setHelpVisible(false);
        // iOS cannot open the system camera over a closing modal.
        if (failed.current) {
          failed.current = false;
          onUnavailable();
        }
      }}
    >
      <View className="flex-1 bg-black">
        {visible ? (
          <ArFoodCameraView
            style={StyleSheet.absoluteFill}
            onScaleStatus={(next) => {
              if (next.available) setStatus(next);
              else {
                logArUnavailable(next);
                fail();
              }
            }}
          />
        ) : null}
        <MealPhotoFrame
          size={shortWindow ? Math.round(height * 0.35) : 280}
          marginBottom={120}
          captionBottom={shortWindow ? controlsBottom + 84 : 220}
        />
        <View
          pointerEvents="box-none"
          className="absolute left-16 right-16 items-center"
          style={{ top: insets.top + 10 }}
        >
          <ArScaleBadge active status={status} />
        </View>
        <TouchableOpacity
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel={t('common.cancel', { defaultValue: 'Cancel' })}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          className="absolute left-4 bg-black/55 rounded-full p-2"
          style={{ top: insets.top + 6 }}
        >
          <Icon name="chevron-back" size={22} color="#fff" />
        </TouchableOpacity>
        <View
          pointerEvents="box-none"
          className="absolute left-0 right-0 h-20 items-center justify-center"
          style={{ bottom: controlsBottom }}
        >
          <TouchableOpacity
            onPress={() => {
              void capture();
            }}
            accessibilityRole="button"
            accessibilityLabel={t('foodScan.accessibility.takeMealPhoto', {
              defaultValue: 'Take meal photo',
            })}
            className="w-20 h-20 rounded-full border-4 border-white items-center justify-center"
            activeOpacity={0.7}
          >
            <View className="w-16 h-16 rounded-full bg-white" />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setHelpVisible(true)}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel={t('foodScan.accessibility.howItWorks', {
              defaultValue: 'How photo estimation works',
            })}
            className="bg-black/50 rounded-full items-center justify-center"
            style={{
              position: 'absolute',
              right: '25%',
              top: 18,
              width: 44,
              height: 44,
              transform: [{ translateX: 26 }],
            }}
          >
            <Icon name="help-circle" size={28} color="#fff" />
          </TouchableOpacity>
        </View>
        {helpVisible ? (
          <View
            style={StyleSheet.absoluteFill}
            className="bg-black/60 justify-center px-6"
          >
            <ScrollView
              className="bg-surface rounded-xl grow-0"
              style={{ maxHeight: height * 0.8 }}
              contentContainerClassName="p-5 gap-4"
            >
              <Text className="text-text-primary text-base font-semibold">
                {t('foodPhotoIntro.tableScale', {
                  defaultValue: 'Table scale',
                })}
              </Text>
              <Text className="text-text-secondary text-sm">
                {t('foodPhotoIntro.tableScaleHelp', {
                  defaultValue:
                    'Turn it on with the badge at the top of the camera. Point down at the food on a table, from about 35 to 50 cm up, and slide the phone slowly side to side until the scale is ready. The measured size helps judge portions. It is approximate and does not weigh food.',
                })}
              </Text>
              <ArScaleGuide />
              <Button variant="primary" onPress={() => setHelpVisible(false)}>
                {t('common.done', { defaultValue: 'Done' })}
              </Button>
            </ScrollView>
          </View>
        ) : null}
      </View>
    </Modal>
  );
};

export default ArPhotoModal;
