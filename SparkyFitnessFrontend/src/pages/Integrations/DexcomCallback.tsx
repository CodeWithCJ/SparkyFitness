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

  useEffect(() => {
    if (processed.current) return;
    processed.current = true;

    const processCallback = async () => {
      const params = new URLSearchParams(location.search);
      const code = params.get('code');
      const state = params.get('state');

      if (!code) {
        setMessage('Error: Missing Dexcom authorization code.');
        toast({
          title: t(
            'integrations.dexcomCallback.dexcomOAuthError',
            'Dexcom OAuth Error'
          ),
          description: t(
            'integrations.dexcomCallback.missingAuthorizationCodeInCallback',
            'Missing authorization code in callback.'
          ),
          variant: 'destructive',
        });
        setLoading(false);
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
        setTimeout(() => {
          navigate('/settings');
        }, 1500);
      }
    };

    processCallback();
  }, [location, navigate, toast, linkDexcomAccount, t]);

  return <CallbackStatus loading={loading} message={message} />;
};

export default DexcomCallback;
