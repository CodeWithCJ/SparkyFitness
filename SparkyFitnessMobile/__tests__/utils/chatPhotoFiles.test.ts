import { chatPhotosToFiles } from '../../src/utils/chatPhotoFiles';

const mockWrite = jest.fn();
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  File: class {
    uri: string;
    constructor(dir: string, name: string) {
      this.uri = `${dir}/${name}`;
    }
    writeSync = (...args: unknown[]) => mockWrite(...args);
  },
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

describe('chatPhotosToFiles', () => {
  beforeEach(() => mockWrite.mockReset());

  it('writes each data URL to its own cache file', () => {
    const uris = chatPhotosToFiles([
      'data:image/jpeg;base64,AAAA',
      'data:image/png;base64,BBBB',
    ]);
    expect(uris).toHaveLength(2);
    expect(uris[0]).toMatch(/^file:\/\/\/cache\/chat-photo-.+\.jpg$/);
    expect(uris[1]).toMatch(/^file:\/\/\/cache\/chat-photo-.+\.png$/);
    expect(mockWrite).toHaveBeenNthCalledWith(1, 'AAAA', {
      encoding: 'base64',
    });
    expect(mockWrite).toHaveBeenNthCalledWith(2, 'BBBB', {
      encoding: 'base64',
    });
  });

  it('leaves out a photo it cannot read or write', () => {
    mockWrite.mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    expect(
      chatPhotosToFiles([
        'data:image/jpeg;base64,AAAA',
        'https://example.com/a.jpg',
        'data:image/jpeg;base64,CCCC',
      ])
    ).toHaveLength(1);
  });
});
