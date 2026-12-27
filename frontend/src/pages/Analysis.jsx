import { useState, useEffect, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Cell,
  PieChart, Pie
} from 'recharts'
import client from '../api/client'
import { useMoney } from '../utils/money'
import { monthLong, monthShort } from '../utils/dates'
import { GROUP_MODES, groupExpenses, percentLabel, OTHER_COLOR } from '../utils/grouping'

const pad = n => String(n).padStart(2, '0')
const keyOf = (y, m) => `${y}-${pad(m + 1)}` // m is 0-indexed

const PRESET_IDS = ['6', '12', 'year', 'custom']
const PRESET_KEYS = {
  '6': 'analysis.preset6',
  '12': 'analysis.preset12',
  year: 'analysis.presetYear',
  custom: 'analysis.presetCustom'
}

// Every month key from `from` to `to` inclusive, as 'YYYY-MM'
function monthsBetween(from, to) {
  const [fy, fm] = from.split('-').map(Number)
  const [ty, tm] = to.split('-').map(Number)
  const out = []
  let y = fy
  let m = fm - 1
  while (y < ty || (y === ty && m <= tm - 1)) {
    out.push(keyOf(y, m))
    m += 1
    if (m > 11) { m = 0; y += 1 }
  }
  return out
}

function monthName(key, long = true) {
  const [y, m] = key.split('-').map(Number)
  return long ? monthLong(y, m - 1) : monthShort(key)
}

function previousKey(key) {
  const [y, m] = key.split('-').map(Number)
  const d = new Date(y, m - 2, 1)
  return keyOf(d.getFullYear(), d.getMonth())
}

