import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { clearPendingInvite } from '@/pages/Challenges/challengeLinks';
import {
  SHARED_MEAL_PATH,
  rememberPendingShare,
  takePendingShare,
} from '@/pages/Foods/mealShareLinks';

/**
 * Carries a meal share link across sign-in. Signed out on
 * `/foods/shared-meal#<code>`, the code is kept before the redirect to
 * `/login`; once signed in, the shared meal opens with it.
 *
 * Only the last link opened before signing in is carried: keeping a meal link
 * drops a kept challenge invite and the other way round, so the two hand-offs
 * never both navigate after one sign-in.
 */
export const useSharedMealAcrossSignIn = (
  signedIn: boolean,
  loading: boolean
) => {
  const { pathname, hash } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (loading) return;
    if (!signedIn) {
      if (pathname === SHARED_MEAL_PATH && rememberPendingShare(hash)) {
        clearPendingInvite();
      }
      return;
    }
    const code = takePendingShare();
    // A link opened while signed in hands its own code over.
    if (code && pathname !== SHARED_MEAL_PATH) {
      navigate('/foods', { replace: true, state: { sharedMealCode: code } });
    }
  }, [signedIn, loading, pathname, hash, navigate]);
};
