import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import {
  admitSocialUpload,
  holdSocialUpload,
  MAX_SOCIAL_UPLOADS,
} from '../middleware/socialUploadAdmission.js';

function attempt(userId: string, body?: unknown) {
  const req = {
    userId,
    body,
    is: () => body === undefined,
  } as unknown as Request;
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
    const release = holdSocialUpload(upload.req, upload.res)!;
    upload.res.emit('close');
    expect(attempt('b').admitted).toBe(false);
    release();
    expect(attempt('b').admitted).toBe(true);
  });

  it('counts a JSON post that copies a diary picture, and no other', () => {
    const copy = { attachments: [{ kind: 'food' }] };
    const first = attempt('c', copy);
    expect(attempt('c', copy).admitted).toBe(false);
    const without = { attachments: [{ kind: 'meal', show_photo: false }] };
    expect(attempt('c', without).admitted).toBe(true);
    first.res.emit('close');
  });

  it('refuses to process once the place was given back', () => {
    const upload = attempt('d');
    upload.res.emit('close');
    expect(holdSocialUpload(upload.req, upload.res)).toBeNull();
  });

  it('takes no place for a client that has already gone', () => {
    const next = vi.fn();
    const req = { userId: 'e', is: () => true } as unknown as Request;
    admitSocialUpload(req, { closed: true } as Response, next);
    expect(next).not.toHaveBeenCalled();
    expect(attempt('e').admitted).toBe(true);
  });
});
