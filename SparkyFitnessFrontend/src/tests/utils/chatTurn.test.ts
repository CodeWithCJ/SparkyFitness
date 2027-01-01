import {
  createTurnFetch,
  createTurnStorage,
  hasAnswerTo,
  isApprovalBeingSaved,
  pendingTurnId,
} from '@/utils/chatTurn';

const user = (metadata?: object) => ({ isUser: true, metadata });
const answer = (metadata?: object) => ({ isUser: false, metadata });

describe('pendingTurnId', () => {
  it.each([
    ['nothing in an empty chat', [], null],
    ['a message without an answer', [user({ turnId: 't' })], 't'],
    [
      'an answer that goes on after an approval',
      [user({ turnId: 'old' }), answer({ pendingTurnId: 't' })],
      't',
    ],
    [
      'nothing once it is answered',
      [user({ turnId: 't' }), answer({ turnId: 't' })],
      null,
    ],
    [
      'nothing once it is stopped',
      [user({ turnId: 't', turnState: 'cancelled' })],
      null,
    ],
    ['nothing for a message saved without a turn', [user()], null],
  ])('is %s', (_name, messages, expected) => {
    expect(pendingTurnId(messages)).toBe(expected);
  });
});

it.each([
  ['its own answer', 't', true],
  ['the answer to another message', 'other', false],
  ['no turn to look for', null, false],
])('finds %s', (_name, turnId, expected) => {
  const messages = [
    answer(),
    user({ turnId: 'other' }),
    answer({ turnId: 't' }),
  ];
  expect(hasAnswerTo(turnId, messages)).toBe(expected);
});

it('tells listeners when the turn changes', () => {
  const storage = createTurnStorage('first');
  const listener = jest.fn();
  const unsubscribe = storage.subscribe!(listener);
  expect(storage.getStreamId()).toBe('first');
  storage.setStreamId('second');
  expect(storage.getStreamId()).toBe('second');
  storage.clear();
  expect(storage.getStreamId()).toBeNull();
  expect(listener).toHaveBeenCalledTimes(2);
  unsubscribe();
  storage.setStreamId('third');
  expect(listener).toHaveBeenCalledTimes(2);
});

