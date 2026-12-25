import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import {
  admitSocialUpload,
  holdSocialUpload,
  MAX_SOCIAL_UPLOADS,
} from '../middleware/socialUploadAdmission.js';

function attempt(userId: string) {
  const req = { userId, is: () => true } as unknown as Request;
  const res = Object.assign(new EventEmitter(), {
    locals: {},
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
  }) as unknown as Response;
  const next = vi.fn();
  admitSocialUpload(req, res, next);
  return { req, res, admitted: next.mock.calls.length === 1 };
}

describe('admitSocialUpload', () => {
  it('limits uploads per person and in total, and gives places back', () => {
    const first = attempt('a');
    expect(first.admitted).toBe(true);
    expect(attempt('a').admitted).toBe(false);

    const others = Array.from({ length: MAX_SOCIAL_UPLOADS - 1 }, (_, i) =>
      attempt(`other-${i}`)
    );
    expect(others.every((o) => o.admitted)).toBe(true);
    expect(attempt('late').admitted).toBe(false);

    for (const { res } of [first, ...others]) res.emit('close');
    expect(attempt('late').admitted).toBe(true);
  });

  it('keeps the place while processing, though the client has gone', () => {
    const upload = attempt('b');
    const release = holdSocialUpload(upload.req, upload.res);
    upload.res.emit('close');
    expect(attempt('b').admitted).toBe(false);
    release();
    expect(attempt('b').admitted).toBe(true);
  });
});
