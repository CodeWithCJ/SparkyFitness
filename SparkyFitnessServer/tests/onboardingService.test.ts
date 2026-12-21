import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import onboardingService from '../services/onboardingService.js';
import onboardingRepository, {
  type OnboardingSubmission,
} from '../models/onboardingRepository.js';

vi.mock('../models/onboardingRepository.js', () => ({
  default: {
    saveOnboardingData: vi.fn(),
    setTargetWeight: vi.fn(),
    getOnboardingStatus: vi.fn(),
    resetOnboardingStatus: vi.fn(),
    setOnboardingSkipped: vi.fn(),
  },
}));

const saveOnboardingData = vi.mocked(onboardingRepository.saveOnboardingData);

const payload: OnboardingSubmission = {
  sex: 'female',
  primaryGoal: 'lose_weight',
  currentWeight: 70,
  height: 165,
  birthDate: '1992-06-01',
  targetWeight: 64,
  activityLevel: 'moderate',
};

describe('onboardingService.processOnboardingData (#3487 step 7)', () => {
  beforeEach(() => {
    saveOnboardingData.mockResolvedValue({ cycleTurnedOn: false });
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it.each(['female', 'Female', ' female '])(
    'asks the repository to turn cycle on when the answer is %j',
    async (sex) => {
      await onboardingService.processOnboardingData('user-1', {
        ...payload,
        sex,
      });

      expect(saveOnboardingData).toHaveBeenCalledWith(
        'user-1',
        { ...payload, sex },
        { turnOnCycle: true }
      );
    }
  );

  it.each(['male', 'other', 'femalex'])(
    'leaves cycle alone when the answer is %j',
    async (sex) => {
      await onboardingService.processOnboardingData('user-1', {
        ...payload,
        sex,
      });

      expect(saveOnboardingData).toHaveBeenCalledWith(
        'user-1',
        { ...payload, sex },
        { turnOnCycle: false }
      );
    }
  );

  it('leaves cycle alone when sex is not a string', async () => {
    const body = {
      ...payload,
      sex: ['female'],
    } as unknown as OnboardingSubmission;

    await onboardingService.processOnboardingData('user-1', body);

    expect(saveOnboardingData).toHaveBeenCalledWith('user-1', body, {
      turnOnCycle: false,
    });
  });

  it('reports a failed save as a failed onboarding', async () => {
    saveOnboardingData.mockRejectedValue(new Error('db down'));

    await expect(
      onboardingService.processOnboardingData('user-1', payload)
    ).rejects.toThrow('Failed to save onboarding data.');
  });
});
