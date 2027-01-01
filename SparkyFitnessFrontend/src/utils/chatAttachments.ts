import type {
  AttachmentAdapter,
  CompleteAttachment,
  PendingAttachment,
} from '@assistant-ui/react';
import { readAsDataUrl } from '@/components/share/shareImage';
import { generateClientId } from '@/utils/generateClientId';

const read = async (
  attachment: PendingAttachment
): Promise<CompleteAttachment> => ({
  ...attachment,
  status: { type: 'complete' },
  content: [
    {
      type: 'file',
      mimeType: attachment.contentType ?? '',
      filename: attachment.name,
      data: await readAsDataUrl(attachment.file),
    },
  ],
});

/**
 * Reads a file as it is attached. The library's own adapter does so only on
 * Send, and the message is dropped when its chat is left meanwhile.
 */
export const createChatAttachmentAdapter = (
  /** A file cannot be read, and the message is back in the composer. */
  onUnreadable: () => void
): AttachmentAdapter => ({
  accept: '*',
  async *add({ file }) {
    const attachment: PendingAttachment = {
      id: generateClientId(),
      type: file.type.startsWith('image/') ? 'image' : 'file',
      name: file.name,
      file,
      contentType: file.type,
      content: [],
      status: { type: 'requires-action', reason: 'composer-send' },
    };
    yield attachment;
    try {
      // The library takes a complete one here, but its types do not say so.
      yield (await read(attachment)) as unknown as PendingAttachment;
    } catch {
      // Send reads it again, and reports a file that still cannot be read.
    }
  },
  send: async (attachment, options) => {
    try {
      return await read(attachment);
    } catch (error) {
      // A chat that was left has already said that its message did not go out.
      if (!options?.signal?.aborted) onUnreadable();
      throw error;
    }
  },
  remove: async () => {},
});
