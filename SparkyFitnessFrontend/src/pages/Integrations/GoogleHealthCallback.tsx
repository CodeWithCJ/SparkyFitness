import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { CallbackStatus } from './CallbackStatus';
import { useLinkGoogleHealthMutation } from '@/hooks/Integrations/useIntegrations';

import { useTranslation } from 'react-i18next';
const GoogleHealthCallback = () => {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState(
    'Processing Google Health authorization...'
  );
  const { mutateAsync: linkGoogleHealthAccount } =
    useLinkGoogleHealthMutation();
  const processed = useRef(false);
  const redirectTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Leaving the page (Back) before the redirect cancels it.
  useEffect(() => () => clearTimeout(redirectTimer.current), []);

  useEffect(() => {
    // The state can be used once, so the callback runs once even if the page
    // re-renders.
    if (processed.current) return;
    processed.current = true;

    const processCallback = async () => {
      const params = new URLSearchParams(location.search);
      const code = params.get('code');
      const state = params.get('state');

      if (!code) {
        setMessage('Error: Missing Google Health authorization code.');
        toast({
          title: t(
            'integrations.googleHealthCallback.googleHealthOAuthError',
            'Google Health OAuth Error'
          ),
          description: t(
            'integrations.googleHealthCallback.missingAuthorizationCodeInCallback',
            'Missing authorization code in callback.'
          ),
          variant: 'destructive',
        });
        setLoading(false);
        return;
      }

      try {
        await linkGoogleHealthAccount({ code, state });
        setMessage('Google Health account successfully linked!');
      } catch (error: unknown) {
        console.error('Error processing Google Health callback:', error);
        setMessage('Error linking Google Health account.');
      } finally {
        setLoading(false);
        redirectTimer.current = setTimeout(() => {
          navigate('/settings');
        }, 1500);
      }
    };

    processCallback();
  }, [location, navigate, toast, linkGoogleHealthAccount, t]);

  return <CallbackStatus loading={loading} message={message} />;
};

export default GoogleHealthCallback;
