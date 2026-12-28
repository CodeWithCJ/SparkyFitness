import { Trans, useTranslation } from 'react-i18next';

/**
 * The CC BY 4.0 credit for Fineli data: the source, the licence, that the data
 * was adapted, and the publisher's disclaimer.
 */
export function FineliCredit({ version }: { version?: string }) {
  const { t } = useTranslation();

  return (
    <>
      <Trans
        i18nKey="settings.fineli.credit"
        defaults="Food data: Finnish Institute for Health and Welfare (THL), <source>Fineli</source>. Licensed under <licence>Creative Commons Attribution 4.0 (CC BY 4.0)</licence>. Adapted for SparkyFitness: energy units, carbohydrates and name formatting. THL is not responsible for errors in the data."
        components={{
          source: (
            <a
              href="https://fineli.fi"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline font-medium"
            />
          ),
          licence: (
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline font-medium"
            />
          ),
        }}
      />
      {version
        ? ` ${t('settings.fineli.release', 'Release {{version}}.', { version })}`
        : null}
    </>
  );
}
