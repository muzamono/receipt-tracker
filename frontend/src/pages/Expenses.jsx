import { useState, useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import client, { receiptImageUrl, baseURL } from '../api/client'
import ExpenseForm from '../components/ExpenseForm'
import MonthNav from '../components/MonthNav'
import { useMoney } from '../utils/money'
import { dayLabel } from '../utils/dates'
import BottomSheet from '../components/BottomSheet'

const FALLBACK_COLOR = '#A9A69E'
const DAYS_PER_PAGE = 7

export default function Expenses() {
  const [searchParams, setSearchParams] = useSearchParams()
  const { t } = useTranslation()
  const [expenses, setExpenses] = useState([])
  const [categories, setCategories] = useState([])
  const [paymentTypes, setPaymentTypes] = useState([])
  const [sheet, setSheet] = useState(null) // null | 'add' | 'edit'
  const [editingExpense, setEditingExpense] = useState(null)
  const [expandedId, setExpandedId] = useState(null)
  const [categoryFilter, setCategoryFilter] = useState(null)
  const [visibleDays, setVisibleDays] = useState(DAYS_PER_PAGE)
  const [menuOpen, setMenuOpen] = useState(false)
  // Convert foreign amounts to the user's display currency (shared hook).
  const money = useMoney(expenses)
  function fetchExpenses() {
    client.get('/expenses').then(res => setExpenses(res.data))
  }

  useEffect(() => {
    fetchExpenses()
    client.get('/categories').then(res => setCategories(res.data))
    client.get('/payment-types').then(res => setPaymentTypes(res.data))
  }, [])


  function formatMoney(value, digits = 2) {
    return money.fmt(value, digits)
  }

  // The add button in the app shell links here with ?add=1
  useEffect(() => {
    if (searchParams.get('add')) {
      setEditingExpense(null)
      setSheet('add')
      const next = new URLSearchParams(searchParams)
      next.delete('add')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams, setSearchParams])

  const now = new Date()
  const year = searchParams.get('year') ? parseInt(searchParams.get('year')) : now.getFullYear()
  const month = searchParams.get('month') !== null ? parseInt(searchParams.get('month')) : now.getMonth()

  function handleMonthChange(newYear, newMonth) {
    setSearchParams({ year: newYear, month: newMonth })
    setExpandedId(null)
    setVisibleDays(DAYS_PER_PAGE)
  }

  function handleDelete(expense) {
    const label = expense.merchant || t('common.unnamed')
    const amount = `${expense.currency} ${parseFloat(expense.total_amount).toFixed(2)}`
    const confirmed = window.confirm(t('expenses.confirmDelete', { label, amount }))
    if (!confirmed) return
    client.delete(`/expenses/${expense.id}`).then(() => {
      setExpandedId(null)
      fetchExpenses()
    })
  }

  function closeSheet() {
    setSheet(null)
    setEditingExpense(null)
  }

  function handleDone() {
    closeSheet()
    fetchExpenses()
  }

  function startEdit(expense) {
    setEditingExpense(expense)
    setSheet('edit')
  }

  const categoryById = id => categories.find(c => c.id === id)
  const paymentTypeById = id => paymentTypes.find(p => p.id === id)

  const monthExpenses = useMemo(
    () => expenses.filter(e => {
      const d = new Date(e.expense_date)
      return d.getMonth() === month && d.getFullYear() === year
    }),
    [expenses, month, year]
  )

  const shown = categoryFilter
    ? monthExpenses.filter(e => e.category_id === categoryFilter)
    : monthExpenses

  const shownTotal = shown.reduce((sum, e) => {
    const v = money.valueOf(e)
    return sum + (v !== null ? v : parseFloat(e.total_amount) || 0)
  }, 0)

  // Newest day first, then group by day
  const days = useMemo(() => {
    const sorted = [...shown].sort(
      (a, b) => b.expense_date.localeCompare(a.expense_date) || b.id - a.id
    )
    const groups = []
    for (const e of sorted) {
      const last = groups[groups.length - 1]
      const value = money.valueOf(e) ?? (parseFloat(e.total_amount) || 0)
      if (last && last.date === e.expense_date) {
        last.items.push(e)
        last.total += value
      } else {
        groups.push({ date: e.expense_date, total: value, items: [e] })
      }
    }
    return groups
  }, [shown, money.rates, money.displayCurrency])

  const shownDays = days.slice(0, visibleDays)

  const csvBase = `${baseURL}/expenses/export/csv`

  return (
    <div>
      {/* Month, and the export menu */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', position: 'relative' }}>
        <div style={{ flex: 1 }}>
          <MonthNav year={year} month={month} onChange={handleMonthChange} />
        </div>
        <button
          type="button"
          aria-label={t('expenses.moreOptions')}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(o => !o)}
          style={{
            width: '44px', height: '44px', border: '1px solid var(--border)', borderRadius: '12px',
            background: 'var(--card)', display: 'flex', alignItems: 'center', justifyContent: 'center'
          }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="var(--ink)" aria-hidden="true">
            <circle cx="12" cy="5" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="12" cy="19" r="1.8" />
          </svg>
        </button>
        {menuOpen && (
          <div
            onClick={() => setMenuOpen(false)}
            style={{ position: 'fixed', top: 0, bottom: 0, left: 0, right: 0, zIndex: 11 }}
          />
        )}
        {menuOpen && (
          <div className="menu" onClick={() => setMenuOpen(false)}>
            <a href={`${csvBase}?year=${year}&month=${month}`}>{t('expenses.exportThisMonth')}</a>
            <a href={csvBase}>{t('expenses.exportAll')}</a>
          </div>
        )}
      </div>

      <div className="muted" style={{ marginTop: '10px', fontSize: '13px' }}>
        {t('expenses.expensesCount', { count: shown.length })} ·{' '}
        <span className="mono" style={{ color: 'var(--ink)', fontWeight: 500 }}>{money.symbol} {shownTotal.toFixed(2)}</span>
      </div>

      {/* Category chips */}
      {categories.length > 0 && (
        <div className="chip-row" style={{ marginTop: '10px' }}>
          <button
            type="button"
            className={`chip${categoryFilter === null ? ' active' : ''}`}
            onClick={() => { setCategoryFilter(null); setVisibleDays(DAYS_PER_PAGE) }}
          >
            {t('expenses.all')}
          </button>
          {categories.map(c => (
            <button
              key={c.id}
              type="button"
              className={`chip${categoryFilter === c.id ? ' active' : ''}`}
              onClick={() => { setCategoryFilter(categoryFilter === c.id ? null : c.id); setVisibleDays(DAYS_PER_PAGE) }}
            >
              <span className="dot" style={{ background: c.color || FALLBACK_COLOR }} />
              {c.name}
            </button>
          ))}
        </div>
      )}

      {days.length === 0 && (
        <p className="muted" style={{ fontSize: '14px', padding: '24px 4px' }}>{t('expenses.noExpensesToShow')}</p>
      )}

      {shownDays.map(day => (
        <section key={day.date} className="day-card">
          <div className="day-head section-label">
            <span>{dayLabel(day.date)}</span>
            <span className="mono" style={{ letterSpacing: 0 }}>{money.symbol} {day.total.toFixed(2)}</span>
          </div>

          {day.items.map(e => {
            const category = categoryById(e.category_id)
            const paymentType = paymentTypeById(e.payment_type_id)
            const lineItems = Array.isArray(e.line_items) ? e.line_items : []
            const isOpen = expandedId === e.id
            const subtitle = [category?.name, paymentType?.name, lineItems.length ? t('expenses.itemsN', { count: lineItems.length }) : null]
              .filter(Boolean)
              .join(' · ')

            return (
              <div key={e.id}>
                <button
                  type="button"
                  className={`expense-row${isOpen ? ' open' : ''}`}
                  aria-expanded={isOpen}
                  onClick={() => setExpandedId(isOpen ? null : e.id)}
                >
                  <span className="dot" style={{ background: category?.color || FALLBACK_COLOR }} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span className="title" style={{ display: 'block' }}>{e.merchant || t('common.unnamed')}</span>
                    <span className="sub" style={{ display: 'block' }}>{subtitle || t('expenses.noCategory')}</span>
                  </span>
                  <span style={{ textAlign: 'right' }}>
                    <span className="mono amount" style={{ display: 'block', fontSize: '15px', fontWeight: 500 }}>
                      {formatMoney(money.valueOf(e) ?? (parseFloat(e.total_amount) || 0))}
                    </span>
                    {(e.currency || 'MYR').toUpperCase() !== money.displayCurrency && (
                      <span className="mono" style={{ display: 'block', fontSize: '11px', color: 'var(--faint)' }}>
                        {e.currency.toUpperCase()} {parseFloat(e.total_amount).toFixed(2)}
                      </span>
                    )}
                  </span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={isOpen ? 'var(--ink)' : 'var(--faint)'} strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d={isOpen ? 'M6 9l6 6 6-6' : 'M9 6l6 6-6 6'} />
                  </svg>
                </button>

                {isOpen && (
                  <div className="detail-card">
                    {lineItems.map((item, idx) => {
                      const qty = item.quantity ?? 1
                      const total = item.total ?? (item.unit_price ? qty * item.unit_price : null)
                      return (
                        <div key={idx} className="detail-item">
                          <span>
                            {item.name}
                            {qty !== 1 && <span className="muted"> ×{qty}</span>}
                          </span>
                          <span className="mono">{total != null ? parseFloat(total).toFixed(2) : '-'}</span>
                        </div>
                      )
                    })}

                    {lineItems.length > 0 && (
                      <div className="detail-total">
                        <span>{t('expenses.itemsTotal')}</span>
                        <span className="mono" style={{ color: 'var(--ink)', fontWeight: 600 }}>
                          {lineItems.reduce((s, it) => s + (parseFloat(it.total) || 0), 0).toFixed(2)}
                        </span>
                      </div>
                    )}

                    {e.notes && (
                      <div className="muted" style={{ fontSize: '13px' }}>{t('expenses.notesLabel')}{e.notes}</div>
                    )}

                    {e.receipt?.file_path && (
                      <a
                        href={receiptImageUrl(e.receipt.file_path)}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ display: 'flex', alignItems: 'center', gap: '12px', color: 'inherit', textDecoration: 'none' }}
                      >
                        <img
                          src={receiptImageUrl(e.receipt.file_path)}
                          alt={t('expenses.receiptPhoto')}
                          onError={ev => { ev.target.style.display = 'none' }}
                          style={{ width: '48px', height: '48px', objectFit: 'cover', borderRadius: '8px', border: '1px solid var(--border)' }}
                        />
                        <span>
                          <span style={{ display: 'block', fontSize: '14px', fontWeight: 500 }}>{t('expenses.receiptPhoto')}</span>
                          <span className="muted" style={{ display: 'block', fontSize: '12px' }}>{t('expenses.tapToView')}</span>
                        </span>
                      </a>
                    )}

                    <div className="detail-actions">
                      <button type="button" style={{ borderColor: 'var(--ink)' }} onClick={() => startEdit(e)}>{t('expenses.edit')}</button>
                      <button type="button" style={{ color: 'var(--danger)' }} onClick={() => handleDelete(e)}>{t('expenses.delete')}</button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </section>
      ))}

      {days.length > visibleDays && (
        <button
          type="button"
          className="btn btn-outline"
          style={{ margin: '16px auto 0', width: '280px' }}
          onClick={() => setVisibleDays(v => v + DAYS_PER_PAGE)}
        >
          {t('expenses.showEarlierDays')}
        </button>
      )}

      {sheet && (
        <BottomSheet title={sheet === 'edit' ? t('expenses.editExpense') : t('expenses.addExpense')} onClose={closeSheet}>
          <ExpenseForm
            key={editingExpense ? editingExpense.id : 'new'}
            onSuccess={handleDone}
            expense={editingExpense}
          />
        </BottomSheet>
      )}
    </div>
  )
}
