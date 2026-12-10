import { apiCall } from '@/api/api';
import { Profile } from '@/types/settings';
import type { MenstruationStatus } from '@workspace/shared';

export interface UpdateProfilePayload {
  full_name: string;
  phone_number: string;
  date_of_birth: string | null;
  bio: string;
  gender: string | null;
  menstruation_status: MenstruationStatus | null;
}

export const updateProfileData = async (
  payload: Partial<UpdateProfilePayload>
) => {
  return apiCall('/identity/profiles', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
};

export const uploadAvatarImage = async (formData: FormData) => {
  return apiCall('/identity/profiles/avatar', {
    method: 'POST',
    body: formData,
    isFormData: true,
  });
};

export const getProfileData = async (): Promise<Profile> => {
  return apiCall('/identity/profiles', {
    method: 'GET',
  });
};

export const toggleEmailMfa = async ({
  enabled,
  currentPassword,
}: {
  enabled: boolean;
  currentPassword?: string;
}): Promise<void> => {
  return apiCall('/identity/mfa/email-toggle', {
    method: 'POST',
    body: { enabled, currentPassword },
  });
};
