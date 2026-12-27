import { useEffect } from 'react'
import client from '../api/client'

/**
 * Keeps <html data-theme> in sync with the user's saved preference.
 * "system" follows the OS colour-scheme and updates live if it changes.
 * Rendered once near the top of the app; renders nothing itself.
 */
export default function ThemeSync() {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    let pref = 'system'

    function apply() {
      const dark = pref === 'dark' || (pref === 'system' && media.matches)
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
    }

    apply() // sensible default before /auth/me answers

    client.get('/auth/me')
      .then(res => { pref = res.data.theme || 'system'; apply() })
      .catch(() => {}) // not logged in yet: system preference stands

    function onSystemChange() { apply() }
    media.addEventListener('change', onSystemChange)
    return () => media.removeEventListener('change', onSystemChange)
  }, [])

  return null
}
