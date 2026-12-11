import { useTranslation } from 'react-i18next';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Modal,
  Pressable,
  FlatList,
  useWindowDimensions,
  AppState,
  type ListViewToken,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import SafeImage from './SafeImage';
import ZoomableView from './ZoomableView';
import Icon from './Icon';
import { useFoodImageSourceContext } from './FoodImageSourceProvider';
import type { GetImageSource } from '../hooks/useExerciseImageSource';

const AUTOPLAY_INTERVAL_MS = 3000;

export interface ImageLightboxProps {
  visible: boolean;
  images: string[];
  initialIndex: number;
  title?: string;
  onClose: () => void;
  /**
   * Resolves an image path to a source. Defaults to the food resolver;
   * exercise viewers pass `useExerciseImageSource().getImageSource`.
   */
  getImageSource?: GetImageSource;
  /** Multi-image slideshow on open. Defaults to true (food/meal photos). */
  autoPlay?: boolean;
  /**
   * Exercise demo viewer extras: a pause/play button for the slideshow and
   * animation, and the pinch hint. Off for food photos.
   */
  controls?: boolean;
}

/**
 * Full-screen viewer for a photo set (food/meal/entry photos, exercise images).
 *
 * Multi-image sets auto-advance, matching web. Autoplay stops for good on the
 * first manual swipe — a slideshow that resumes fights a user who is browsing —
 * and pauses while the app is backgrounded, which is the React Native
 * equivalent of the `visibilitychange` handling in the web lightbox.
 */
