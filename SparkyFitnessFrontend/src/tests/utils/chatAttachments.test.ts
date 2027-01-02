import { createChatAttachmentAdapter } from '@/utils/chatAttachments';

const onUnreadable = jest.fn();
const adapter = createChatAttachmentAdapter(onUnreadable);

const file = new File(['x'], 'meal.png', { type: 'image/png' });

const states = async () => {
  const seen: unknown[] = [];
  const added = adapter.add({ file });
  for await (const state of added as AsyncGenerator) seen.push(state);
  return seen;
};

afterEach(() => jest.restoreAllMocks());

it('has read a file before it is sent', async () => {
  const [attached, read] = await states();
  expect(attached).toMatchObject({
    type: 'image',
    file,
    status: { type: 'requires-action' },
  });
  expect(read).toEqual({
    ...(attached as object),
    status: { type: 'complete' },
    content: [
      {
        type: 'file',
        mimeType: 'image/png',
        filename: 'meal.png',
        data: 'data:image/png;base64,eA==',
      },
    ],
  });
});

it('leaves a file that cannot be read to Send, which reports it', async () => {
  jest
    .spyOn(FileReader.prototype, 'readAsDataURL')
    .mockImplementation(function (this: FileReader) {
      this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>);
    });
  const [attached, ...others] = (await states()) as never[];
  expect(others).toEqual([]);
  expect(onUnreadable).not.toHaveBeenCalled();

  const send = (signal?: AbortSignal) =>
    Promise.allSettled([adapter.send(attached!, { signal })]);
  expect(await send(AbortSignal.abort())).toMatchObject([
    { status: 'rejected' },
  ]);
  expect(onUnreadable).not.toHaveBeenCalled();
  expect(await send()).toMatchObject([{ status: 'rejected' }]);
  expect(onUnreadable).toHaveBeenCalledTimes(1);
});