export default function Analysis() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { t } = useTranslation()
  const [expenses, setExpenses] = useState([])
  const [categories, setCategories] = useState([])
  const [paymentTypes, setPaymentTypes] = useState([])

  // Convert all amounts to the user's display currency before any aggregation
  const money = useMoney(expenses)
  const allExpenses = money.converted(expenses)

  const now = new Date()
  const currentKey = keyOf(now.getFullYear(), now.getMonth())

  const paramMonth = searchParams.get('year') && searchParams.get('month') !== null
    ? keyOf(parseInt(searchParams.get('year')), parseInt(searchParams.get('month')))
    : null

  const [preset, setPreset] = useState('6')
  const [customFrom, setCustomFrom] = useState(keyOf(now.getFullYear(), 0))
  const [customTo, setCustomTo] = useState(currentKey)
  const [split, setSplit] = useState(false) // stack bars by category
  const [groupMode, setGroupMode] = useState('category')
  const [selectedKey, setSelectedKey] = useState(paramMonth)

  useEffect(() => {
    client.get('/expenses').then(res => setExpenses(res.data))
    client.get('/categories').then(res => setCategories(res.data))
    client.get('/payment-types').then(res => setPaymentTypes(res.data))
  }, [])

  // The month range shown in the bar chart
  const months = useMemo(() => {
    const end = paramMonth && paramMonth > currentKey ? paramMonth : currentKey
    if (preset === 'custom') {
      const [from, to] = customFrom <= customTo ? [customFrom, customTo] : [customTo, customFrom]
      return monthsBetween(from, to)
    }
    if (preset === 'year') return monthsBetween(keyOf(now.getFullYear(), 0), currentKey)
    const count = preset === '12' ? 12 : 6
    const [ey, em] = end.split('-').map(Number)
    const start = new Date(ey, em - count, 1)
    return monthsBetween(keyOf(start.getFullYear(), start.getMonth()), end)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, customFrom, customTo, paramMonth, currentKey])

  const byMonth = useMemo(() => {
    const map = {}
    for (const e of allExpenses) {
      const key = e.expense_date.slice(0, 7)
      ;(map[key] = map[key] || []).push(e)
    }
    return map
  }, [allExpenses])

  const monthTotal = key => (byMonth[key] || []).reduce((s, e) => s + parseFloat(e.total_amount), 0)

  // Categories that appear in the range, biggest first (used for stacked bars)
  const stackSeries = useMemo(() => {
    const inRange = months.flatMap(k => byMonth[k] || [])
    return groupExpenses(inRange, 'category', categories, paymentTypes)
  }, [months, byMonth, categories, paymentTypes])

  const chartData = months.map(key => {
    const row = { key, label: monthName(key, false), total: monthTotal(key) }
    const groups = groupExpenses(byMonth[key] || [], 'category', categories, paymentTypes)
    for (const g of groups) row[g.key] = g.amount
    return row
  })

  const selected = months.includes(selectedKey) ? selectedKey : months[months.length - 1]
  const selectedExpenses = byMonth[selected] || []
  const selectedTotal = monthTotal(selected)
  const previousTotal = monthTotal(previousKey(selected))
  const delta = selectedTotal - previousTotal
  const rows = groupExpenses(selectedExpenses, groupMode, categories, paymentTypes)

  const rangeTotal = months.reduce((s, k) => s + monthTotal(k), 0)
  const average = months.length ? rangeTotal / months.length : 0
  const highestKey = months.reduce((best, k) => (monthTotal(k) > monthTotal(best) ? k : best), months[0])

  const [selYear, selMonth] = selected.split('-').map(Number)
  const longRange = months.length > 12

  // recharts v3 passes tooltip state (activeIndex/activeLabel), not activePayload
  function handleBarClick(state) {
    const idx = state?.activeTooltipIndex ?? state?.activeIndex
    let key = null
    if (idx != null && chartData[idx]) {
      key = chartData[idx].key
    } else if (state?.activeLabel) {
      key = chartData.find(d => d.label === state.activeLabel)?.key ?? null
    }
    if (key) setSelectedKey(key)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <button
          type="button"
          onClick={() => navigate('/')}
          style={{ border: 'none', background: 'none', fontSize: '14px', fontWeight: 500, color: 'var(--muted)', height: '44px', padding: '0 4px' }}
        >
          {t('analysis.backToDashboard')}
        </button>
        <h2 style={{ fontSize: '18px', fontWeight: 600 }}>{t('analysis.title')}</h2>
        <span style={{ width: '88px' }} />
      </div>

      {/* Range */}
      <div className="chip-row" role="tablist" aria-label={t('analysis.rangeAria')}>
        {PRESET_IDS.map(id => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={preset === id}
            className={`chip${preset === id ? ' active' : ''}`}
            onClick={() => setPreset(id)}
          >
            {t(PRESET_KEYS[id])}
          </button>
        ))}
      </div>

      {preset === 'custom' && (
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <input className="field" type="month" aria-label={t('analysis.fromMonth')} value={customFrom} max={customTo}
            onChange={e => e.target.value && setCustomFrom(e.target.value)} />
          <span className="muted">{t('analysis.toWord')}</span>
          <input className="field" type="month" aria-label={t('analysis.toMonth')} value={customTo} min={customFrom}
            onChange={e => e.target.value && setCustomTo(e.target.value)} />
        </div>
      )}

      {/* Summary */}
      <div className="stat-row">
        <div className="stat">
          <div className="label">{t('analysis.averagePerMonth')}</div>
          <div className="value mono">{money.symbol} {average.toFixed(0)}</div>
        </div>
        <div className="stat">
          <div className="label">{t('analysis.highestMonth')}</div>
          <div className="value mono">{money.symbol} {monthTotal(highestKey).toFixed(0)}</div>
          <div className="muted" style={{ fontSize: '12px' }}>{monthName(highestKey)}</div>
        </div>
      </div>

      {/* Monthly bars */}
      <section className="panel">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
          <h3 className="section-label">{t('analysis.spendingPerMonth')}</h3>
          <button
            type="button"
            onClick={() => setSplit(s => !s)}
            style={{
              height: '36px', padding: '0 12px', borderRadius: '999px', fontSize: '12px', fontWeight: 600,
              border: '1px solid var(--border)', background: split ? 'var(--ink)' : 'var(--card)',
              color: split ? 'var(--on-ink)' : 'var(--ink)'
            }}
          >
            {t('analysis.splitByCategory')}
          </button>
        </div>

        <div style={{ width: '100%', height: 220 }}>
          <ResponsiveContainer>
            <BarChart data={chartData} onClick={handleBarClick} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--divider)" strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11, fill: '#6B6862' }}
                interval={longRange ? 'preserveStartEnd' : 0}
                minTickGap={8}
              />
              <YAxis
                width={36}
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11, fill: '#6B6862' }}
                tickFormatter={v => (v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : v)}
              />
              {split ? (
                stackSeries.map((series, i) => (
                  <Bar
                    key={series.key}
                    dataKey={series.key}
                    stackId="month"
                    fill={series.color || OTHER_COLOR}
                    radius={i === stackSeries.length - 1 ? [4, 4, 0, 0] : 0}
                    cursor="pointer"
                  >
                    {chartData.map(d => (
                      <Cell key={d.key} fillOpacity={d.key === selected ? 1 : 0.45} />
                    ))}
                  </Bar>
                ))
              ) : (
                <Bar dataKey="total" radius={[6, 6, 0, 0]} cursor="pointer">
                  {chartData.map(d => (
                    <Cell key={d.key} fill={d.key === selected ? '#E8A33D' : 'var(--ink)'} />
                  ))}
                </Bar>
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>

        {split && (
          <div className="legend" style={{ marginTop: '8px', color: 'var(--muted)' }}>
            {stackSeries.map(series => (
              <span key={series.key}>
                <span className="dot" style={{ background: series.color || OTHER_COLOR }} />
                {series.name}
              </span>
            ))}
          </div>
        )}
        <p className="muted" style={{ fontSize: '12px', marginTop: '8px' }}>{t('analysis.tapBarHint')}</p>
      </section>

      {/* Selected month */}
      <section className="panel">
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
          <div>
            <h3 className="section-label">{monthName(selected)}</h3>
            <div className="mono" style={{ fontSize: '28px', fontWeight: 600, marginTop: '2px' }}>
              {money.symbol} {selectedTotal.toFixed(2)}
            </div>
            {previousTotal > 0 ? (
              <div style={{ fontSize: '13px', marginTop: '2px', color: delta > 0 ? 'var(--danger)' : 'var(--ok-text)' }}>
                {delta > 0 ? '\u25b2' : '\u25bc'} {money.symbol} {t('analysis.vsPrevious', {
                  delta: Math.abs(delta).toFixed(2),
                  pct: Math.abs((delta / previousTotal) * 100).toFixed(0),
                  prev: monthName(previousKey(selected), false)
                })}
              </div>
            ) : (
              <div className="muted" style={{ fontSize: '13px', marginTop: '2px' }}>{t('analysis.noCompare')}</div>
            )}
          </div>
          <button
            type="button"
            onClick={() => navigate(`/expenses?year=${selYear}&month=${selMonth - 1}`)}
            style={{ border: 'none', background: 'none', fontSize: '13px', fontWeight: 600, color: 'var(--ink)', height: '44px', whiteSpace: 'nowrap' }}
          >
            {t('analysis.viewAll')}
          </button>
        </div>

        <div className="seg" role="tablist" aria-label={t('search.groupAria')} style={{ margin: '14px 0 6px' }}>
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

        {rows.length === 0 ? (
          <p className="muted" style={{ fontSize: '14px', padding: '16px 0' }}>{t('analysis.noExpensesInMonth', { month: monthName(selected) })}</p>
        ) : (
          <>
            <div style={{ width: '100%', height: 200 }}>
              <ResponsiveContainer>
                <PieChart>
                  <Pie
                    data={rows}
                    dataKey="amount"
                    nameKey="name"
                    innerRadius={55}
                    outerRadius={85}
                    paddingAngle={1}
                    stroke="none"
                    animationDuration={250}
                  >
                    {rows.map(r => <Cell key={r.key} fill={r.color} />)}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
            </div>

            {rows.map(row => (
              <div key={row.key} className="list-row" style={{ padding: '10px 0', borderTop: '1px solid var(--divider)' }}>
                <span className="dot" style={{ background: row.color }} />
                <span style={{ flex: 1, minWidth: 0, fontSize: '14px' }}>{row.name}</span>
                <span className="muted" style={{ fontSize: '13px' }}>{percentLabel(row.amount, selectedTotal)}</span>
                <span className="mono" style={{ minWidth: '92px', textAlign: 'right', fontSize: '14px', fontWeight: 500 }}>
                  {money.symbol} {row.amount.toFixed(2)}
                </span>
              </div>
            ))}
          </>
        )}
      </section>
    </div>
  )
}
