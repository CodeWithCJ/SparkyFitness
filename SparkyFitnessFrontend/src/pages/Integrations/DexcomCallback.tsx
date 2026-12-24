import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { CallbackStatus } from './CallbackStatus';
import {
  isDexcomLinkAlreadyClaimedError,
  useLinkDexcomMutation,
} from '@/hooks/Integrations/useIntegrations';

import { useTranslation } from 'react-i18next';
const DexcomCallback = () => {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('Processing Dexcom authorization...');
  const { mutateAsync: linkDexcomAccount } = useLinkDexcomMutation();
  const processed = useRef(false);
  const redirectTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mounted = useRef(true);

  // Leaving the page before the redirect cancels it, also while the link
  // request is still on its way.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(redirectTimer.current);
    };
  }, []);

  useEffect(() => {
    if (processed.current) return;
    processed.current = true;

    const returnToSettings = () => {
      if (!mounted.current) return;
      redirectTimer.current = setTimeout(() => {
        navigate('/settings');
      }, 1500);
    };

    const processCallback = async () => {
      const params = new URLSearchParams(location.search);
      const code = params.get('code');
      const state = params.get('state');

      if (!code) {
        // Dexcom sends `error` instead of `code` when the sign-in was refused.
        const description =
          params.get('error') === 'access_denied'
            ? t(
                'integrations.dexcomCallback.cancelled',
                'The Dexcom authorization was cancelled.'
              )
            : t(
                'integrations.dexcomCallback.missingAuthorizationCodeInCallback',
                'Missing authorization code in callback.'
              );
        setMessage(description);
        toast({
          title: t(
            'integrations.dexcomCallback.dexcomOAuthError',
            'Dexcom OAuth Error'
          ),
          description,
          variant: 'destructive',
        });
        setLoading(false);
        returnToSettings();
        return;
      }

      try {
        await linkDexcomAccount({
          code,
          state,
          redirect_uri: `${window.location.origin}/dexcom/callback`,
        });
        setMessage('Dexcom account successfully linked!');
      } catch (error: unknown) {
        if (isDexcomLinkAlreadyClaimedError(error)) {
          // An earlier callback already claimed this state and is linking the
          // account, so this repeat is not a failure: just go to Settings.
          setMessage('Dexcom account is already being linked.');
        } else {
          console.error('Error processing Dexcom callback:', error);
          setMessage('Error linking Dexcom account.');
          const failed = t(
            'integrations.dexcomLinkError',
            'Failed to link Dexcom account.'
          );
          toast({
            title: t(
              'integrations.dexcomCallback.dexcomOAuthError',
              'Dexcom OAuth Error'
            ),
            description:
              error instanceof Error && error.message
                ? `${failed} — ${error.message}`
                : failed,
            variant: 'destructive',
          });
        }
      } finally {
        setLoading(false);
        returnToSettings();
      }
    };

    processCallback();
  }, [location, navigate, toast, linkDexcomAccount, t]);

  return <CallbackStatus loading={loading} message={message} />;
};

export default DexcomCallback;