const ImageLightbox: React.FC<ImageLightboxProps> = ({
  visible,
  images,
  initialIndex,
  title,
  onClose,
  getImageSource: getImageSourceProp,
  autoPlay = true,
  controls = false,
}) => {
  const { t } = useTranslation();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const foodImageSource = useFoodImageSourceContext();
  const getImageSource = getImageSourceProp ?? foodImageSource;
  const listRef = useRef<FlatList<string>>(null);

  const [index, setIndex] = useState(initialIndex);
  const [autoplay, setAutoplay] = useState(autoPlay);
  // A zoomed image takes the drag for panning, so paging waits until it is
  // back at 1x.
  const [zoomed, setZoomed] = useState(false);

  // Re-seed on every open, so it starts on the tapped image with autoplay
  // running rather than wherever the previous session left off. Done during
  // render (not in an effect) so the first painted frame is the right slide.
  //
  // The key has to track `visible` itself, not just the index: every caller
  // opens at index 0, so keying on the index alone would fire once and never
  // again — leaving autoplay permanently off after the first manual swipe.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setIndex(initialIndex);
      setAutoplay(autoPlay);
      setZoomed(false);
    }
  }

  // A rotation starts a new list (see its `key`), with every image back at 1x,
  // so paging must not stay locked for a zoom that is gone.
  const [listWidth, setListWidth] = useState(width);
  if (width !== listWidth) {
    setListWidth(width);
    setZoomed(false);
  }

  useEffect(() => {
    if (!visible || !autoplay || images.length < 2) return;

    let paused = AppState.currentState !== 'active';
    const subscription = AppState.addEventListener('change', (state) => {
      paused = state !== 'active';
    });

    const timer = setInterval(() => {
      if (paused) return;
      setIndex((current) => {
        const next = (current + 1) % images.length;
        listRef.current?.scrollToIndex({ index: next, animated: true });
        return next;
      });
    }, AUTOPLAY_INTERVAL_MS);

    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [visible, autoplay, images.length]);

  // Stable identity via empty deps: FlatList rejects a changing
  // onViewableItemsChanged, and reading a ref during render is disallowed.
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ListViewToken[] }) => {
      const first = viewableItems[0];
      if (first?.index != null) setIndex(first.index);
    },
    []
  );

  const stopAutoplay = useCallback(() => setAutoplay(false), []);
  const handleZoomChange = useCallback((next: boolean) => {
    setZoomed(next);
    // Zooming in is browsing too: the slideshow must not move the image away.
    if (next) setAutoplay(false);
  }, []);

  const getItemLayout = useCallback(
    (_: unknown, i: number) => ({ length: width, offset: width * i, index: i }),
    [width]
  );

  if (images.length === 0) return null;

  return (
    <Modal
      supportedOrientations={['portrait', 'landscape']}
      visible={visible}
      transparent={false}
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View className="flex-1 bg-black">
        <FlatList
          // The offsets depend on the width, so a rotation starts a new list
          // on the image being viewed.
          key={width}
          ref={listRef}
          data={images}
          horizontal
          pagingEnabled
          scrollEnabled={!zoomed}
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={index}
          getItemLayout={getItemLayout}
          keyExtractor={(item, i) => `${i}:${item}`}
          onScrollBeginDrag={stopAutoplay}
          onViewableItemsChanged={onViewableItemsChanged}
          viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
          renderItem={({ item, index: itemIndex }) => (
            <View
              // Paging stays one full window wide; only the picture's own area
              // is inset, and centred inside that, so it clears the cutout.
              style={{
                width,
                height,
                paddingTop: insets.top,
                paddingBottom: insets.bottom,
                paddingLeft: insets.left,
                paddingRight: insets.right,
              }}
              className="items-center justify-center"
            >
              {/* Back to 1x once paged away from, and on close. */}
              <ZoomableView
                resetKey={visible && itemIndex === index}
                onZoomChange={handleZoomChange}
              >
                <SafeImage
                  source={getImageSource(item)}
                  style={{
                    width: Math.max(0, width - insets.left - insets.right),
                    height: Math.max(0, height - insets.top - insets.bottom),
                  }}
                  contentFit="contain"
                  autoplay={!controls || autoplay}
                />
              </ZoomableView>
            </View>
          )}
        />

        <Pressable
          onPress={onClose}
          accessibilityLabel={t('common.close', { defaultValue: 'Close' })}
          testID="lightbox-close"
          hitSlop={12}
          className="absolute"
          style={
            controls
              ? { top: insets.top + 8, left: 16 + insets.left }
              : { top: insets.top + 8, right: 16 + insets.right }
          }
        >
          <View
            className={`h-10 w-10 items-center justify-center rounded-full ${
              controls ? 'border border-white/25 bg-white/20' : 'bg-black/70'
            }`}
          >
            <Icon name="close" size={22} color="#fff" />
          </View>
        </Pressable>

        {controls ? (
          <View
            className="absolute items-center gap-4"
            style={{
              bottom: insets.bottom + 24,
              left: insets.left,
              right: insets.right,
            }}
            pointerEvents="box-none"
          >
            <View
              className="rounded-full border border-white/25 bg-white/20 px-4 py-2"
              pointerEvents="none"
            >
              <Text className="text-white text-xs font-semibold">
                {t('imageLightbox.zoomHint', {
                  defaultValue: 'Pinch to zoom · double-tap to reset',
                })}
              </Text>
            </View>
            <Pressable
              onPress={() => setAutoplay((a) => !a)}
              accessibilityRole="button"
              accessibilityLabel={
                autoplay
                  ? t('imageLightbox.pause', { defaultValue: 'Pause' })
                  : t('imageLightbox.play', { defaultValue: 'Play' })
              }
              testID="lightbox-playpause"
              className="h-14 w-14 items-center justify-center rounded-full bg-white active:opacity-80"
            >
              <Icon name={autoplay ? 'pause' : 'play'} size={22} color="#000" />
            </Pressable>
          </View>
        ) : null}

        <View
          className="absolute items-center"
          style={{
            top: insets.top + 12,
            // Controls put the close button top-left: keep the title centred
            // on the screen but clear of it.
            left: insets.left + (controls ? 72 : 0),
            right: insets.right + (controls ? 72 : 0),
          }}
          pointerEvents="none"
        >
          {title ? (
            <Text
              className="text-white text-base font-medium"
              numberOfLines={1}
            >
              {title}
            </Text>
          ) : null}
          {images.length > 1 && !controls ? (
            <Text className="text-white/70 text-xs mt-0.5">
              {index + 1} / {images.length}
            </Text>
          ) : null}
        </View>
      </View>
    </Modal>
  );
};

export default ImageLightbox;
