import { File, Paths } from 'expo-file-system';
import { addLog } from '../services/LogService';
import { newUuid } from './ids';

const DATA_URL_PATTERN = /^data:image\/(jpeg|jpg|png|webp|gif);base64,(.+)$/is;

/**
 * Writes chat photos to cache files and returns their URIs. The chat holds a
 * photo as a base64 data URL, while the image upload reads files. A photo that
 * cannot be written is left out, so the meal can still be logged.
 */
export function chatPhotosToFiles(sources: readonly string[]): string[] {
  const uris: string[] = [];
  for (const source of sources) {
    const match = DATA_URL_PATTERN.exec(source);
    if (!match) {
      void addLog(
        '[Chat Photo] Skipped a photo in an unknown format',
        'WARNING'
      );
      continue;
    }
    const type = match[1].toLowerCase();
    try {
      const file = new File(
        Paths.cache,
        `chat-photo-${newUuid()}.${type === 'jpeg' ? 'jpg' : type}`
      );
      file.writeSync(match[2], { encoding: 'base64' });
      uris.push(file.uri);
    } catch (error) {
      void addLog(
        `[Chat Photo] Could not prepare a photo: ${String(error)}`,
        'WARNING'
      );
    }
  }
  return uris;
}
