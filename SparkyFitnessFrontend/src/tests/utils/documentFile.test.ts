import { documentMimeType } from '@/utils/documentFile';

const named = (name: string, type = '') => new File(['x'], name, { type });

describe('documentMimeType', () => {
  it('prefers the type the browser gives', () => {
    expect(documentMimeType(named('a.pdf', 'image/png'))).toBe('image/png');
  });

  it('falls back to the file extension', () => {
    expect(documentMimeType(named('a.PDF'))).toBe('application/pdf');
    expect(documentMimeType(named('a.jpg'))).toBe('image/jpeg');
  });

  it('does not match inherited object properties as extensions', () => {
    expect(documentMimeType(named('file.constructor'))).toBe('');
    expect(documentMimeType(named('file.toString'))).toBe('');
  });
});
