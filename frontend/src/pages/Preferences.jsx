import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import client from '../api/client'
import { CURRENCIES } from '../utils/money'
import i18n, { SUPPORTED_LANGUAGES } from '../i18n'

// Lets the user pick the currency all money is converted to and displayed in.
export default function Preferences() {
  const { t } = useTranslation()
  const [currency, setCurrency] = useState('MYR')
  const [theme, setTheme] = useState('system')
  const [language, setLanguage] = useState('en')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null) // { ok, text } | null

  useEffect(() => {
    client.get('/auth/me')
      .then(res => {
        setCurrency((res.data.currency || 'MYR').toUpperCase())
        setTheme(res.data.theme || 'system')
        setLanguage(res.data.language || 'en')
      })
      .catch(() => {})
  }, [])

  async function handleSave(field, next) {
    setSaving(true)
    setMessage(null)
    try {
      await client.patch('/users/me', { [field]: next })
      if (field === 'currency') {
        setCurrency(next.toUpperCase())
        setMessage({ ok: true, text: t('prefs.currencySaved', { code: next.toUpperCase() }) })
      } else if (field === 'theme') {
        setTheme(next)
        // Apply immediately so the change is visible without a reload.
        // "system" resolves through the OS colour scheme.
        const dark = next === 'dark' || (next === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
        document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
        setMessage({ ok: true, text: t('prefs.themeSaved', { value: themeName(next) }) })
      } else if (field === 'language') {
        setLanguage(next)
        // Switch the UI right away; LanguageSync will confirm on next login.
        i18n.changeLanguage(next)
        setMessage({ ok: true, text: t('prefs.languageSaved') })
      }
    } catch (err) {
      const detail = err?.response?.data?.detail
      setMessage({ ok: false, text: typeof detail === 'string' ? detail : t('prefs.saveFailed') })
    } finally {
      setSaving(false)
    }
  }

  function themeName(value) {
    return value === 'light' ? t('prefs.themeLight')
      : value === 'dark' ? t('prefs.themeDark')
      : t('prefs.themeSystem')
  }

  return (
    <section className="panel">
      <h2 className="section-label" style={{ marginBottom: '12px' }}>{t('prefs.title')}</h2>

      <label style={{ display: 'block', fontSize: '13px', color: 'var(--muted)', marginBottom: '6px' }}>
        {t('prefs.displayCurrencyLabel')}
      </label>
      <select
        className="field"
        aria-label={t('prefs.currencyAria')}
        value={currency}
        disabled={saving}
        onChange={e => handleSave('currency', e.target.value)}
      >
        {CURRENCIES.map(c => (
          <option key={c.code} value={c.code}>{c.label}</option>
        ))}
      </select>

      <label style={{ display: 'block', fontSize: '13px', color: 'var(--muted)', margin: '18px 0 6px' }}>
        {t('prefs.theme')}
      </label>
      <select
        className="field"
        aria-label={t('prefs.themeAria')}
        value={theme}
        disabled={saving}
        onChange={e => handleSave('theme', e.target.value)}
      >
        <option value="system">{t('prefs.themeSystem')}</option>
        <option value="light">{t('prefs.themeLight')}</option>
        <option value="dark">{t('prefs.themeDark')}</option>
      </select>

      <label style={{ display: 'block', fontSize: '13px', color: 'var(--muted)', margin: '18px 0 6px' }}>
        {t('prefs.language')}
      </label>
      <select
        className="field"
        aria-label={t('prefs.languageAria')}
        value={language}
        disabled={saving}
        onChange={e => handleSave('language', e.target.value)}
      >
        {SUPPORTED_LANGUAGES.map(l => (
          <option key={l.code} value={l.code}>{l.label}</option>
        ))}
      </select>

      {message && (
        <div style={{ marginTop: '10px', fontSize: '13px', color: message.ok ? 'var(--ok-text)' : 'var(--danger)' }}>
          {message.text}
        </div>
      )}
    </section>
  )
}
