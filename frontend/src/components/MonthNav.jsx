import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { monthLong } from '../utils/dates'

const pad = n => String(n).padStart(2, '0')

// Previous / next month arrows around a label. Tapping the label opens the
// browser's own month picker. `month` is 0-indexed (JavaScript convention).
export default function MonthNav({ year, month, onChange, dark = false }) {
  const inputRef = useRef(null)
  const { t } = useTranslation()

  function step(delta) {
    const d = new Date(year, month + delta, 1)
    onChange(d.getFullYear(), d.getMonth())
  }

  function openPicker() {
    const input = inputRef.current
    if (!input) return
    try {
      input.showPicker()
    } catch {
      input.focus()
    }
  }

  function handlePicked(e) {
    const [y, m] = e.target.value.split('-').map(Number)
    if (y && m) onChange(y, m - 1)
  }

  const label = monthLong(year, month)

  return (
    <div className={`month-nav${dark ? ' dark' : ''}`}>
      <button type="button" aria-label={t('monthNav.prevMonth')} onClick={() => step(-1)}>‹</button>
      <button type="button" className="month-label" onClick={openPicker}>
        {label}{dark ? ' ▾' : ''}
      </button>
      <input
        ref={inputRef}
        className="month-input"
        type="month"
        value={`${year}-${pad(month + 1)}`}
        onChange={handlePicked}
        tabIndex={-1}
        aria-hidden="true"
      />
      <button type="button" aria-label={t('monthNav.nextMonth')} onClick={() => step(1)}>›</button>
    </div>
  )
}
