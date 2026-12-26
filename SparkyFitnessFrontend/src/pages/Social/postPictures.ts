import {
  SOCIAL_MAX_PHOTOS,
  SOCIAL_PHOTO_MAX_BYTES,
  SOCIAL_PHOTO_TYPES,
} from '@workspace/shared';

/**
 * The pictures in a paste or a drop. Office programs put a picture of the
 * copied text next to the text itself: there the text is what was meant.
 */
export function picturesIn(transfer: DataTransfer): File[] {
  if (transfer.types.includes('text/html') && transfer.getData('text/plain')) {
    return [];
  }
  return [...transfer.files].filter((file) => file.type.startsWith('image/'));
}

export type PictureProblem = 'type' | 'size' | 'count';

/** Which of `added` fit in a post that already has `count` photos. */
export function checkPictures(
  added: File[],
  count: number
): { accepted: File[]; problem: PictureProblem | null } {
  let problem: PictureProblem | null = null;
  const accepted: File[] = [];
  for (const file of added) {
    if (!(SOCIAL_PHOTO_TYPES as readonly string[]).includes(file.type)) {
      problem = 'type';
    } else if (file.size > SOCIAL_PHOTO_MAX_BYTES) {
      problem = 'size';
    } else if (count + accepted.length >= SOCIAL_MAX_PHOTOS) {
      problem = 'count';
    } else {
      accepted.push(file);
    }
  }
  return { accepted, problem };
}
