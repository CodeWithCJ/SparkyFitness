import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { CallbackStatus } from './CallbackStatus';
import {
  isOuraLinkAlreadyClaimedError,
  useLinkOuraMutation,
} from '@/hooks/Integrations/useIntegrations';

import { useTranslation } from 'react-i18next';
const OuraCallback = () => {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('Processing Oura authorization...');
  const { mutateAsync: linkOuraAccount } = useLinkOuraMutation();
  const processed = useRef(false);

  useEffect(() => {
    if (processed.current) return;
    processed.current = true;

    const processCallback = async () => {
      const params = new URLSearchParams(location.search);
      const code = params.get('code');
      const state = params.get('state');

      if (!code) {
        setMessage('Error: Missing Oura authorization code.');
        toast({
          title: t(
            'integrations.ouraCallback.ouraOAuthError',
            'Oura OAuth Error'
          ),
          description: t(
            'integrations.ouraCallback.missingAuthorizationCodeInCallback',
            'Missing authorization code in callback.'
          ),
          variant: 'destructive',
        });
        setLoading(false);
        return;
      }

      try {
        await linkOuraAccount({
          code,
          state,
          redirect_uri: `${window.location.origin}/oura/callback`,
        });
        setMessage('Oura account successfully linked!');
      } catch (error: unknown) {
        if (isOuraLinkAlreadyClaimedError(error)) {
          // An earlier callback already claimed this state and is linking the
          // account, so this repeat is not a failure: just go to Settings.
          setMessage('Oura account is already being linked.');
        } else {
          console.error('Error processing Oura callback:', error);
          setMessage('Error linking Oura account.');
          const failed = t(
            'integrations.ouraLinkError',
            'Failed to link Oura account.'
          );
          toast({
            title: t(
              'integrations.ouraCallback.ouraOAuthError',
              'Oura OAuth Error'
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
        setTimeout(() => {
          navigate('/settings');
        }, 1500);
      }
    };

    processCallback();
  }, [location, navigate, toast, linkOuraAccount, t]);

  return <CallbackStatus loading={loading} message={message} />;
};

export default OuraCallback;
