import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import * as auth from '../api/auth'

export default function Auth() {
  const { t } = useTranslation()
  const [mode, setMode] = useState('login') // 'login' or 'register'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      if (mode === 'register') {
        await auth.register(email.trim(), password)
      } else {
        await auth.login(email.trim(), password)
      }
      // Reload the app root so routing reflects the new token.
      window.location.replace('/')
    } catch (err) {
      const detail = err?.response?.data?.detail || t('auth.genericError')
      setError(typeof detail === 'string' ? detail : JSON.stringify(detail))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <h2 className="auth-title">{mode === 'login' ? t('auth.welcomeBack') : t('auth.createAccount')}</h2>

        {error && <div className="auth-error">{error}</div>}

        <form onSubmit={handleSubmit} noValidate>
          <input
            className="field auth-field"
            type="email"
            placeholder={t('auth.email')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
          />
          <input
            className="field auth-field"
            type="password"
            placeholder={mode === 'register' ? t('auth.passwordMin') : t('auth.password')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            minLength={8}
            required
          />
          <button className="btn btn-amber auth-submit" type="submit" disabled={busy}>
            {busy ? t('auth.pleaseWait') : mode === 'login' ? t('auth.logIn') : t('auth.signUp')}
          </button>
        </form>

        <button
          className="auth-switch"
          type="button"
          onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError('') }}
        >
          {mode === 'login' ? t('auth.toSignUp') : t('auth.toLogin')}
        </button>
      </div>
    </div>
  )
}
