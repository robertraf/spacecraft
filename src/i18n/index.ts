/**
 * @fileoverview i18n configuration for SpaceCraft.
 *
 * Sets up i18next with browser language detection and English/Spanish
 * translations. Falls back to English when the detected language is
 * not supported.
 *
 * @module i18n
 */

import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import en from './locales/en.json';
import es from './locales/es.json';

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      es: { translation: es },
    },
    fallbackLng: 'en',
    interpolation: {
      escapeValue: false,
    },
    detection: {
      order: ['navigator', 'htmlTag'],
      caches: [],
    },
  });

const syncDocumentLanguage = () => {
  document.documentElement.lang = i18n.resolvedLanguage ?? 'en';
};
syncDocumentLanguage();
i18n.on('languageChanged', syncDocumentLanguage);

export default i18n;
