import { lastUserImageSources } from '@/utils/chatPhotoAttachment';

describe('lastUserImageSources', () => {
  it('reads images from the latest user message that has any', () => {
    const messages = [
      { role: 'user', content: [{ type: 'image', image: 'data:old' }] },
      { role: 'assistant', content: [{ type: 'text' }] },
      { role: 'user', content: [{ type: 'text' }] },
      {
        role: 'user',
        content: [{ type: 'text' }],
        attachments: [{ content: [{ type: 'image', image: 'data:new' }] }],
      },
    ];
    expect(lastUserImageSources(messages)).toEqual(['data:new']);
  });

  it('falls back to an earlier user message with an image', () => {
    const messages = [
      { role: 'user', content: [{ type: 'image', image: 'data:a' }] },
      { role: 'user', content: [{ type: 'text' }] },
    ];
    expect(lastUserImageSources(messages)).toEqual(['data:a']);
  });

  it('ignores assistant images and non-string image parts', () => {
    const messages = [
      { role: 'assistant', content: [{ type: 'image', image: 'data:x' }] },
      {
        role: 'user',
        content: [{ type: 'image', image: { not: 'a string' } }],
      },
    ];
    expect(lastUserImageSources(messages)).toEqual([]);
  });

  it('returns nothing without messages', () => {
    expect(lastUserImageSources([])).toEqual([]);
  });
});
