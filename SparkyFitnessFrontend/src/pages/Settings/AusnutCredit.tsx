import { Trans, useTranslation } from 'react-i18next';

/**
 * The CC BY 3.0 AU credit for AUSNUT 2023 and the adaptation note.
 */
export function AusnutCredit({ version }: { version?: string }) {
  const { t } = useTranslation();

  return (
    <>
      <Trans
        i18nKey="settings.ausnut.credit"
        defaults="Food data: <site>AUSNUT</site>, Food Standards Australia New Zealand (FSANZ). Licensed under <licence>Creative Commons Attribution 3.0 Australia (CC BY 3.0 AU)</licence>. Adapted for SparkyFitness: energy converted from kJ to kcal, trans fat from mg to g, and fibre added to available carbohydrate."
        components={{
          site: (
            <a
              href="https://www.foodstandards.gov.au/science-data/food-nutrient-databases/ausnut/data-files"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline font-medium"
            />
          ),
          licence: (
            <a
              href="https://creativecommons.org/licenses/by/3.0/au/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline font-medium"
            />
          ),
        }}
      />
      {version
        ? ` ${t('settings.ausnut.release', 'Edition {{version}}.', {
            version,
          })}`
        : null}
    </>
  );
}
