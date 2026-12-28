import { OidcProvider } from './admin';

export interface AuthResponse {
  userId: string;
  email?: string;
  fullName?: string;
  token?: string;
  role?: string;
  message?: string;
  status?: 'MFA_REQUIRED' | 'LOGIN_SUCCESS';
  twoFactorRedirect?: boolean; // Better Auth native 2FA flag
  mfa_totp_enabled?: boolean;
  mfa_email_enabled?: boolean;
  emailVerificationRequired?: boolean;
  needs_mfa_setup?: boolean;
  mfaToken?: string;
}

export interface LoginSettings {
  email: {
    enabled: boolean;
  };
  /** Absent on servers that predate SPARKY_FITNESS_DISABLE_PASSKEY_LOGIN, which always allow passkeys. */
  passkey?: {
    enabled: boolean;
  };
  /** Absent on servers that predate SPARKY_FITNESS_DISABLE_MAGIC_LINK_LOGIN, which always allow magic links. */
  magic_link?: {
    enabled: boolean;
  };
  oidc: {
    enabled: boolean;
    providers: OidcProvider[];
    /** When true (e.g. SPARKY_FITNESS_OIDC_AUTO_REDIRECT), allow auto-redirect to single provider when email login is disabled. */
    auto_redirect?: boolean;
  };
  warning?: string | null;
  signup_disabled: boolean;
  demo_mode?: boolean;
}

export interface AccessibleUser {
  user_id: string;
  full_name: string | null;
  email: string | null;
  permissions: {
    diary: boolean;
    checkin: boolean;
    reports: boolean;
    food_list: boolean;
    calorie: boolean;
    can_manage_diary?: boolean;
    can_manage_checkin?: boolean;
    can_view_reports?: boolean;
    can_view_food_library?: boolean;
    can_manage_medications?: boolean;
    can_manage_symptoms?: boolean;
  };
  access_end_date: string | null;
}
export interface BetterAuthUser {
  id: string;
  email: string;
  name: string;
  role?: string;
  emailVerified?: boolean;
  twoFactorEnabled?: boolean;
  mfaEmailEnabled?: boolean;
  mfaTotpEnabled?: boolean;
}
