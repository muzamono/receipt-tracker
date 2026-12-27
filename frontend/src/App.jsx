import { BrowserRouter, Routes, Route, NavLink, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import * as auth from './api/auth'
import Auth from './pages/Auth'
import Dashboard from './pages/Dashboard'
import Expenses from './pages/Expenses'
import Settings from './pages/Settings'
import Analysis from './pages/Analysis'
import ThemeSync from './components/ThemeSync'
import LanguageSync from './components/LanguageSync'
import ThemeToggle from './components/ThemeToggle'

const NAV_ITEMS = [
  { to: '/', labelKey: 'nav.dashboard', end: true },
  { to: '/expenses', labelKey: 'nav.expenses' },
  { to: '/settings', labelKey: 'nav.settings' }
]

function NavigateToLogin() {
  return <Navigate to="/login" replace />
}

function AddButton() {
  const location = useLocation()
  const navigate = useNavigate()
  const { t } = useTranslation()

  // Only the Dashboard and Expenses pages get the add button
  if (location.pathname !== '/' && location.pathname !== '/expenses') return null

  function handleClick() {
    // Keep the month the person is looking at when jumping to the Expenses page
    const params = new URLSearchParams(location.pathname === '/expenses' ? location.search : '')
    params.set('add', '1')
    navigate(`/expenses?${params.toString()}`)
  }

  return (
    <button className="fab" aria-label={t('app.addExpense')} onClick={handleClick}>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#E8A33D" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
    </button>
  )
}

export default function App() {
  const { t } = useTranslation()

  if (!auth.getToken()) {
    // No token yet: the only visible page is login.
    return (
      <BrowserRouter>
        <ThemeSync />
        <Routes>
          <Route path="/login" element={<Auth />} />
          <Route path="*" element={<NavigateToLogin />} />
        </Routes>
      </BrowserRouter>
    )
  }

  function handleLogout() {
    auth.clearToken()
    window.location.replace('/login')
  }

  return (
    <BrowserRouter>
      <header className="app-header">
        <div className="app-header-row">
          <h1>kira-kira</h1>
          <ThemeToggle />
          <button type="button" className="logout-btn" onClick={handleLogout}>
            {t('app.logout')}
          </button>
        </div>
      </header>

      <LanguageSync />
      <ThemeSync />
      <main className="app-main">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/expenses" element={<Expenses />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/monthly" element={<Analysis />} />
        </Routes>
      </main>

      <AddButton />

      <nav className="bottom-nav">
        {NAV_ITEMS.map(item => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => (isActive ? 'active' : '')}
          >
            {t(item.labelKey)}
          </NavLink>
        ))}
      </nav>
    </BrowserRouter>
  )
}
