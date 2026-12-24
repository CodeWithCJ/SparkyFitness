import { describe, expect, it, vi, beforeEach } from 'vitest';
// @ts-expect-error TS7016
import request from 'supertest';
import type express from 'express';
import { createTestApp, getSession } from './helpers/createTestApp.js';
import { blsImportJsonTooLarge } from '../middleware/blsImportRequestLimit.js';

const startBlsImport = vi.hoisted(() => vi.fn());
vi.mock('../services/blsBulkImportService.js', () => ({
  OFFICIAL_BLS_ARCHIVE_URL: 'https://example.test/bls.zip',
  startBlsImport,
}));
vi.mock('../models/userRepository.js', () => ({
  default: { ensureUserInitialization: vi.fn() },
}));

const app = createTestApp();
const BLS_PATH = '/api/foods/bls/bulk-import';
const limit = 64 * 1024;

// Use valid JSON at either side of the boundary so schema validation cannot
// be mistaken for a parser rejection.
function postJson(bytes: number) {
  return request(app)
    .post(BLS_PATH)
    .type('json')
    .send('{"language":"de"}'.padEnd(bytes));
}

describe('BLS import route JSON limit', () => {
  beforeEach(() => {
    getSession.mockClear().mockResolvedValue({
      user: { id: 'admin', role: 'admin', lastLoginAt: new Date() },
    });
    startBlsImport.mockClear().mockResolvedValue({ done: Promise.resolve({}) });
  });

  it('refuses the first byte over 64 KiB before authentication', async () => {
    const res = await postJson(limit + 1).expect(413);
    expect(getSession).not.toHaveBeenCalled();
    expect(res.body.code).toBe('BLS_IMPORT_REQUEST_TOO_LARGE');
    expect(res.body.error).toMatch(/ZIP file upload/);
    expect(res.body.error).toMatch(/ZIP/);
    expect(res.body.error).not.toMatch(/image/i);
  });

  it('hands any other error on to the shared handler', () => {
    const next = vi.fn();
    const res = { status: vi.fn(), json: vi.fn() };
    const failure = Object.assign(new Error('bad json'), { status: 400 });

    blsImportJsonTooLarge(
      failure,
      {} as express.Request,
      res as unknown as express.Response,
      next
    );

    expect(next).toHaveBeenCalledWith(failure);
    expect(res.status).not.toHaveBeenCalled();
  });

  it('accepts the full 64 KiB and passes the parsed body to the route', async () => {
    await postJson(limit).expect(202);
    expect(startBlsImport).toHaveBeenCalledWith('admin', {
      url: 'https://example.test/bls.zip',
    });
    // An unparsed body would default to {} and also be accepted.
    await request(app).post(BLS_PATH).send({ language: 'invalid' }).expect(400);
    expect(startBlsImport).toHaveBeenCalledTimes(1);
  });

  it('passes a larger multipart file through intact', async () => {
    const zip = Buffer.alloc(2 * 1024 * 1024, 7);
    await request(app)
      .post(BLS_PATH)
      .attach('file', zip, 'bls.zip')
      .expect(202);
    const received = startBlsImport.mock.calls[0][1].zip;
    expect(received.equals(zip)).toBe(true);
  });

  it('rejects malformed JSON on other routes before authentication', async () => {
    getSession.mockResolvedValue(null);
    const res = await request(app)
      .post('/api/food-entries')
      .type('json')
      .send('{"entry":')
      .expect('Content-Type', /application\/json/)
      .expect(400);
    expect(res.body.error).toEqual(expect.any(String));
    expect(getSession).not.toHaveBeenCalled();
  });

  it('lets large JSON on other routes reach authentication', async () => {
    getSession.mockResolvedValue(null);
    await request(app)
      .post('/api/food-entries')
      .send({ padding: 'x'.repeat(5 * 1024 * 1024) })
      .expect(401);
    expect(getSession).toHaveBeenCalledTimes(1);
  });
});
