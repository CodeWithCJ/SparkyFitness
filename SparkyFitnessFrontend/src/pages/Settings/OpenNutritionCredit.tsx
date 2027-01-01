import { Trans, useTranslation } from 'react-i18next';

/**
 * The ODbL v1.0 / DbCL v1.0 attribution credit for OpenNutrition.
 */
export function OpenNutritionCredit({ version }: { version?: string }) {
  const { t } = useTranslation();

  return (
    <>
      <Trans
        i18nKey="settings.opennutrition.credit"
        defaults="Food data: <site>OpenNutrition</site>. Licensed under <odbl>Open Database License (ODbL v1.0)</odbl> and <dbcl>Database Contents License (DbCL v1.0)</dbcl>."
        components={{
          site: (
            <a
              href="https://www.opennutrition.app"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline font-medium"
            />
          ),
          odbl: (
            <a
              href="https://opendatacommons.org/licenses/odbl/1.0/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline font-medium"
            />
          ),
          dbcl: (
            <a
              href="https://opendatacommons.org/licenses/dbcl/1.0/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline font-medium"
            />
          ),
        }}
      />
      {version
        ? ` ${t('settings.opennutrition.release', 'Dataset {{version}}.', {
            version,
          })}`
        : null}
    </>
  );
}
