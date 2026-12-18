import { describe, expect, it } from 'vitest';
import {
  AI_REQUEST_TIMEOUT_MAX_SECONDS,
  AI_REQUEST_TIMEOUT_MIN_SECONDS,
  aiServiceSettingsMutatorSchema,
} from '@workspace/shared';

const field = aiServiceSettingsMutatorSchema.shape.request_timeout_seconds;

describe('request_timeout_seconds', () => {
  it('accepts the limits, unset and null', () => {
    expect(field.safeParse(AI_REQUEST_TIMEOUT_MIN_SECONDS).success).toBe(true);
    expect(field.safeParse(AI_REQUEST_TIMEOUT_MAX_SECONDS).success).toBe(true);
    expect(field.safeParse(undefined).success).toBe(true);
    expect(field.safeParse(null).success).toBe(true);
  });

  it('refuses a value outside the limits or that is not a whole number', () => {
    expect(field.safeParse(AI_REQUEST_TIMEOUT_MIN_SECONDS - 1).success).toBe(
      false
    );
    expect(field.safeParse(AI_REQUEST_TIMEOUT_MAX_SECONDS + 1).success).toBe(
      false
    );
    expect(field.safeParse(45.5).success).toBe(false);
    expect(field.safeParse('60').success).toBe(false);
  });
});
