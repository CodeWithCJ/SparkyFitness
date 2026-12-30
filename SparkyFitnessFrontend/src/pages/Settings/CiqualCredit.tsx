import { Trans, useTranslation } from 'react-i18next';

/**
 * The Etalab Open Licence 2.0 credit for ANSES-CIQUAL and the carbohydrate-basis note.
 */
export function CiqualCredit({ version }: { version?: string }) {
  const { t } = useTranslation();

  return (
    <>
      <Trans
        i18nKey="settings.ciqual.credit"
        defaults="Food data: <site>Table de composition nutritionnelle des aliments Ciqual</site>, ANSES. Licensed under <licence>Etalab Open Licence 2.0</licence>. Adapted for SparkyFitness: fibre is added to available carbohydrate."
        components={{
          site: (
            <a
              href="https://ciqual.anses.fr/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline font-medium"
            />
          ),
          licence: (
            <a
              href="https://www.etalab.gouv.fr/licence-ouverte-open-licence/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline font-medium"
            />
          ),
        }}
      />
      {version
        ? ` ${t('settings.ciqual.release', 'Edition {{version}}.', {
            version,
          })}`
        : null}
    </>
  );
}
