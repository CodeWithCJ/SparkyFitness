import { describe, it, expect, afterEach, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { sampleDataGuard } from '../middleware/demoGuardMiddleware.js';

const call = () => {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }) as unknown as Response);
  const res = { status } as unknown as Response;
  const next = vi.fn() as unknown as NextFunction;
  sampleDataGuard({} as Request, res, next);
  return { status, json, next };
};

describe('sampleDataGuard', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('refuses the sample-data tools when the server is not in demo mode', () => {
    vi.stubEnv('SPARKY_FITNESS_DEMO_MODE', 'false');

    const { status, json, next } = call();

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'SAMPLE_DATA_DISABLED' })
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('lets the request through in demo mode', () => {
    vi.stubEnv('SPARKY_FITNESS_DEMO_MODE', 'true');

    const { status, next } = call();

    expect(status).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });
});
