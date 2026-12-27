// Shared currency-conversion helpers used by every page that shows money.
// Rates come from the backend (/rates), which caches and degrades gracefully;
// per-expense rate snapshots take priority so historical values never drift.

import { useEffect, useMemo, useState } from 'react'
import client from '../api/client'

export const CURRENCIES = [
  { code: 'MYR', label: 'MYR (RM)' },
  { code: 'SGD', label: 'SGD (S$)' },
  { code: 'USD', label: 'USD ($)' },
  { code: 'EUR', label: 'EUR' },
  { code: 'GBP', label: 'GBP' },
  { code: 'JPY', label: 'JPY' },
  { code: 'CNY', label: 'CNY' },
  { code: 'THB', label: 'THB' },
  { code: 'IDR', label: 'IDR' }
]

const SYMBOLS = { MYR: 'RM', SGD: 'S$', USD: '$', EUR: '\u20ac', GBP: '\u00a3', JPY: '\u00a5', CNY: '\u5143', THB: '\u0e3f', IDR: 'Rp' }

export function symbolFor(code) {
  return SYMBOLS[(code || 'MYR').toUpperCase()] || code
}

function codeOf(value) {
  return (value || 'MYR').toUpperCase()
}

/**
 * One hook per page. Gives you:
 * - displayCurrency, rates (to display currency), stale flag
 * - valueOf(expense): amount in display currency (null if conversion unknown)
 * - converted(list): a copy of the list whose total_amount is display-currency
 *   so existing aggregation code keeps working unchanged
 */
export function useMoney(sourceExpenses) {
  const [displayCurrency, setDisplayCurrency] = useState('MYR')
  const [rates, setRates] = useState({})
  const [stale, setStale] = useState(false)

  useEffect(() => {
    client.get('/auth/me')
      .then(res => setDisplayCurrency(codeOf(res.data.currency)))
      .catch(() => {})
  }, [])

  // Fetch once per distinct foreign currency seen anywhere in the data
  const foreignCodes = useMemo(() => {
    const set = new Set()
    for (const e of sourceExpenses || []) {
      const c = codeOf(e.currency)
      if (c !== displayCurrency) set.add(c)
    }
    return [...set]
  }, [sourceExpenses, displayCurrency])

  useEffect(() => {
    if (!foreignCodes.length) return
    let cancelled = false
    client.get(`/rates?to=${encodeURIComponent(foreignCodes.join(','))}`)
      .then(res => { if (!cancelled) { setRates(res.data.rates || {}); setStale(!!res.data.stale) } })
      .catch(() => {})
    return () => { cancelled = true }
  }, [foreignCodes])

  function valueOf(expense) {
    const raw = parseFloat(expense.total_amount) || 0
    const code = codeOf(expense.currency)
    if (code === displayCurrency) return raw
    const rate = expense.rate_snapshot != null ? Number(expense.rate_snapshot) : rates[code]
    if (!rate) return null // conversion unknown; caller decides fallback
    return raw * Number(rate)
  }

  function converted(list) {
    const out = []
    for (const e of list || []) {
      const v = valueOf(e)
      if (v == null || codeOf(e.currency) === displayCurrency) {
        out.push(e)
      } else {
        // Replace the amount with the converted figure so downstream
        // aggregation (grouping, charts, totals) simply works.
        out.push({ ...e, total_amount: v.toFixed(2), currency: displayCurrency })
      }
    }
    return out
  }

  function fmt(value, digits = 2) {
    const n = typeof value === 'string' ? parseFloat(value) : value
    if (n == null || Number.isNaN(n)) return '-'
    return n.toFixed(digits)
  }

  return { displayCurrency, rates, stale, valueOf, converted, fmt, symbol: symbolFor(displayCurrency) }
}
