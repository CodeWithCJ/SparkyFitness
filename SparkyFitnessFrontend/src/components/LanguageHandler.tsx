import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { usePreferences } from '@/contexts/PreferencesContext';

const LanguageHandler = (): null => {
  const { i18n } = useTranslation();
  const { language } = usePreferences();

  useEffect(() => {
    if (language) {
      document.documentElement.lang = language;
      i18n.changeLanguage(language);
    }
  }, [language, i18n]);

  return null;
};

export default LanguageHandler;
