import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { CallbackStatus } from './CallbackStatus';
import { useLinkHuaweiMutation } from '@/hooks/Integrations/useIntegrations';

import { useTranslation } from 'react-i18next';
const HuaweiCallback = () => {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState(() =>
    t(
      'integrations.huaweiCallback.processing',
      'Processing Huawei Health authorization...'
    )
  );
  const { mutateAsync: linkHuaweiAccount } = useLinkHuaweiMutation();
  const processed = useRef(false);
  const redirectTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const mounted = useRef(true);

  // Leaving the page (Back) before the redirect cancels it, also while the
  // link request is still on its way.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(redirectTimer.current);
    };
  }, []);

  useEffect(() => {
    // The state can be used once, so the callback runs once even if the page
    // re-renders.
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
      // Huawei codes can hold a "+", which the query parser reads as a space.
      const code = params.get('code')?.replaceAll(' ', '+');
      const state = params.get('state');

      if (!code) {
        const description =
          params.get('error') === 'access_denied'
            ? t(
                'integrations.huaweiCallback.cancelled',
                'The Huawei authorization was cancelled.'
              )
            : t(
                'integrations.huaweiCallback.missingAuthorizationCodeInCallback',
                'Huawei did not authorize the app. Check that your app in HUAWEI Developers is approved for every permission listed in the guide.'
              );
        setMessage(description);
        toast({
          title: t(
            'integrations.huaweiCallback.huaweiOAuthError',
            'Huawei Health OAuth Error'
          ),
          description,
          variant: 'destructive',
        });
        setLoading(false);
        returnToSettings();
        return;
      }

      try {
        await linkHuaweiAccount({
          code,
          state,
          redirect_uri: `${window.location.origin}/huawei/callback`,
        });
        setMessage(
          t(
            'integrations.huaweiLinkSuccess',
            'Huawei Health account successfully linked!'
          )
        );
      } catch (error: unknown) {
        console.error('Error processing Huawei callback:', error);
        setMessage(
          t(
            'integrations.huaweiLinkError',
            'Failed to link Huawei Health account.'
          )
        );
      } finally {
        setLoading(false);
        returnToSettings();
      }
    };

    processCallback();
  }, [location, navigate, toast, linkHuaweiAccount, t]);

  return <CallbackStatus loading={loading} message={message} />;
};

export default HuaweiCallback;
