/**
 * Streaming byte ceiling for provider JSON responses. Provider base URLs can
 * be user-configured, so a response must not be buffered without a limit.
 */
export const PROVIDER_JSON_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export class ResponseBodyTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Response body exceeds ${maxBytes} bytes`);
    this.name = 'ResponseBodyTooLargeError';
  }
}

type LimitedResponse = Pick<Response, 'body' | 'text'> & {
  headers?: Pick<Headers, 'get'>;
};

export async function readResponseTextWithLimit(
  response: LimitedResponse,
  maxBytes: number
): Promise<string> {
  const declaredLengthHeader = response.headers?.get('content-length') ?? null;
  const declaredLength =
    declaredLengthHeader === null ? NaN : Number(declaredLengthHeader);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new ResponseBodyTooLargeError(maxBytes);
  }
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new ResponseBodyTooLargeError(maxBytes);
    }
    return new TextDecoder('utf-8').decode(Buffer.from(text, 'utf8'));
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ResponseBodyTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder('utf-8').decode(
    Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)))
  );
}
