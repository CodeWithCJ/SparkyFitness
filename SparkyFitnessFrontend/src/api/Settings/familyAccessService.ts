import { apiCall } from '@/api/api';
import { FamilyAccess } from '@/types/settings';

export interface FamilyAccessPayload {
  owner_user_id: string;
  family_user_id: string;
  family_email: string;
  access_permissions: {
    can_manage_diary: boolean;
    can_view_food_library: boolean;
    can_view_exercise_library: boolean;
    can_manage_checkin: boolean; // Added can_manage_checkin
    can_view_reports: boolean; // Added can_view_reports
    can_manage_medications: boolean; // Added can_manage_medications
    can_manage_symptoms: boolean;
    can_view_social?: boolean;
    share_external_providers: boolean;
  };
  access_end_date: string | null;
  status: string;
}

export const loadFamilyAccess = async (): Promise<FamilyAccess[]> => {
  const data = await apiCall(`/identity/family-access`, {
    method: 'GET',
    suppress404Toast: true,
  });
  console.log('Raw family access data', data);
  const transformedData: FamilyAccess[] = (data || []).map(
    (item: FamilyAccess) => ({
      id: item.id,
      owner_user_id: item.owner_user_id,
      owner_email: item.owner_email, // Map owner_email
      owner_full_name: item.owner_full_name || null, // Map owner_full_name
      family_email: item.family_email,
      family_user_id: item.family_user_id,
      family_user_email: item.family_user_email, // Map family_user_email
      family_full_name: item.family_full_name || null, // Map family_full_name
      access_permissions:
        typeof item.access_permissions === 'object'
          ? {
              can_manage_diary:
                item.access_permissions.can_manage_diary || false,
              can_view_food_library:
                item.access_permissions.can_view_food_library || false,
              can_view_exercise_library:
                item.access_permissions.can_view_exercise_library || false,
              can_manage_checkin:
                item.access_permissions.can_manage_checkin || false, // Map can_manage_checkin
              can_view_reports:
                item.access_permissions.can_view_reports || false, // Map can_view_reports
              can_manage_medications:
                item.access_permissions.can_manage_medications || false, // Map can_manage_medications
              can_manage_symptoms:
                item.access_permissions.can_manage_symptoms || false,
              can_view_social: item.access_permissions.can_view_social || false,
              share_external_providers:
                item.access_permissions.share_external_providers || false,
            }
          : {
              can_manage_diary: false,
              can_view_food_library: false,
              can_view_exercise_library: false,
              can_manage_checkin: false,
              can_view_reports: false,
              can_manage_medications: false,
              can_manage_symptoms: false,
              share_external_providers: false,
            },
      access_end_date: item.access_end_date,
      is_active: item.is_active,
      status: item.status || 'pending',
      created_at: item.created_at,
    })
  );
  return transformedData;
};

export const findUserByEmail = async (
  email: string
): Promise<string | null> => {
  const response = await apiCall(
    `/identity/users/find-by-email?email=${encodeURIComponent(email)}`,
    {
      method: 'GET',
    }
  );
  return response.userId || null;
};

export const createFamilyAccess = async (
  payload: FamilyAccessPayload
): Promise<FamilyAccess> => {
  return apiCall('/identity/family-access', {
    method: 'POST',
    body: payload,
  });
};

export const updateFamilyAccess = async (
  id: string,
  payload: Partial<FamilyAccessPayload>
): Promise<FamilyAccess> => {
  return apiCall(`/identity/family-access/${id}`, {
    method: 'PUT',
    body: payload,
  });
};

export const toggleFamilyAccessActiveStatus = async (
  id: string,
  isActive: boolean
): Promise<FamilyAccess> => {
  return apiCall(`/identity/family-access/${id}`, {
    method: 'PUT',
    body: { is_active: isActive },
  });
};

export const deleteFamilyAccess = async (id: string): Promise<void> => {
  return apiCall(`/identity/family-access/${id}`, {
    method: 'DELETE',
  });
};
