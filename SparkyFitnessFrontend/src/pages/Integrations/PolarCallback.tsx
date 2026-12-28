import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { CallbackStatus } from './CallbackStatus';
import { usePolarFlowMutation } from '@/hooks/Integrations/useIntegrations';

import { useTranslation } from 'react-i18next';
const PolarCallback = () => {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('Processing Polar authorization...');
  const { mutateAsync: linkPolarAccount } = usePolarFlowMutation();
  const processed = useRef(false);

  useEffect(() => {
    // The state can be used once, so the callback runs once even if the page
    // re-renders.
    if (processed.current) return;
    processed.current = true;

    const processCallback = async () => {
      const params = new URLSearchParams(location.search);
      const code = params.get('code');
      const state = params.get('state'); // Polar returns the single-use state the server issued

      if (!code) {
        setMessage('Error: Missing Polar authorization code.');
        toast({
          title: t(
            'integrations.polarCallback.polarOAuthError',
            'Polar OAuth Error'
          ),
          description: t(
            'integrations.polarCallback.missingAuthorizationCodeInCallback',
            'Missing authorization code in callback.'
          ),
          variant: 'destructive',
        });
        setLoading(false);
        return;
      }

      try {
        await linkPolarAccount({ code, state });
        setMessage('Polar account successfully linked!');
      } catch (error: unknown) {
        console.error('Error processing Polar callback:', error);
        setMessage('Error linking Polar account.');
      } finally {
        setLoading(false);
        // Redirect to settings tab after a short delay
        setTimeout(() => {
          navigate('/settings');
        }, 1500);
      }
    };

    processCallback();
  }, [location, navigate, toast, linkPolarAccount, t]);

  return <CallbackStatus loading={loading} message={message} />;
};

export default PolarCallback;
