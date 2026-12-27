// Shared by the Dashboard and the Analysis page: group expenses by category,
// merchant or payment type.

import i18n from '../i18n'

export const GROUP_MODES = [
  { id: 'category', labelKey: 'group.category' },
  { id: 'merchant', labelKey: 'group.merchant' },
  { id: 'payment', labelKey: 'group.payment' }
]

const PALETTE = ['#7A9CC6', '#5B8A72', '#E8A33D', '#B07BAC', '#C9715B', '#8C9A5B', '#6F8FA8', '#C4A24A']
export const OTHER_COLOR = '#A9A69E'

// Same idea as the backend duplicate check: "Giant Bayan Baru Sdn. Bhd." and
// "Giant Bayan Baru" count as one merchant. The name shown is the first one seen.
const COMPANY_WORDS = new Set([
  'sdn', 'bhd', 'berhad', 'plt', 'enterprise', 'enterprises', 'trading',
  'ltd', 'limited', 'co', 'corp', 'inc', 'llp', 'the'
])

function merchantKey(name) {
  const tokens = (name || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean)
  const kept = tokens.filter(t => !COMPANY_WORDS.has(t))
  return (kept.length ? kept : tokens).join(' ') || 'unnamed'
}

// Returns rows sorted from largest to smallest: { key, name, color, amount, count }
export function groupExpenses(expenses, mode, categories = [], paymentTypes = []) {
  const map = new Map()

  for (const e of expenses) {
    let key
    let name
    let color = null

    if (mode === 'merchant') {
      key = merchantKey(e.merchant)
      name = e.merchant || i18n.t('common.unnamed')
    } else if (mode === 'payment') {
      const index = paymentTypes.findIndex(p => p.id === e.payment_type_id)
      key = e.payment_type_id ? `p${e.payment_type_id}` : 'none'
      name = index >= 0 ? paymentTypes[index].name : i18n.t('common.notSet')
      color = index >= 0 ? PALETTE[index % PALETTE.length] : OTHER_COLOR
    } else {
      const cat = categories.find(c => c.id === e.category_id)
      key = e.category_id ? `c${e.category_id}` : 'none'
      name = cat ? cat.name : i18n.t('common.uncategorized')
      color = cat?.color || OTHER_COLOR
    }

    const row = map.get(key) || { key, name, color, amount: 0, count: 0 }
    row.amount += parseFloat(e.total_amount)
    row.count += 1
    map.set(key, row)
  }

  const rows = [...map.values()].sort((a, b) => b.amount - a.amount)

  // Merchants have no fixed colour, so colour them by rank
  if (mode === 'merchant') {
    rows.forEach((row, i) => { row.color = PALETTE[i % PALETTE.length] })
  }
  return rows
}

// Keep the biggest `max` rows and fold the rest into one grey "Other" row
export function topWithOther(rows, max = 4) {
  if (rows.length <= max + 1) return rows
  const head = rows.slice(0, max)
  const rest = rows.slice(max)
  return [
    ...head,
    {
      key: 'other',
      name: 'Other',
      color: OTHER_COLOR,
      amount: rest.reduce((s, r) => s + r.amount, 0),
      count: rest.reduce((s, r) => s + r.count, 0)
    }
  ]
}

export function percentLabel(amount, total) {
  if (!total || amount <= 0) return '0%'
  const pct = (amount / total) * 100
  return pct < 1 ? '<1%' : `${Math.round(pct)}%`
}
