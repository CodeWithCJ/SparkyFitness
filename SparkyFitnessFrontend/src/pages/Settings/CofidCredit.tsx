import { Trans, useTranslation } from 'react-i18next';

/**
 * The Open Government Licence v3.0 credit for CoFID and the carbohydrate-basis
 * note for SparkyFitness.
 */
export function CofidCredit({ version }: { version?: string }) {
  const { t } = useTranslation();

  return (
    <>
      <Trans
        i18nKey="settings.cofid.credit"
        defaults="Food data: <site>McCance and Widdowson's Composition of Foods Integrated Dataset (CoFID)</site>, Public Health England / Quadram Institute. Contains public sector information licensed under the <licence>Open Government Licence v3.0</licence>. Adapted for SparkyFitness: fibre is added to available carbohydrate."
        components={{
          site: (
            <a
              href="https://www.gov.uk/government/publications/composition-of-foods-integrated-dataset-cofid"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline font-medium"
            />
          ),
          licence: (
            <a
              href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline font-medium"
            />
          ),
        }}
      />
      {version
        ? ` ${t('settings.cofid.release', 'Edition {{version}}.', {
            version,
          })}`
        : null}
    </>
  );
}
