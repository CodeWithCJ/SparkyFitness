import { api } from '@/api/api';

export interface User {
  id: string;
  full_name: string;
  email: string;
  role: 'user' | 'admin';
  is_active: boolean;
  created_at: string;
  last_login_at: string;
  mfa_totp_enabled: boolean;
  mfa_email_enabled: boolean;
  is_child?: boolean;
}

export interface UserProfile {
  date_of_birth: string;
  gender: 'male' | 'female';
  // Add other profile fields here
}

export const userManagementService = {
  getUsers: async (searchTerm: string = ''): Promise<User[]> => {
    const response = await api.get(`/admin/users?searchTerm=${searchTerm}`);
    return response as User[];
  },

  updateUserFullName: async (
    userId: string,
    newFullName: string
  ): Promise<void> => {
    await api.put(`/admin/users/${userId}/full-name`, {
      body: { fullName: newFullName },
    });
  },

  deleteUser: async (
    userId: string,
    currentPassword: string
  ): Promise<void> => {
    await api.delete(`/admin/users/${userId}`, { body: { currentPassword } });
  },

  resetUserPassword: async (userId: string): Promise<void> => {
    await api.post(`/admin/users/${userId}/reset-password`);
  },

  updateUserStatus: async (
    userId: string,
    isActive: boolean
  ): Promise<void> => {
    await api.put(`/admin/users/${userId}/status`, { body: { isActive } });
  },

  updateUserRole: async (
    userId: string,
    role: 'user' | 'admin',
    currentPassword: string
  ): Promise<void> => {
    await api.put(`/admin/users/${userId}/role`, {
      body: { role, currentPassword },
    });
  },

  resetUserMfa: async (
    userId: string,
    currentPassword: string
  ): Promise<void> => {
    await api.post(`/admin/users/${userId}/mfa/reset`, {
      body: { currentPassword },
    });
  },

  // Resets the account's sample records: it clears the account's food, water,
  // workout, sleep, weight, medication, cycle, fasting, lab, immunization,
  // symptom, mood, oral care, journal and chat records first, then writes a
  // fresh 120-day set. The account and its login stay; cycle setup, goal
  // settings and display choices go back to their defaults.
  seedSampleData: async (
    userId: string
  ): Promise<{ days: number; foodEntries: number }> => {
    return (await api.post(`/admin/users/${userId}/seed-sample-data`)) as {
      days: number;
      foodEntries: number;
    };
  },

  // Clears the account's food, water, workout, sleep, weight and medication
  // records. It cannot tell seeded records from the person's own.
  removeSampleData: async (userId: string): Promise<void> => {
    await api.delete(`/admin/users/${userId}/sample-data`);
  },

  getUserProfile: async (): Promise<UserProfile> => {
    try {
      const response = await api.get(`/identity/profiles`);
      return response;
    } catch (error) {
      console.error('Error fetching user profile:', error);
      throw error;
    }
  },
};
