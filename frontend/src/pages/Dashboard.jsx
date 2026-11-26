import { useState, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import client from '../api/client'
import MonthPicker from '../components/MonthPicker'

export default function Dashboard() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [expenses, setExpenses] = useState([])
  const [categories, setCategories] = useState([])
  const [itemQuery, setItemQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [itemResult, setItemResult] = useState(null)
  const [itemLoading, setItemLoading] = useState(false)

  const now = new Date()
  const year = parseInt(searchParams.get('year')) || now.getFullYear()
  const month = searchParams.get('month') !== null ? parseInt(searchParams.get('month')) : now.getMonth()

  useEffect(() => {
    client.get('/expenses').then(res => setExpenses(res.data))
    client.get('/categories').then(res => setCategories(res.data))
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

  const total = filtered.reduce((sum, e) => sum + parseFloat(e.total_amount), 0)

  const byCategory = {}
  filtered.forEach(e => {
    const cat = e.category_id || 'Uncategorized'
    byCategory[cat] = (byCategory[cat] || 0) + parseFloat(e.total_amount)
  })

  const categoryName = (id) => {
    if (id === 'Uncategorized') return 'Uncategorized'
    const found = categories.find(c => c.id === parseInt(id))
    return found ? found.name : 'Unknown'
  }

  const isSearching = itemQuery.trim() !== ''
  const monthLabel = new Date(year, month).toLocaleString('en-US', { month: 'long', year: 'numeric' })

  return (
    <div>
      <div style={{
        background: '#1A1A1A',
        color: '#FAFAF8',
        borderRadius: '12px',
        padding: '20px 20px 24px',
        marginBottom: '20px'
      }}>
        <div style={{ marginBottom: '12px' }}>
          <MonthPicker year={year} month={month} onChange={handleMonthChange} dark />
        </div>
        <div onClick={() => navigate(`/monthly?year=${year}&month=${month}`)} style={{ cursor: 'pointer' }}>
          <p className="mono" style={{ fontSize: '32px', fontWeight: 600 }}>
            RM {total.toFixed(2)}
          </p>
          <p style={{ fontSize: '12px', color: '#8A8780', marginTop: '8px' }}>
            {filtered.length} transaction{filtered.length !== 1 ? 's' : ''} · Tap for breakdown
          </p>
        </div>
      </div>

      {/* Item search */}
      <div style={{ marginBottom: '20px' }}>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <input
            value={itemQuery}
            onChange={e => setItemQuery(e.target.value)}
            placeholder="Search an item (e.g. milk)"
            style={{
              flex: 1,
              minWidth: 0,
              padding: '12px',
              border: '1px solid #E5E2DA',
              borderRadius: '8px',
              fontSize: '15px',
              background: '#FFFFFF',
              fontFamily: 'inherit'
            }}
          />
          {isSearching && (
            <button
              onClick={() => setItemQuery('')}
              style={{
                background: 'none',
                border: '1px solid #E5E2DA',
                borderRadius: '8px',
                padding: '10px 12px',
                fontSize: '13px',
                color: '#1A1A1A',
                cursor: 'pointer',
                whiteSpace: 'nowrap'
              }}
            >
              Clear
            </button>
          )}
        </div>
        <p style={{ fontSize: '11px', color: '#8A8780', marginTop: '6px' }}>
          Searches expenses saved with an item breakdown.
        </p>
      </div>

      {isSearching ? (
        <>
          {itemLoading && (
            <p style={{ color: '#8A8780', fontSize: '14px' }}>Searching...</p>
          )}

          {!itemLoading && itemResult && itemResult.count === 0 && (
            <p style={{ color: '#8A8780', fontSize: '14px' }}>
              No items matching "{itemResult.name}" in {monthLabel}.
            </p>
          )}

          {!itemLoading && itemResult && itemResult.count > 0 && (
            <>
              <div style={{
                background: '#FFFFFF',
                border: '1px solid #E5E2DA',
                borderRadius: '10px',
                padding: '14px 16px',
                marginBottom: '16px'
              }}>
                <p style={{ fontSize: '12px', color: '#8A8780', marginBottom: '4px' }}>
                  Spent on "{itemResult.name}" in {monthLabel}
                </p>
                <p className="mono" style={{ fontSize: '24px', fontWeight: 600, color: '#5B8A72' }}>
                  RM {itemResult.total_spent.toFixed(2)}
                </p>
                <p style={{ fontSize: '12px', color: '#8A8780', marginTop: '6px' }}>
                  {itemResult.count} purchase{itemResult.count !== 1 ? 's' : ''} · quantity {itemResult.total_quantity}
                </p>
              </div>

              {itemResult.items.map(item => (
                <div key={item.id} style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  padding: '12px 0',
                  borderBottom: '1px dashed #E5E2DA'
                }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p style={{ fontSize: '14px' }}>
                      {item.name}
                      {item.quantity !== 1 && (
                        <span style={{ color: '#8A8780', marginLeft: '6px' }}>x{item.quantity}</span>
                      )}
                    </p>
                    <p style={{ fontSize: '12px', color: '#8A8780', marginTop: '2px' }}>
                      {item.merchant || 'Unnamed'} ·{' '}
                      <span className="mono">{item.expense_date}</span>
                    </p>
                  </div>
                  <span className="mono" style={{ fontSize: '14px', fontWeight: 500, marginLeft: '8px', whiteSpace: 'nowrap' }}>
                    RM {item.total.toFixed(2)}
                  </span>
                </div>
              ))}
            </>
          )}
        </>
      ) : (
        <>
          <h2 style={{ fontSize: '14px', fontWeight: 600, marginBottom: '12px', color: '#8A8780', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            By Category
          </h2>

          {Object.entries(byCategory).length === 0 && (
            <p style={{ color: '#8A8780', fontSize: '14px' }}>No expenses logged this month.</p>
          )}

          {Object.entries(byCategory).map(([cat, amount]) => (
            <div key={cat} style={{
              display: 'flex',
              justifyContent: 'space-between',
              padding: '12px 0',
              borderBottom: '1px dashed #E5E2DA'
            }}>
              <span style={{ fontSize: '14px' }}>{categoryName(cat)}</span>
              <span className="mono" style={{ fontSize: '14px', fontWeight: 500 }}>
                RM {amount.toFixed(2)}
              </span>
            </div>
          ))}
        </>
      )}
    </div>
  )
}