describe('createTurnFetch', () => {
  // jsdom has no Response.
  const reply = (status: number, body?: object) => {
    const response = {
      status,
      ok: status < 400,
      headers: new Map(status === 503 ? [['Retry-After', '2']] : []),
      clone: () => response,
      json: async () => {
        if (!body) throw new SyntaxError('no JSON');
        return body;
      },
    };
    return response as unknown as Response;
  };
  // The server's own 503 for an answer that cannot be followed.
  const pending = () =>
    ({
      ...reply(503),
      headers: new Map([
        ['Retry-After', '2'],
        ['X-Turn-State', 'pending'],
      ]),
    }) as unknown as Response;
  const fetchMock = jest.fn();
  const reload = jest.fn();
  const onWait = jest.fn();
  const onUnsent = jest.fn();
  const onCheck = jest.fn();
  let isJoinWanted = true;
  let hasLeft = false;
  const turnFetch = () =>
    createTurnFetch({
      getTurnId: () => 'turn-1',
      hasLeft: () => hasLeft,
      onUnsent,
      onCheck,
      isJoinWanted: () => isJoinWanted,
      reload,
      onWait,
    });
  const join = (signal?: AbortSignal) =>
    turnFetch()('/turn', { method: 'GET', signal });
  const original = {
    fetch: globalThis.fetch,
    Response: globalThis.Response,
    ReadableStream: globalThis.ReadableStream,
  };

  beforeEach(() => {
    jest.useFakeTimers();
    fetchMock.mockReset();
    reload.mockReset();
    onWait.mockReset();
    onUnsent.mockReset();
    onCheck.mockReset();
    isJoinWanted = true;
    hasLeft = false;
    globalThis.fetch = fetchMock;
    globalThis.Response = class {
      constructor(_body: null, init: { status: number }) {
        return reply(init.status);
      }
    } as unknown as typeof Response;
  });
  afterEach(() => {
    jest.useRealTimers();
    Object.assign(globalThis, original);
  });

  it('waits for an answer that cannot be replayed, then loads it saved', async () => {
    fetchMock
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce(reply(410));
    const joined = join();
    await jest.advanceTimersByTimeAsync(1999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect((await joined).status).toBe(204);
    expect(onWait.mock.calls).toEqual([[true], [false]]);
    expect(reload.mock.calls).toEqual([[true]]);
  });

  describe('when the connection is lost while the answer arrives', () => {
    const part = new Uint8Array([112]);
    const stream = async (
      signal?: AbortSignal,
      end: () => Promise<object> = () =>
        Promise.reject(new TypeError('network error')),
      value = part,
      ...more: Uint8Array[]
    ) => {
      const read = jest.fn().mockResolvedValueOnce({ done: false, value });
      for (const next of more)
        read.mockResolvedValueOnce({ done: false, value: next });
      read.mockImplementationOnce(end);
      fetchMock.mockResolvedValue({
        ...reply(200),
        body: { getReader: () => ({ read, cancel: jest.fn() }) },
      });
      let source: UnderlyingDefaultSource<Uint8Array> = {};
      globalThis.ReadableStream = class {
        constructor(given: UnderlyingDefaultSource<Uint8Array>) {
          source = given;
        }
      } as unknown as typeof ReadableStream;
      globalThis.Response = class {} as unknown as typeof Response;
      await turnFetch()('/chat/stream', { method: 'POST', signal });
      const controller = {
        enqueue: jest.fn(),
        error: jest.fn(),
        close: jest.fn(),
      };
      const pull = async () =>
        source.pull!(
          controller as unknown as ReadableStreamDefaultController<Uint8Array>
        );
      for (const sent of [value, ...more]) {
        await pull();
        expect(controller.enqueue).toHaveBeenLastCalledWith(sent);
      }
      return { controller, lost: pull() };
    };

    it('loads what is saved after a moment, without an error', async () => {
      const { controller, lost } = await stream();
      await jest.advanceTimersByTimeAsync(1999);
      expect(reload).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      await lost;
      expect(reload.mock.calls).toEqual([[false]]);
      expect(controller.error).not.toHaveBeenCalled();
    });

    it('takes only the end mark for a whole answer', async () => {
      const end = async () => ({ done: true });
      const bytes = (text: string) =>
        Uint8Array.from([...text].map((letter) => letter.charCodeAt(0)));
      // An answer can speak of the mark, also as its last words.
      const { controller, lost } = await stream(
        undefined,
        end,
        bytes('data: {"type":"text-delta","delta":"data: [DONE]"}\n\n')
      );
      await jest.advanceTimersByTimeAsync(2000);
      await lost;
      expect(reload.mock.calls).toEqual([[false]]);
      expect(controller.close).not.toHaveBeenCalled();

      reload.mockReset();
      // It can also arrive in two parts.
      for (const mark of [['data: [DONE]\n\n'], ['data: [DO', 'NE]\n\n']]) {
        const [first, ...more] = mark.map(bytes);
        const whole = await stream(undefined, end, first, ...more);
        await whole.lost;
        expect(whole.controller.close).toHaveBeenCalledTimes(1);
      }
      expect(reload).not.toHaveBeenCalled();
    });

    it('loads nothing when the thread was closed or stopped', async () => {
      const closing = new AbortController();
      const { controller, lost } = await stream(closing.signal);
      closing.abort();
      await lost;
      await jest.advanceTimersByTimeAsync(5000);
      expect(reload).not.toHaveBeenCalled();
      expect(controller.error).toHaveBeenCalledTimes(1);
    });
  });

  it('stops waiting when the thread is closed', async () => {
    fetchMock.mockResolvedValue(reply(503));
    const controller = new AbortController();
    const joined = join(controller.signal);
    const refused = expect(joined).rejects.toBeDefined();
    await jest.advanceTimersByTimeAsync(100);
    controller.abort();
    await refused;
    await jest.advanceTimersByTimeAsync(5000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the server's own words for a failure", async () => {
    fetchMock.mockResolvedValueOnce(
      reply(422, { error: 'The chat request timed out.' })
    );
    await expect(join()).rejects.toThrow('The chat request timed out.');
  });

  it('never takes a refused message for a finished answer', async () => {
    fetchMock.mockResolvedValueOnce(reply(404, { error: 'Chat not found.' }));
    await expect(
      turnFetch()('/chat/stream', { method: 'POST' })
    ).rejects.toThrow('Chat not found.');
    expect(reload).not.toHaveBeenCalled();
  });

  describe('when the connection is lost before the answer starts', () => {
    const lost = new TypeError('Failed to fetch');
    const send = (signal?: AbortSignal) =>
      turnFetch()('/chat/stream', { method: 'POST', signal });

    it('goes on with the saved message once the server is back', async () => {
      const closing = new AbortController();
      fetchMock
        .mockRejectedValueOnce(lost)
        .mockRejectedValueOnce(lost)
        .mockResolvedValueOnce(pending());
      const sent = send(closing.signal);
      const ended = expect(sent).rejects.toBeDefined();
      await jest.advanceTimersByTimeAsync(2000);
      expect(reload).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(2000);
      expect(fetchMock.mock.lastCall![0]).toBe('/api/chat/turns/turn-1/stream');
      expect(reload.mock.calls).toEqual([[false]]);
      closing.abort();
      await ended;
    });

    it.each([
      ['a proxy gave up on it', reply(504), reply(200)],
      ['it cannot be followed here', pending(), null],
    ])('goes on when %s', async (_name, first, probe) => {
      const closing = new AbortController();
      fetchMock.mockResolvedValueOnce(first);
      if (probe) fetchMock.mockResolvedValueOnce(probe);
      const ended = expect(send(closing.signal)).rejects.toBeDefined();
      await jest.advanceTimersByTimeAsync(2000);
      expect(reload.mock.calls).toEqual([[false]]);
      closing.abort();
      await ended;
    });

    it('still sends a message whose thread was left while it was prepared', async () => {
      const leaving = new AbortController();
      leaving.abort();
      hasLeft = true;
      fetchMock.mockResolvedValue(reply(200));
      await expect(send(leaving.signal)).rejects.toBe(leaving.signal.reason);
      expect(fetchMock.mock.calls).toEqual([
        ['/chat/stream', { method: 'POST', signal: undefined }],
      ]);

      expect(onUnsent).not.toHaveBeenCalled();

      // Stop, on the other hand, ends it.
      hasLeft = false;
      fetchMock.mockReset().mockRejectedValue(leaving.signal.reason);
      await expect(send(leaving.signal)).rejects.toBe(leaving.signal.reason);
      expect(fetchMock.mock.lastCall![1].signal).toBe(leaving.signal);
    });

    it.each([
      ['did not arrive', reply(404), [[{ isLost: true }]]],
      ['arrived', reply(200), []],
      ['cannot be asked for', reply(502), [[{ isLost: false }]]],
    ])(
      'checks on a message whose thread was left while it was sent: it %s',
      async (_name, probe, reported) => {
        const leaving = new AbortController();
        fetchMock.mockImplementationOnce(
          (_url, { signal }: RequestInit) =>
            new Promise((_resolve, reject) =>
              signal!.addEventListener('abort', () => reject(signal!.reason))
            )
        );
        const ended = expect(send(leaving.signal)).rejects.toBeDefined();
        hasLeft = true;
        leaving.abort();
        fetchMock.mockResolvedValue(probe);
        await jest.advanceTimersByTimeAsync(30_000);
        await ended;
        expect(onUnsent.mock.calls).toEqual(reported);
        // Never sent again: that could bring back a deleted chat.
        expect(
          fetchMock.mock.calls.filter(([url]) => url === '/chat/stream')
        ).toHaveLength(1);
      }
    );

    it('goes on checking when the thread is left meanwhile', async () => {
      const leaving = new AbortController();
      fetchMock.mockRejectedValue(lost);
      const ended = expect(send(leaving.signal)).rejects.toBeDefined();
      await jest.advanceTimersByTimeAsync(3000);
      hasLeft = true;
      leaving.abort();
      fetchMock.mockReset().mockResolvedValue(reply(404));
      await jest.advanceTimersByTimeAsync(4000);
      await ended;
      expect(onUnsent).toHaveBeenCalledTimes(1);
    });

    it('says nothing when a message that arrived is loaded again', async () => {
      const closing = new AbortController();
      fetchMock.mockRejectedValueOnce(lost).mockResolvedValueOnce(reply(200));
      const ended = expect(send(closing.signal)).rejects.toBeDefined();
      await jest.advanceTimersByTimeAsync(2000);
      expect(reload).toHaveBeenCalledTimes(1);
      hasLeft = true;
      closing.abort();
      await ended;
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(onUnsent).not.toHaveBeenCalled();
    });

    it.each([
      [
        'refused',
        reply(429, { error: 'Too many.' }),
        [],
        { reason: 'Too many.' },
      ],
      ['lost behind a proxy', reply(504), [reply(404), reply(404)], {}],
      ['maintenance page', reply(503), [reply(404), reply(404)], {}],
    ])(
      'says so when a message whose thread was left is not taken: %s',
      async (_name, first, probes, reported) => {
        const leaving = new AbortController();
        leaving.abort();
        hasLeft = true;
        fetchMock.mockResolvedValueOnce(first);
        for (const probe of probes) fetchMock.mockResolvedValueOnce(probe);
        const ended = expect(send(leaving.signal)).rejects.toBe(
          leaving.signal.reason
        );
        await jest.advanceTimersByTimeAsync(4000);
        await ended;
        expect(onUnsent.mock.calls).toEqual([[{ isLost: true, ...reported }]]);
      }
    );

    it('shows the error of a maintenance page that asks to try later', async () => {
      fetchMock.mockResolvedValueOnce(reply(503)).mockResolvedValue(reply(404));
      const sent = send();
      await jest.advanceTimersByTimeAsync(0);
      expect(onCheck.mock.calls).toEqual([[true]]);
      await jest.advanceTimersByTimeAsync(4000);
      expect((await sent).status).toBe(503);
      expect(onCheck.mock.calls).toEqual([[true], [false]]);
      expect(reload).not.toHaveBeenCalled();
    });

    it('checks on a message also when the server says it lost its database', async () => {
      const down = reply(503, { error: 'Try again.' });
      fetchMock.mockResolvedValue(down);
      const refused = expect(send()).rejects.toThrow('Try again.');
      await jest.advanceTimersByTimeAsync(30_000);
      await refused;
      expect(reload).not.toHaveBeenCalled();

      const closing = new AbortController();
      fetchMock.mockReset().mockResolvedValueOnce(down);
      fetchMock.mockResolvedValueOnce(down).mockResolvedValueOnce(reply(200));
      const ended = expect(send(closing.signal)).rejects.toBeDefined();
      await jest.advanceTimersByTimeAsync(4000);
      expect(reload.mock.calls).toEqual([[false]]);
      closing.abort();
      await ended;
    });

    it('takes the error of a proxy for no answer', async () => {
      const proxyError = { ...reply(503), headers: new Map() };
      fetchMock
        .mockRejectedValueOnce(lost)
        .mockResolvedValueOnce(reply(502))
        .mockResolvedValueOnce(proxyError)
        .mockResolvedValueOnce(reply(401))
        .mockResolvedValue(reply(404));
      const failed = expect(send()).rejects.toBe(lost);
      await jest.advanceTimersByTimeAsync(10_000);
      await failed;
      expect(reload).not.toHaveBeenCalled();
    });

    it('fails when the message never arrived', async () => {
      fetchMock.mockRejectedValueOnce(lost).mockResolvedValue(reply(404));
      const failed = expect(send()).rejects.toBe(lost);
      await jest.advanceTimersByTimeAsync(4000);
      await failed;
      expect(reload).not.toHaveBeenCalled();
    });

    it('tries again to join', async () => {
      fetchMock.mockRejectedValueOnce(lost).mockResolvedValueOnce(reply(410));
      const joined = join();
      await jest.advanceTimersByTimeAsync(2000);
      expect((await joined).status).toBe(204);
    });
  });

  it('stops trying when the answer stays out of reach', async () => {
    fetchMock.mockResolvedValue({ ...reply(503), headers: new Map() });
    const joined = join();
    await jest.advanceTimersByTimeAsync(60_000);
    expect((await joined).status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(15);
    expect(onWait).not.toHaveBeenCalledWith(true);
  });

  it('gives up joining once another message was sent', async () => {
    const cancel = jest.fn().mockResolvedValue(undefined);
    fetchMock.mockResolvedValue({ ...reply(200), body: { cancel } });
    isJoinWanted = false;
    const closing = new AbortController();
    const joined = expect(join(closing.signal)).rejects.toBeDefined();
    await jest.advanceTimersByTimeAsync(5000);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    closing.abort();
    await joined;
  });
});

it('knows when an approval is not saved yet', () => {
  const approval = (state: string, metadata?: object) => [
    { ...answer(metadata), parts: [{ type: 'text' }, { state }] },
  ];
  const pending = { pendingTurnId: 't' };
  expect(isApprovalBeingSaved(approval('approval-requested', pending))).toBe(
    true
  );
  expect(isApprovalBeingSaved(approval('approval-responded', pending))).toBe(
    false
  );
  // Nobody answered it yet.
  expect(isApprovalBeingSaved(approval('approval-requested'))).toBe(false);
  expect(isApprovalBeingSaved([])).toBe(false);
});
