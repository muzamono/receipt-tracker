import { useState, useEffect, useRef } from 'react'
import client, {
  uploadReceipt,
  extractReceipt,
  rerunExtraction,
  deleteReceipt,
  receiptImageUrl
} from '../api/client'

const inputStyle = {
  width: '100%',
  padding: '12px',
  border: '1px solid #E5E2DA',
  borderRadius: '8px',
  fontSize: '15px',
  background: '#FFFFFF',
  fontFamily: 'inherit'
}

const emptyForm = {
  merchant: '',
  expense_date: new Date().toISOString().split('T')[0],
  total_amount: '',
  currency: 'MYR',
  category_id: '',
  payment_type_id: '',
  notes: '',
  line_items: null,
  receipt_id: null
}

export default function ExpenseForm({ onSuccess, expense }) {
  const [categories, setCategories] = useState([])
  const [paymentTypes, setPaymentTypes] = useState([])
  const [form, setForm] = useState(emptyForm)
  const [photoPreview, setPhotoPreview] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [extractionConfidence, setExtractionConfidence] = useState(null)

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

    try {
      const res = await extractReceipt(file)
      const { receipt_id, extracted } = res.data
      trackNewReceipt(receipt_id)
      applyExtraction(receipt_id, extracted)
    } catch (err) {
      // Nothing was saved on the server. Only save the photo if the user confirms.
      const saveAnyway = window.confirm('Extraction failed. Save the image anyway?')
      if (saveAnyway) {
        try {
          const res = await uploadReceipt(file)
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
      const res = await uploadReceipt(file)
      trackNewReceipt(res.data.id)
      setForm(f => ({ ...f, receipt_id: res.data.id }))
    } finally {
      setUploading(false)
    }
  }

  async function handleRerunExtraction() {
    if (!form.receipt_id) return

    setExtracting(true)
    setExtractionConfidence(null)

    try {
      const res = await rerunExtraction(form.receipt_id)
      applyExtraction(res.data.receipt_id, res.data.extracted)
    } catch (err) {
      alert('Extraction failed. The saved photo was kept.')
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

    const request = expense
      ? client.put(`/expenses/${expense.id}`, payload)
      : client.post('/expenses', payload)

    request.then(() => {
      // The receipt is now linked to a saved expense, so keep it
      pendingReceiptRef.current = null
      onSuccess()
      if (!expense) {
        setForm(emptyForm)
        setPhotoPreview(null)
        setExtractionConfidence(null)
      }
    })
  }

  const busy = uploading || extracting

  return (
    <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>

      {/* Receipt scan / upload buttons */}
      <div style={{ display: 'flex', gap: '8px' }}>
        <label style={{
          flex: 1,
          display: 'block',
          padding: '12px',
          background: '#5B8A72',
          color: '#FAFAF8',
          borderRadius: '8px',
          fontSize: '14px',
          fontWeight: 600,
          textAlign: 'center',
          cursor: busy ? 'not-allowed' : 'pointer',
          opacity: busy ? 0.6 : 1
        }}>
          {extracting ? 'Extracting...' : '✦ Auto-fill from Photo'}
          <input
            type="file"
            accept="image/*,application/pdf"
            onChange={handleScanReceipt}
            disabled={busy}
            style={{ display: 'none' }}
          />
        </label>

        <label style={{
          flex: 1,
          display: 'block',
          padding: '12px',
          border: '1px dashed #E5E2DA',
          borderRadius: '8px',
          fontSize: '14px',
          color: '#8A8780',
          textAlign: 'center',
          cursor: busy ? 'not-allowed' : 'pointer',
          opacity: busy ? 0.6 : 1
        }}>
          {uploading ? 'Uploading...' : 'Attach Photo Only'}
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
        <button
          type="button"
          onClick={handleRerunExtraction}
          disabled={busy}
          style={{
            padding: '12px',
            background: 'none',
            border: '1px solid #5B8A72',
            borderRadius: '8px',
            fontSize: '14px',
            fontWeight: 600,
            color: '#5B8A72',
            cursor: busy ? 'not-allowed' : 'pointer',
            opacity: busy ? 0.6 : 1
          }}
        >
          {extracting ? 'Extracting...' : 'Re-run extraction on saved photo'}
        </button>
      )}

      {/* Extraction confidence badge */}
      {extractionConfidence && (
        <div style={{
          padding: '8px 12px',
          borderRadius: '8px',
          fontSize: '13px',
          background: extractionConfidence === 'high' ? '#EAF3EE' : extractionConfidence === 'medium' ? '#FFF8E6' : '#FDECEA',
          color: extractionConfidence === 'high' ? '#5B8A72' : extractionConfidence === 'medium' ? '#B07D2A' : '#C0392B'
        }}>
          Extraction confidence: <strong>{extractionConfidence}</strong>
          {extractionConfidence !== 'high' && ' - please review the fields below carefully.'}
        </div>
      )}

      {/* Receipt preview */}
      {photoPreview && (
        <img
          src={photoPreview}
          alt="Receipt preview"
          style={{ width: '100%', borderRadius: '8px', border: '1px solid #E5E2DA' }}
        />
      )}

      {/* Form fields */}
      <input name="merchant" placeholder="Merchant" value={form.merchant} onChange={handleChange} style={inputStyle} />
      <input name="expense_date" type="date" value={form.expense_date} onChange={handleChange} required style={inputStyle} />
      <input name="total_amount" type="number" step="0.01" placeholder="Amount" value={form.total_amount} onChange={handleChange} required style={inputStyle} />
      <select name="category_id" value={form.category_id} onChange={handleChange} required style={inputStyle}>
        <option value="">Select category</option>
        {categories.map(c => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
      <select name="payment_type_id" value={form.payment_type_id} onChange={handleChange} style={inputStyle}>
        <option value="">Select payment type (optional)</option>
        {paymentTypes.map(p => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>
      <input name="notes" placeholder="Notes (optional)" value={form.notes} onChange={handleChange} style={inputStyle} />

      {/* Item breakdown */}
      {items.length > 0 && (
        <div style={{
          border: '1px solid #E5E2DA',
          borderRadius: '8px',
          padding: '10px',
          background: '#FFFFFF',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px'
        }}>
          <span style={{ fontSize: '13px', fontWeight: 600, color: '#8A8780' }}>Items</span>

          {items.map((item, idx) => (
            <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <input
                placeholder="Item name"
                value={item.name ?? ''}
                onChange={e => updateItem(idx, 'name', e.target.value)}
                style={inputStyle}
              />
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                <input
                  type="number"
                  step="any"
                  min="0"
                  placeholder="Qty"
                  value={item.quantity ?? ''}
                  onChange={e => updateItem(idx, 'quantity', e.target.value)}
                  style={{ ...inputStyle, width: '80px', flex: 'none' }}
                />
                PCS
                <input
                  type="number"
                  step="0.01"
                  placeholder="Total amount for item"
                  value={item.total ?? ''}
                  onChange={e => updateItem(idx, 'total', e.target.value)}
                  style={{ ...inputStyle, width: 'auto', flex: 1, minWidth: 0 }}
                />
                <button
                  type="button"
                  onClick={() => removeItem(idx)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#C0392B',
                    fontSize: '13px',
                    cursor: 'pointer',
                    padding: '0 4px'
                  }}
                >
                  Remove
                </button>
              </div>
            </div>
          ))}

          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: '13px',
            color: '#8A8780',
            borderTop: '1px solid #E5E2DA',
            paddingTop: '10px'
          }}>
            <span>
              Items total: <span className="mono">{itemsSum.toFixed(2)}</span>
            </span>
            {showSetAmount && (
              <button
                type="button"
                onClick={() => setForm(f => ({ ...f, total_amount: itemsSum.toFixed(2) }))}
                style={{
                  background: 'none',
                  border: '1px solid #5B8A72',
                  borderRadius: '6px',
                  color: '#5B8A72',
                  fontSize: '12px',
                  cursor: 'pointer',
                  padding: '4px 8px'
                }}
              >
                SET AS TOTAL AMOUNT
              </button>
            )}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={addItem}
        style={{
          padding: '12px',
          background: 'none',
          border: '1px dashed #E5E2DA',
          borderRadius: '8px',
          fontSize: '14px',
          color: '#8A8780',
          cursor: 'pointer'
        }}
      >
        {items.length === 0 ? '+ Add item breakdown' : '+ Add item'}
      </button>

      <button type="submit" disabled={busy} style={{
        padding: '14px',
        background: '#5B8A72',
        color: '#FAFAF8',
        border: 'none',
        borderRadius: '8px',
        fontSize: '15px',
        fontWeight: 600,
        marginTop: '4px',
        opacity: busy ? 0.6 : 1
      }}>
        {expense ? 'Update Expense' : 'Save Expense'}
      </button>
    </form>
  )
}