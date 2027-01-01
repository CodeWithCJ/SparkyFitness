import { apiCall } from '@/api/api';
import { clearCoachThread } from '@/api/Coaches/coachesApi';

jest.mock('@/api/api', () => ({ apiCall: jest.fn() }));

it('names the profile whose coach thread is cleared', async () => {
  await clearCoachThread('profile', 'coach-1');
  expect(apiCall).toHaveBeenCalledWith('/v2/coaches/coach-1/messages', {
    method: 'DELETE',
    headers: { 'x-on-behalf-of-user-id': 'profile' },
  });
});
