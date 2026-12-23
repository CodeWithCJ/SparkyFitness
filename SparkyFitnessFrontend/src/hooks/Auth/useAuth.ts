import { queryOptions, useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  requestMagicLink,
  registerUser,
  loginUser,
  demoLogin,
  getLoginSettings,
  initiateOidcLogin,
  resetPassword,
  requestPasswordReset,
  getMfaFactors,
  getAccessibleUsers,
  getMfaStatus,
} from '@/api/Auth/auth';
import { authKeys } from '@/api/keys/auth';
import { getErrorMessage } from '@/utils/api';

export const useDemoLoginMutation = () => {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: () => demoLogin(),
    meta: {
      successMessage: t(
        'auth.demoLoginSuccess',
        'Welcome to SparkyFitness Demo!'
      ),
      errorMessage: (error: unknown) => getErrorMessage(error),
    },
  });
};

export const useLoginUserMutation = () => {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) =>
      loginUser(email, password),
    meta: {
      successMessage: t('auth.loginSuccess', 'Login successful!'),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      errorMessage: (error: any) => {
        const msg = getErrorMessage(error);
        if (msg === 'Invalid credentials.') {
          return t(
            'auth.loginError',
            'Login failed. Please check your credentials.'
          );
        }
        if (msg === 'Invalid origin') {
          return t(
            'auth.invalidOrigin',
            "Access denied: This connection's origin is not recognized. If you are accessing from a local network (LAN), this address must be explicitly trusted."
          );
        }
        return msg;
      },
    },
  });
};

export const useRegisterUserMutation = () => {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: ({
      email,
      password,
      fullName,
    }: {
      email: string;
      password: string;
      fullName: string;
    }) => registerUser(email, password, fullName),
    meta: {
      successMessage: t(
        'auth.registerSuccess',
        'Account created successfully!'
      ),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      errorMessage: (error: any) =>
        error.code === '23505'
          ? t('auth.emailExists', 'User with this email already exists.')
          : t(
              'auth.registerError',
              'An unexpected error occurred during sign up.'
            ),
    },
  });
};

export const useRequestMagicLinkMutation = () => {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: requestMagicLink,
    meta: {
      successMessage: t(
        'auth.magicLinkSent',
        'Magic link sent! Check your inbox.'
      ),
      errorMessage: t('auth.magicLinkError', 'Failed to request magic link.'),
    },
  });
};

export const useAuthSettings = () => {
  return useQuery({
    queryKey: authKeys.settings,
    queryFn: getLoginSettings,
    // Login settings change only when the operator edits server config, so a
    // short stale window is plenty. `staleTime: 0` with `refetchOnMount:
    // 'always'` handed the Auth page a new object identity on every refetch,
    // re-running the effect that arms the 800ms OIDC auto-redirect timer.
    staleTime: 1000 * 60 * 5,
  });
};

export const useInitiateOidcLoginMutation = () => {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: initiateOidcLogin,
    meta: {
      // Kein Success-Message nötig, da Redirect erfolgt
      errorMessage: t('auth.oidcError', 'Failed to initiate provider login.'),
    },
  });
};

export const useRequestPasswordResetMutation = () => {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: requestPasswordReset,
    meta: {
      successMessage: t(
        'auth.resetEmailSent',
        'If an account exists, a password reset email has been sent.'
      ),
      errorMessage: t(
        'auth.resetEmailError',
        'Failed to request password reset.'
      ),
    },
  });
};

export const useResetPasswordMutation = () => {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: ({
      token,
      newPassword,
    }: {
      token: string;
      newPassword: string;
    }) => resetPassword(token, newPassword),
    meta: {
      successMessage: t(
        'auth.passwordResetSuccess',
        'Password has been reset successfully. You can now log in.'
      ),
      errorMessage: t(
        'auth.passwordResetError',
        'Failed to reset password. The link may be expired.'
      ),
    },
  });
};

export const mfaFactorsOptions = (email: string) =>
  queryOptions({
    queryKey: authKeys.mfaFactors(email),
    queryFn: () => getMfaFactors(email),
  });

export const useAccessibleUsersQuery = (enabled: boolean) => {
  return useQuery({
    queryKey: authKeys.identity,
    queryFn: getAccessibleUsers,
    enabled,
    staleTime: 1000 * 60 * 5,
  });
};

/**
 * The "Enforce MFA" state of the signed-in person, read again when the app
 * regains focus so finishing setup in another tab opens the app.
 */
export const useMfaStatusQuery = (userId: string | undefined) =>
  useQuery({
    queryKey: authKeys.mfaStatus(userId ?? ''),
    queryFn: getMfaStatus,
    enabled: !!userId,
    staleTime: 30_000,
    retry: 1,
  });
