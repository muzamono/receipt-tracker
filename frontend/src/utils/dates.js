import i18n from '../i18n'

// Locale tag used for date formatting, following the active UI language.
export function dateLocale() {
  const base = (i18n.language || 'en').split('-')[0]
  if (base === 'ms') return 'ms-MY'
  if (base === 'zh') return 'zh-CN'
  return 'en-GB'
}

export function monthLong(year, month) {
  return new Date(year, month, 1).toLocaleString(dateLocale(), { month: 'long', year: 'numeric' })
}

export function monthShort(key) {
  const [y, m] = key.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleString(dateLocale(), { month: 'short' })
}

// "Mon, 29 Dec" style label for day groupings (ISO date in, local time)
export function dayLabel(iso) {
  const d = new Date(iso + 'T00:00:00')
  return d.toLocaleString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short' })
}

// "29 Dec" style label for compact rows
export function shortDate(iso) {
  const d = new Date(iso + 'T00:00:00')
  return d.toLocaleString(dateLocale(), { day: 'numeric', month: 'short' })
}
