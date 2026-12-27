import { useEffect } from 'react'
import client from '../api/client'
import i18n, { SUPPORTED_LANGUAGES } from '../i18n'

// After login, the per-user language from /auth/me wins over the locally
// stored one (the login screen can only use localStorage).
export default function LanguageSync() {
  useEffect(() => {
    client.get('/auth/me')
      .then(res => {
        const lang = res.data.language
        const supported = SUPPORTED_LANGUAGES.some(l => l.code === lang)
        if (supported && lang !== i18n.language) {
          i18n.changeLanguage(lang)
        }
      })
      .catch(() => {})
  }, [])

  return null
}
