import { useState, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import client from '../api/client'
import MonthNav from '../components/MonthNav'
import { useMoney } from '../utils/money'
import { monthLong, shortDate } from '../utils/dates'
import { GROUP_MODES, groupExpenses, topWithOther, percentLabel } from '../../src/utils/grouping'

// Convert the backend item-search total into display currency when every
// item shares one foreign currency; falls back to the raw figure otherwise.
function convertItemTotal(itemResult, money) {
  if (!itemResult || !itemResult.items || !itemResult.items.length) return 0
  const firstCode = (itemResult.items[0].currency || 'MYR').toUpperCase()
  const allSame = itemResult.items.every(i => (i.currency || 'MYR').toUpperCase() === firstCode)
  if (!allSame || firstCode === money.displayCurrency) return itemResult.total_spent || 0
  const rate = money.rates[firstCode]
  if (!rate) return itemResult.total_spent || 0
  return (itemResult.total_spent || 0) * Number(rate)
}

const FALLBACK_COLOR = '#A9A69E'

export default function Dashboard() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { t } = useTranslation()
  const [expenses, setExpenses] = useState([])
  const [categories, setCategories] = useState([])
  const [itemQuery, setItemQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [paymentTypes, setPaymentTypes] = useState([])
  const [groupMode, setGroupMode] = useState('category')
  const [itemResult, setItemResult] = useState(null)
  const [itemLoading, setItemLoading] = useState(false)

  // Display-currency conversion shared by all money shown on this page
  const money = useMoney(expenses)

  const now = new Date()
  const year = parseInt(searchParams.get('year')) || now.getFullYear()
  const month = searchParams.get('month') !== null ? parseInt(searchParams.get('month')) : now.getMonth()

  useEffect(() => {
    client.get('/expenses').then(res => setExpenses(res.data))
    client.get('/categories').then(res => setCategories(res.data))
    client.get('/payment-types').then(res => setPaymentTypes(res.data))
  }, [])

  // Wait briefly after typing stops before searching
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(itemQuery.trim()), 300)
    return () => clearTimeout(timer)
  }, [itemQuery])

  // Search items for the selected month
  useEffect(() => {
    if (!debouncedQuery) {
      setItemResult(null)
      return
    }

    let cancelled = false
    setItemLoading(true)

    client
      .get('/items', { params: { name: debouncedQuery, year, month } })
      .then(res => { if (!cancelled) setItemResult(res.data) })
      .catch(() => { if (!cancelled) setItemResult(null) })
      .finally(() => { if (!cancelled) setItemLoading(false) })

    return () => { cancelled = true }
  }, [debouncedQuery, year, month])

  function handleMonthChange(newYear, newMonth) {
    setSearchParams({ year: newYear, month: newMonth })
  }

  const filtered = expenses.filter(e => {
    const d = new Date(e.expense_date)
    return d.getMonth() === month && d.getFullYear() === year
  })

  const filteredConverted = money.converted(filtered)
  const total = filteredConverted.reduce((sum, e) => sum + (parseFloat(e.total_amount) || 0), 0)

  // Rows for the list, and a shorter version (top 4 plus "Other") for the bar and legend
  const groupRows = groupExpenses(filteredConverted, groupMode, categories, paymentTypes)
  const barRows = topWithOther(groupRows, 4)

  // Latest three expenses of the month
  const recent = [...filtered]
    .sort((a, b) => (b.expense_date.localeCompare(a.expense_date)) || (b.id - a.id))
    .slice(0, 3)

  function categoryOf(expense) {
    return categories.find(c => c.id === expense.category_id)
  }

  const isSearching = itemQuery.trim() !== ''
  const monthLabel = monthLong(year, month)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <section className="hero-card">
        <MonthNav year={year} month={month} onChange={handleMonthChange} dark />

        <div>
          <div className="hero-label">{t('hero.spentThisMonth')}</div>
          <div className="hero-amount mono">{money.symbol} {total.toFixed(2)}</div>
        </div>

        {total > 0 && (
          <>
            <div className="hero-bar" aria-hidden="true">
              {barRows.map(row => (
                <div key={row.key} style={{ flex: row.amount, background: row.color }} />
              ))}
            </div>
            <div className="legend">
              {barRows.map(row => (
                <span key={row.key}>
                  <span className="dot" style={{ background: row.color }} />
                  {row.name} <b>{percentLabel(row.amount, total)}</b>
                </span>
              ))}
            </div>
          </>
        )}

        <div className="hero-foot">
          <span>{t('hero.transactions', { count: filtered.length })}</span>
          <button
            type="button"
            className="link"
            onClick={() => navigate(`/monthly?year=${year}&month=${month}`)}
            style={{ border: 'none', background: 'none', font: 'inherit', padding: 0 }}
          >
            {t('hero.analysisLink')}
          </button>
        </div>
      </section>

      {/* Item search */}
      <div>
        <label className="field-search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#6B6862" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            aria-label={t('search.ariaLabel')}
            value={itemQuery}
            onChange={e => setItemQuery(e.target.value)}
            placeholder={t('search.placeholder')}
          />
          {isSearching && (
            <button
              type="button"
              onClick={() => setItemQuery('')}
              aria-label={t('search.clearAria')}
              style={{ border: 'none', background: 'none', fontSize: '20px', color: 'var(--muted)', width: '32px', height: '32px' }}
            >
              ×
            </button>
          )}
        </label>
        <p className="muted" style={{ fontSize: '11px', marginTop: '6px', padding: '0 4px' }}>
          {t('search.hint')}
        </p>
      </div>

      {isSearching ? (
        <section>
          {itemLoading && <p className="muted" style={{ fontSize: '14px' }}>{t('search.searching')}</p>}

          {!itemLoading && itemResult && itemResult.count === 0 && (
            <p className="muted" style={{ fontSize: '14px' }}>
              {t('search.noItems', { name: itemResult.name, month: monthLabel })}
            </p>
          )}

          {!itemLoading && itemResult && itemResult.count > 0 && (
            <>
              <div className="mini-card" style={{ marginBottom: '12px' }}>
                <p className="muted" style={{ fontSize: '12px', marginBottom: '4px' }}>
                  {t('search.spentOnItem', { name: itemResult.name, month: monthLabel })}
                </p>
                <p className="mono" style={{ fontSize: '26px', fontWeight: 600 }}>
                  {money.symbol} {convertItemTotal(itemResult, money).toFixed(2)}
                </p>
                <p className="muted" style={{ fontSize: '12px', marginTop: '6px' }}>
                  {t('search.purchases', { count: itemResult.count, qty: itemResult.total_quantity })}
                </p>
              </div>

              {itemResult.items.map(item => (
                <div key={item.id} className="list-row" style={{ minHeight: '56px', borderBottom: '1px solid var(--divider)' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: '15px', fontWeight: 500 }}>
                      {item.name}
                      {item.quantity !== 1 && <span className="muted" style={{ marginLeft: '6px', fontWeight: 400 }}>x{item.quantity}</span>}
                    </div>
                    <div className="muted" style={{ fontSize: '12px' }}>
                      {item.merchant || t('common.unnamed')} · {shortDate(item.expense_date)}
                    </div>
                  </div>
                  <span className="mono" style={{ fontSize: '15px', fontWeight: 500 }}>
                    {item.total.toFixed(2)}
                  </span>
                </div>
              ))}
            </>
          )}
        </section>
      ) : (
        <>
          <section>
            <div className="seg" role="tablist" aria-label={t('search.groupAria')} style={{ marginBottom: '8px' }}>
              {GROUP_MODES.map(m => (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={groupMode === m.id}
                  className={groupMode === m.id ? 'active' : ''}
                  onClick={() => setGroupMode(m.id)}
                >
                  {t(m.labelKey)}
                </button>
              ))}
            </div>

            {groupRows.length === 0 && (
              <p className="muted" style={{ fontSize: '14px', padding: '12px 0' }}>{t('dashboard.noExpensesThisMonth')}</p>
            )}

            {groupRows.map(row => (
              <div key={row.key} className="list-row" style={{ padding: '12px 0', borderBottom: '1px dashed var(--border)' }}>
                <span className="dot" style={{ background: row.color }} />
                <span style={{ flex: 1, minWidth: 0, fontSize: '15px' }}>
                  {row.name}
                  {groupMode !== 'category' && (
                    <span className="muted" style={{ fontSize: '12px', marginLeft: '8px' }}>
                      {row.count}×
                    </span>
                  )}
                </span>
                <span className="mono" style={{ textAlign: 'right', fontSize: '15px', fontWeight: 500 }}>
                  {money.symbol} {row.amount.toFixed(2)}
                </span>
              </div>
            ))}
          </section>

          {recent.length > 0 && (
            <section>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                <h2 className="section-label">{t('dashboard.recent')}</h2>
                <button
                  type="button"
                  onClick={() => navigate(`/expenses?year=${year}&month=${month}`)}
                  style={{ border: 'none', background: 'none', fontSize: '13px', fontWeight: 500, color: 'var(--ink)', padding: '8px 0' }}
                >
                  {t('dashboard.seeAll')}
                </button>
              </div>

              {recent.map(e => {
                const category = categoryOf(e)
                return (
                  <div key={e.id} className="list-row" style={{ minHeight: '56px', borderBottom: '1px solid var(--divider)' }}>
                    <span className="dot" style={{ background: category?.color || FALLBACK_COLOR }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '15px', fontWeight: 500 }}>{e.merchant || t('common.unnamed')}</div>
                      <div className="muted" style={{ fontSize: '12px' }}>
                        {category?.name || t('common.uncategorized')} · {shortDate(e.expense_date)}
                      </div>
                    </div>
                    <span className="mono" style={{ fontSize: '15px', fontWeight: 500 }}>
                      {parseFloat(e.total_amount).toFixed(2)}
                    </span>
                  </div>
                )
              })}
            </section>
          )}
        </>
      )}
    </div>
  )
}
