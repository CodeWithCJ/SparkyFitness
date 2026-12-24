import { Trans } from 'react-i18next';
import { KEY_PROVIDER_PORTALS } from './providerKeyPortals';

/** Where to get the key of a provider that is connected with one. */
export const ProviderKeyLink = ({
  providerType,
}: {
  providerType: keyof typeof KEY_PROVIDER_PORTALS;
}) => {
  const portal = KEY_PROVIDER_PORTALS[providerType];
  return (
    <p className="text-sm text-muted-foreground col-span-2">
      <Trans
        i18nKey="settings.providerCard.forMoreDetailsOrTo2"
        defaults={
          'For more details or to manage your integration, visit the <link>{{label}}</link>.'
        }
        values={{ label: portal.label }}
        components={{
          docLink: (
            <a
              href={portal.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-500 underline"
            />
          ),
        }}
      />
    </p>
  );
};
