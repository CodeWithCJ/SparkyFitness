import { apiCall } from '@/api/api';
import { DefaultPreferences } from '@/contexts/PreferencesContext';

export const upsertUserPreferences = async (
  payload: Partial<DefaultPreferences>
): Promise<unknown> => {
  return apiCall('/user-preferences', {
    method: 'POST',
    body: payload,
  });
};

/**
 * Changes only the preferences sent; everything else is kept. The POST above
 * is an upsert that fills what it does not get with defaults, so a single
 * setting must go through this.
 */
export const patchUserPreferences = async (
  payload: Partial<DefaultPreferences>
): Promise<unknown> => {
  return apiCall('/user-preferences', {
    method: 'PUT',
    body: payload,
  });
};
