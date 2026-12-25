import { useState, useEffect, useRef } from 'react'
import client, {
  uploadReceipt,
  extractReceipt,
  rerunExtraction,
  deleteReceipt,
  receiptImageUrl
} from '../api/client'

// Today's date in the phone's own time zone (toISOString would give the UTC date,
// which is yesterday in Malaysia before 8am)
function todayLocal() {
  const d = new Date()
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const emptyForm = {
  merchant: '',
  expense_date: todayLocal(),
  total_amount: '',
  currency: 'MYR',
  category_id: '',
  payment_type_id: '',
  notes: '',
  line_items: null,
  receipt_id: null
}

// Readable reason from a failed extraction request
function errorReason(err) {
  const detail = err?.response?.data?.detail
  if (typeof detail === 'string' && detail) return detail
  if (!err?.response) return 'Could not reach the backend. Check that the server is running.'
  return 'Unexpected error during extraction.'
}

// Set when the person declines the "photo already saved" prompt
class CancelledError extends Error {}

// Run an upload. If the server says these exact photo bytes are already saved
// on an expense, ask before going ahead.
async function withPhotoDuplicatePrompt(action) {
  try {
    return await action(false)
  } catch (err) {
    const detail = err?.response?.data?.detail
    if (err?.response?.status !== 409 || detail?.code !== 'duplicate_photo') throw err

    const d = detail.expense
    const where = [d.merchant || 'No merchant', d.expense_date, `RM ${d.total_amount.toFixed(2)}`]
      .filter(Boolean)
      .join(', ')
    const ok = window.confirm(`This photo is already saved on an expense:\n\n${where}\n\nUse it anyway?`)
    if (!ok) throw new CancelledError()
    return await action(true)
  }
}

export default function ExpenseForm({ onSuccess, expense }) {
  const [categories, setCategories] = useState([])
  const [paymentTypes, setPaymentTypes] = useState([])
  const [form, setForm] = useState(emptyForm)
  const [photoPreview, setPhotoPreview] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [extractionConfidence, setExtractionConfidence] = useState(null)
  const [extractionIssues, setExtractionIssues] = useState([])

  // Id of a receipt created during this form session that is not yet linked
  // to a saved expense. It is deleted if the form closes without saving.
  const pendingReceiptRef = useRef(null)

  const items = Array.isArray(form.line_items) ? form.line_items : []
  const itemsSum = items.reduce((sum, it) => sum + (parseFloat(it.total) || 0), 0)
  const amountValue = parseFloat(form.total_amount) || 0
  const showSetAmount = itemsSum > 0 && Math.abs(itemsSum - amountValue) > 0.005

  useEffect(() => {
    client.get('/categories').then(res => setCategories(res.data))
    client.get('/payment-types').then(res => setPaymentTypes(res.data))
  }, [])

  // Runs when the form closes (cancel, switching expense, leaving the page)
  useEffect(() => {
    return () => {
      const id = pendingReceiptRef.current
      if (id) deleteReceipt(id).catch(() => {})
    }
  }, [])

  useEffect(() => {
    if (expense) {
      setForm({
        merchant: expense.merchant || '',
        expense_date: expense.expense_date,
        total_amount: expense.total_amount,
        currency: expense.currency,
        category_id: expense.category_id || '',
        payment_type_id: expense.payment_type_id || '',
        notes: expense.notes || '',
        line_items: expense.line_items || null,
        receipt_id: expense.receipt_id || null
      })
      if (expense.receipt?.file_path) {
        setPhotoPreview(receiptImageUrl(expense.receipt.file_path))
      }
    }
  }, [expense])

  function handleChange(e) {
    setForm({ ...form, [e.target.name]: e.target.value })
  }

  // ---- Item breakdown editing ----

  function addItem() {
    setForm(f => ({
      ...f,
      line_items: [...(Array.isArray(f.line_items) ? f.line_items : []), { name: '', quantity: 1, total: '' }]
    }))
  }

  function updateItem(idx, field, value) {
    setForm(f => ({
      ...f,
      line_items: f.line_items.map((item, i) => (i === idx ? { ...item, [field]: value } : item))
    }))
  }

  function removeItem(idx) {
    setForm(f => {
      const next = f.line_items.filter((_, i) => i !== idx)
      return { ...f, line_items: next.length ? next : null }
    })
  }

  // ---- Receipt handling ----

  // Remember a newly created receipt; discard the previous unsaved one if the photo was replaced
  function trackNewReceipt(id) {
    const previous = pendingReceiptRef.current
    if (previous && previous !== id) deleteReceipt(previous).catch(() => {})
    pendingReceiptRef.current = id
  }

  function applyExtraction(receipt_id, extracted) {
    setForm(f => ({
      ...f,
      merchant: extracted.merchant || f.merchant,
      expense_date: extracted.date || f.expense_date,
      total_amount: extracted.total_amount ?? f.total_amount,
      currency: extracted.currency || f.currency,
      category_id: extracted.category_id || f.category_id,
      line_items: extracted.line_items?.length ? extracted.line_items : f.line_items,
      receipt_id
    }))
    setExtractionConfidence(extracted.extraction_confidence)
    setExtractionIssues(extracted.issues || [])
  }

  async function handleScanReceipt(e) {
    const input = e.target
    const file = input.files[0]
    // Reset the picker so the same photo can be selected again to retry
    input.value = ''
    if (!file) return

    setPhotoPreview(URL.createObjectURL(file))
    setExtracting(true)
    setExtractionConfidence(null)
    setExtractionIssues([])

    try {
      const res = await withPhotoDuplicatePrompt(allow => extractReceipt(file, allow))
      const { receipt_id, extracted } = res.data
      trackNewReceipt(receipt_id)
      applyExtraction(receipt_id, extracted)
    } catch (err) {
      if (err instanceof CancelledError) {
        setPhotoPreview(null)
        return
      }
      // Nothing was saved on the server. Only save the photo if the user confirms.
      const reason = errorReason(err)
      const saveAnyway = window.confirm(`Extraction failed: ${reason}\n\nSave the image anyway?`)
      if (saveAnyway) {
        try {
          const res = await uploadReceipt(file, true)
          trackNewReceipt(res.data.id)
          setForm(f => ({ ...f, receipt_id: res.data.id }))
        } catch (uploadErr) {
          setPhotoPreview(null)
          alert('Could not save the image. Please try again.')
        }
      } else {
        setPhotoPreview(null)
      }
    } finally {
      setExtracting(false)
    }
  }

  async function handlePhotoOnly(e) {
    const input = e.target
    const file = input.files[0]
    input.value = ''
    if (!file) return

    setPhotoPreview(URL.createObjectURL(file))
    setUploading(true)

    try {
      const res = await withPhotoDuplicatePrompt(allow => uploadReceipt(file, allow))
      trackNewReceipt(res.data.id)
      setForm(f => ({ ...f, receipt_id: res.data.id }))
    } catch (err) {
      setPhotoPreview(null)
      if (!(err instanceof CancelledError)) {
        const detail = err?.response?.data?.detail
        alert(typeof detail === 'string' && detail ? detail : 'Could not save the image. Please try again.')
      }
    } finally {
      setUploading(false)
    }
  }

  async function handleRerunExtraction() {
    if (!form.receipt_id) return

    setExtracting(true)
    setExtractionConfidence(null)
    setExtractionIssues([])

    try {
      const res = await rerunExtraction(form.receipt_id)
      applyExtraction(res.data.receipt_id, res.data.extracted)
    } catch (err) {
      alert(`Extraction failed: ${errorReason(err)}\n\nThe saved photo was kept.`)
    } finally {
      setExtracting(false)
    }
  }

  function handleSubmit(e) {
    e.preventDefault()

    // Clean up the item rows: skip blank rows, block half-filled ones
    const cleanedItems = []
    for (const item of items) {
      const name = (item.name || '').trim()
      const hasTotal = item.total !== '' && item.total != null
      if (!name && !hasTotal) continue

      const total = parseFloat(item.total)
      if (!name || isNaN(total)) {
        alert('Each item needs a name and a price. Fill in or remove the incomplete rows.')
        return
      }

      const parsedQty = parseFloat(item.quantity)
      const quantity = parsedQty > 0 ? parsedQty : 1
      cleanedItems.push({
        name,
        quantity,
        unit_price: Math.round((total / quantity) * 100) / 100,
        total
      })
    }

    const payload = {
      ...form,
      total_amount: parseFloat(form.total_amount),
      category_id: form.category_id ? parseInt(form.category_id) : null,
      payment_type_id: form.payment_type_id ? parseInt(form.payment_type_id) : null,
      line_items: cleanedItems.length ? cleanedItems : null
    }

    submit(payload, false)
  }

  async function submit(payload, confirmDuplicate) {
    const params = confirmDuplicate ? { confirm_duplicate: true } : undefined

    try {
      if (expense) {
        await client.put(`/expenses/${expense.id}`, payload, { params })
      } else {
        await client.post('/expenses', payload, { params })
      }
    } catch (err) {
      const detail = err?.response?.data?.detail
      if (err?.response?.status === 409 && detail?.code === 'possible_duplicate') {
        const d = detail.expense
        const ok = window.confirm(
          `A similar expense is already saved:\n\n` +
          `${d.merchant || 'No merchant'}, ${d.expense_date}, RM ${d.total_amount.toFixed(2)}\n\n` +
          `Save anyway?`
        )
        if (ok) submit(payload, true)
        return
      }
      alert(typeof detail === 'string' && detail ? detail : 'Could not save the expense.')
      return
    }

    // The receipt is now linked to a saved expense, so keep it
    pendingReceiptRef.current = null
    onSuccess()
    if (!expense) {
      setForm(emptyForm)
      setPhotoPreview(null)
      setExtractionConfidence(null)
      setExtractionIssues([])
    }
  }

  const busy = uploading || extracting

  return (
    <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>

      {/* Receipt scan / upload buttons */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '2px' }}>
        <label className="btn btn-ink" aria-disabled={busy} style={{ flex: 1, cursor: busy ? 'not-allowed' : 'pointer' }}>
          {extracting ? 'Extracting...' : 'Auto-fill from photo'}
          <input
            type="file"
            accept="image/*,application/pdf"
            onChange={handleScanReceipt}
            disabled={busy}
            style={{ display: 'none' }}
          />
        </label>

        <label className="btn btn-amber" aria-disabled={busy} style={{ flex: 1, cursor: busy ? 'not-allowed' : 'pointer' }}>
          {uploading ? 'Uploading...' : 'Attach photo only'}
          <input
            type="file"
            accept="image/*,.pdf"
            onChange={handlePhotoOnly}
            disabled={busy}
            style={{ display: 'none' }}
          />
        </label>
      </div>

      {/* Re-run extraction on the saved photo */}
      {form.receipt_id && (
        <button type="button" className="btn btn-outline" onClick={handleRerunExtraction} disabled={busy} style={{ borderColor: 'var(--ink)', fontWeight: 600 }}>
          {extracting ? 'Extracting...' : 'Re-run extraction on saved photo'}
        </button>
      )}

      {/* Extraction confidence badge, with the specific notes from extraction */}
      {extractionConfidence && (
        <div style={{
          padding: '10px 12px',
          borderRadius: '12px',
          fontSize: '13px',
          background: extractionConfidence === 'high' ? 'var(--ok-bg)' : extractionConfidence === 'medium' ? 'var(--warn-bg)' : 'var(--bad-bg)',
          color: extractionConfidence === 'high' ? 'var(--ok-text)' : extractionConfidence === 'medium' ? 'var(--warn-text)' : 'var(--danger)'
        }}>
          Extraction confidence: <strong>{extractionConfidence}</strong>
          {extractionConfidence !== 'high' && ' - please review the fields below carefully.'}
          {extractionIssues.length > 0 && (
            <ul style={{ margin: '6px 0 0', paddingLeft: '18px' }}>
              {extractionIssues.map((issue, i) => (
                <li key={i}>{issue}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Receipt preview */}
      {photoPreview && (
        <img
          src={photoPreview}
          alt="Receipt preview"
          style={{ width: '100%', maxHeight: '240px', objectFit: 'contain', borderRadius: '12px', border: '1px solid var(--border)', background: 'var(--card)' }}
        />
      )}

      {/* Form fields */}
      <input className="field" name="merchant" aria-label="Merchant" placeholder="Merchant" value={form.merchant} onChange={handleChange} />
      <div style={{ display: 'flex', gap: '8px' }}>
        <input className="field" name="expense_date" aria-label="Date" type="date" value={form.expense_date} onChange={handleChange} required style={{ flex: 1, minWidth: 0 }} />
        <input className="field mono" name="total_amount" aria-label="Amount" type="number" inputMode="decimal" step="0.01" placeholder="Amount (RM)" value={form.total_amount} onChange={handleChange} required style={{ flex: 1, minWidth: 0, textAlign: 'right' }} />
      </div>
      <select className="field" name="category_id" aria-label="Category" value={form.category_id} onChange={handleChange} required>
        <option value="">Select category</option>
        {categories.map(c => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
      <select className="field" name="payment_type_id" aria-label="Payment type" value={form.payment_type_id} onChange={handleChange}>
        <option value="">Select payment type (optional)</option>
        {paymentTypes.map(p => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>
      <input className="field" name="notes" aria-label="Notes" placeholder="Notes (optional)" value={form.notes} onChange={handleChange} />

      {/* Item breakdown */}
      {items.length > 0 && (
        <div className="detail-card" style={{ margin: 0, gap: '12px' }}>
          <span className="section-label">Items</span>

          {items.map((item, idx) => (
            <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <input
                className="field"
                aria-label="Item name"
                placeholder="Item name"
                value={item.name ?? ''}
                onChange={e => updateItem(idx, 'name', e.target.value)}
              />
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                <input
                  className="field"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  aria-label="Quantity"
                  placeholder="Qty"
                  value={item.quantity ?? ''}
                  onChange={e => updateItem(idx, 'quantity', e.target.value)}
                  style={{ width: '80px', flex: 'none' }}
                />
                <input
                  className="field mono"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  aria-label="Line total"
                  placeholder="Line total"
                  value={item.total ?? ''}
                  onChange={e => updateItem(idx, 'total', e.target.value)}
                  style={{ flex: 1, minWidth: 0, textAlign: 'right' }}
                />
                <button
                  type="button"
                  onClick={() => removeItem(idx)}
                  style={{ border: 'none', background: 'none', color: 'var(--danger)', fontSize: '13px', height: '44px', padding: '0 6px' }}
                >
                  Remove
                </button>
              </div>
            </div>
          ))}

          <div className="detail-total" style={{ alignItems: 'center' }}>
            <span>
              Items total: <span className="mono" style={{ color: 'var(--ink)', fontWeight: 600 }}>{itemsSum.toFixed(2)}</span>
            </span>
            {showSetAmount && (
              <button
                type="button"
                onClick={() => setForm(f => ({ ...f, total_amount: itemsSum.toFixed(2) }))}
                style={{ border: '1px solid var(--ink)', borderRadius: '8px', background: 'none', color: 'var(--ink)', fontSize: '12px', fontWeight: 600, height: '36px', padding: '0 10px' }}
              >
                Set amount to this
              </button>
            )}
          </div>
        </div>
      )}

      <button type="button" className="btn btn-dashed" onClick={addItem}>
        {items.length === 0 ? '+ Add item breakdown' : '+ Add item'}
      </button>

      <button type="submit" disabled={busy} className="btn btn-ink btn-save" style={{ marginTop: '6px' }}>
        {expense ? 'Update expense' : 'Save expense'}
      </button>
    </form>
  )
}
