/**
 * The photo a person attached to the chat message that led to a Photo AI
 * estimate, so it can be saved on the diary entry that logs it.
 *
 * Only structural fields are read: a message part of type `image` carries the
 * image in `image`, and an attachment carries parts in `content`.
 */
interface ChatPart {
  type?: string;
  image?: unknown;
}
interface ChatMessageLike {
  role?: string;
  content?: readonly ChatPart[];
  attachments?: readonly { content?: readonly ChatPart[] }[];
}

const imageOf = (part: ChatPart): string | null =>
  part.type === 'image' && typeof part.image === 'string' ? part.image : null;

/** Image sources (data or http URLs) of the last user message that has any. */
export function lastUserImageSources(
  messages: readonly ChatMessageLike[]
): string[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message || message.role !== 'user') continue;
    const found = [
      ...(message.content ?? []),
      ...(message.attachments ?? []).flatMap((a) => a.content ?? []),
    ]
      .map(imageOf)
      .filter((src): src is string => src !== null);
    if (found.length > 0) return found;
  }
  return [];
}

/** Turns an image source into a File, or null when it cannot be read. */
export async function imageSourceToFile(
  src: string,
  index: number
): Promise<File | null> {
  try {
    const response = await fetch(src);
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.type.startsWith('image/')) return null;
    const ext = blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
    return new File([blob], `photo-estimate-${index + 1}.${ext}`, {
      type: blob.type,
    });
  } catch {
    return null;
  }
}
