import { Trans, useTranslation } from 'react-i18next';

/**
 * The CC BY 4.0 credit for DTU Frida and the carbohydrate-basis note.
 */
export function FridaCredit({ version }: { version?: string }) {
  const { t } = useTranslation();

  return (
    <>
      <Trans
        i18nKey="settings.frida.credit"
        defaults="Food data: <site>Frida Food Data</site>, National Food Institute, Technical University of Denmark (DTU). Licensed under <licence>Creative Commons Attribution 4.0 (CC BY 4.0)</licence>. Adapted for SparkyFitness: fibre is added to available carbohydrate."
        components={{
          site: (
            <a
              href="https://frida.fooddata.dk/"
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
        ? ` ${t('settings.frida.release', 'Version {{version}}.', {
            version,
          })}`
        : null}
    </>
  );
}
