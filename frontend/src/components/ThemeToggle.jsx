import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import client from '../api/client'

const SUN = (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="4.2" />
    <path d="M12 2.5v2.3M12 19.2v2.3M4.6 4.6l1.7 1.7M17.7 17.7l1.7 1.7M2.5 12h2.3M19.2 12h2.3M4.6 19.4l1.7-1.7M17.7 6.3l1.7-1.7" />
  </svg>
)

const MOON = (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20.5 14.3A8.7 8.7 0 0 1 9.7 3.5a8.7 8.7 0 1 0 10.8 10.8z" />
  </svg>
)

/**
 * Quick light/dark switch for the header, visible on every page.
 * Flips <html data-theme> immediately, then saves the explicit choice.
 */
export default function ThemeToggle() {
  const { t } = useTranslation()
  const [dark, setDark] = useState(
    () => document.documentElement.getAttribute('data-theme') === 'dark'
  )

  // Keep in sync when ThemeSync applies a different theme (load or OS change)
  useEffect(() => {
    const obs = new MutationObserver(() => {
      setDark(document.documentElement.getAttribute('data-theme') === 'dark')
    })
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => obs.disconnect()
  }, [])

  async function toggle() {
    const next = dark ? 'light' : 'dark'
    document.documentElement.setAttribute('data-theme', next) // instant feedback
    setDark(!dark)
    try { await client.patch('/users/me', { theme: next }) } catch {}
  }

  return (
    <button type="button" className="theme-toggle" onClick={toggle}
      aria-label={t(dark ? 'app.lightMode' : 'app.darkMode')}>
      {dark ? SUN : MOON}
    </button>
  )
}
