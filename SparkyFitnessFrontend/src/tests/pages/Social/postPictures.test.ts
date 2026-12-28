import { SOCIAL_MAX_PHOTOS, SOCIAL_PHOTO_MAX_BYTES } from '@workspace/shared';
import { checkPictures, picturesIn } from '@/pages/Social/postPictures';

const picture = (type = 'image/png', size = 10) => {
  const file = new File(['x'], 'a', { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
};
const transfer = (files: File[], data: Record<string, string> = {}) =>
  ({
    files,
    types: Object.keys(data),
    getData: (type: string) => data[type] ?? '',
  }) as unknown as DataTransfer;

describe('picturesIn', () => {
  it('takes a copied picture, with or without its file name', () => {
    const file = picture();
    expect(picturesIn(transfer([file]))).toEqual([file]);
    expect(picturesIn(transfer([file], { 'text/html': '<img>' }))).toEqual([
      file,
    ]);
    expect(picturesIn(transfer([file], { 'text/plain': 'a.png' }))).toEqual([
      file,
    ]);
  });

  it('leaves text copied from an office program as text', () => {
    const data = { 'text/html': '<b>hi</b>', 'text/plain': 'hi' };
    expect(picturesIn(transfer([picture()], data))).toEqual([]);
  });
});

describe('checkPictures', () => {
  it.each([
    ['type', picture('image/heic'), 0],
    ['size', picture('image/png', SOCIAL_PHOTO_MAX_BYTES + 1), 0],
    ['count', picture(), SOCIAL_MAX_PHOTOS],
  ])('says why one was left out: %s', (problem, file, count) => {
    expect(checkPictures([file], count)).toEqual({ accepted: [], problem });
  });

  it('keeps the ones that fit', () => {
    const added = [picture(), picture(), picture()];
    const { accepted, problem } = checkPictures(added, SOCIAL_MAX_PHOTOS - 2);
    expect(accepted).toHaveLength(2);
    expect(problem).toBe('count');
  });
});
