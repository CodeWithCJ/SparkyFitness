import { Trans, useTranslation } from 'react-i18next';

/**
 * The credit the publisher asks for: the source, its licence and what was
 * changed for the app.
 */
export function MatvaretabellenCredit({ version }: { version?: string }) {
  const { t } = useTranslation();

  return (
    <>
      <Trans
        i18nKey="settings.matvaretabellen.credit"
        defaults="Food data: <site>Matvaretabellen</site>, Norwegian Food Safety Authority. Licensed under <licence>Creative Commons Attribution 4.0 (CC BY 4.0)</licence>. Adapted for SparkyFitness: fibre is added to carbohydrate."
        components={{
          site: (
            <a
              href="https://www.matvaretabellen.no"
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
        ? ` ${t('settings.matvaretabellen.release', 'Edition {{version}}.', {
            version,
          })}`
        : null}
    </>
  );
}
