import { BrowserRouter, Routes, Route, NavLink, useLocation, useNavigate } from 'react-router-dom'
import Dashboard from './pages/Dashboard'
import Expenses from './pages/Expenses'
import Settings from './pages/Settings'
import Analysis from './pages/Analysis'

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/expenses', label: 'Expenses' },
  { to: '/settings', label: 'Settings' }
]

function AddButton() {
  const location = useLocation()
  const navigate = useNavigate()

  // Only the Dashboard and Expenses pages get the add button
  if (location.pathname !== '/' && location.pathname !== '/expenses') return null

  function handleClick() {
    // Keep the month the person is looking at when jumping to the Expenses page
    const params = new URLSearchParams(location.pathname === '/expenses' ? location.search : '')
    params.set('add', '1')
    navigate(`/expenses?${params.toString()}`)
  }

  return (
    <button className="fab" aria-label="Add expense" onClick={handleClick}>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#E8A33D" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
    </button>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <header className="app-header">
        <h1>kira-kira</h1>
      </header>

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
            {item.label}
          </NavLink>
        ))}
      </nav>
    </BrowserRouter>
  )
}
