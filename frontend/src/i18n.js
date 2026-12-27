import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import en from './locales/en.json'
import ms from './locales/ms.json'
import zh from './locales/zh.json'

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'ms', label: 'Melayu' },
  { code: 'zh', label: '中文' }
]

// The login screen has no server round-trip, so the chosen language is kept
// in localStorage and applied before React renders. After login, LanguageSync
// overrides it with the per-user value from /auth/me.
const STORAGE_KEY = 'kira-lang'

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: { en: { translation: en }, ms: { translation: ms }, zh: { translation: zh } },
    supportedLanguages: ['en', 'ms', 'zh'],
    fallbackLng: 'en',
    interpolation: { escapeValue: false }, // React already escapes by default
    detection: {
      order: ['localStorage'],
      lookupLocalStorage: STORAGE_KEY,
      caches: []
    }
  })

i18n.on('languageChanged', lang => {
  localStorage.setItem(STORAGE_KEY, lang)
})

export function setLanguage(lang) {
  return i18n.changeLanguage(lang)
}

export default i18n
