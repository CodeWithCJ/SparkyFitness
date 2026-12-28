import type { RefObject } from 'react';
import { findNodeHandle, type ViewInstance } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { ImageFormat, makeImageFromView } from '@shopify/react-native-skia';

/** Captures a card as a PNG file in the cache (transparent where empty). */
async function captureCard(options: {
  cardRef: RefObject<ViewInstance | null>;
  name: string;
}): Promise<File> {
  const image = await makeImageFromView({
    current: findNodeHandle(options.cardRef.current) ?? null,
  });
  if (!image) throw new Error('Could not capture the share image');
  const bytes = image.encodeToBytes(ImageFormat.PNG, 100);

  // Kept short: a file name has a length limit, and exercise names can be long.
  const safeName = options.name
    .replace(/[^a-z0-9]+/gi, '-')
    .toLowerCase()
    .slice(0, 80);
  // A new file each time: a Social draft keeps only the path, so a later
  // capture must not replace the picture it is still waiting to upload.
  const file = new File(
    Paths.cache,
    `${safeName || 'activity'}-${Date.now()}-overlay.png`
  );
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  return file;
}

/** The card as a picture to attach to a post. */
export async function cardImageUri(options: {
  cardRef: RefObject<ViewInstance | null>;
  name: string;
}): Promise<string> {
  return (await captureCard(options)).uri;
}

/** Saves the card to the photo library; false when access was refused. */
export async function saveCardImage(options: {
  cardRef: RefObject<ViewInstance | null>;
  name: string;
}): Promise<boolean> {
  // Loaded on use: a build made before this module was added still runs.
  const MediaLibrary = await import('expo-media-library/legacy');
  const permission = await MediaLibrary.requestPermissionsAsync(true);
  if (!permission.granted) return false;
  const file = await captureCard(options);
  await MediaLibrary.saveToLibraryAsync(file.uri);
  return true;
}

/**
 * Captures the share card and opens the share sheet. Resolves to false when
 * the person closed the sheet without choosing; other failures throw.
 */
export async function shareActivityImage(options: {
  cardRef: RefObject<ViewInstance | null>;
  name: string;
}): Promise<boolean> {
  const file = await captureCard(options);
  try {
    await Sharing.shareAsync(file.uri, {
      mimeType: 'image/png',
      UTI: 'public.png',
      dialogTitle: options.name,
    });
    return true;
  } catch (error: unknown) {
    if (error instanceof Error && error.message?.includes('cancel')) {
      return false;
    }
    throw error;
  }
}
