import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import ImageZoomViewer from './ImageZoomViewer'
import i18n from '../i18n'
import { CURRENCIES } from '../utils/money'
import client, {
  uploadReceipt,
  extractReceipt,
  rerunExtraction,
  deleteReceipt,
  receiptImageUrl
} from '../api/client'

// Today's date in the phone's own time zone (toISOString would give the UTC date,
// which is yesterday in Malaysia before 8am)
// Browsers other than Safari cannot decode HEIC images, so the raw preview
// shows up broken on Chrome/Edge/Firefox. Convert to JPEG for display only;
// uploads still send the original file because the server converts HEIC to
// JPEG before storing it.
async function previewUrlFor(file) {
  const isHeic = (file.type || '').includes('heic') || /\.heic$/i.test(file.name || '')
  if (!isHeic) return URL.createObjectURL(file)
  try {
    // heic-to's export is named heicTo (not convert); passing the wrong name
    // made every conversion silently fail and fall through to the raw URL.
    const { heicTo } = await import('heic-to')
    const blob = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.92 })
    return URL.createObjectURL(blob)
  } catch {
    // Conversion failed (e.g. no network for the WASM module): fall back to
    // the raw object URL. Safari will render it natively anyway.
    return URL.createObjectURL(file)
  }
}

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

// Set when the person declines the "photo already saved" prompt
class CancelledError extends Error {}

// Readable reason from a failed extraction request
function errorReason(err) {
  const detail = err?.response?.data?.detail
  if (typeof detail === 'string' && detail) return detail
  if (!err?.response) return i18n.t('form.backendUnreachable')
  return i18n.t('form.extractError')
}

// Run an upload. If the server says these exact photo bytes are already saved
// on an expense, ask before going ahead.
async function withPhotoDuplicatePrompt(action) {
  try {
    return await action(false)
  } catch (err) {
    const detail = err?.response?.data?.detail
    if (err?.response?.status !== 409 || detail?.code !== 'duplicate_photo') throw err

    const d = detail.expense
    const where = [d.merchant || i18n.t('form.noMerchant'), d.expense_date, i18n.t('form.rmAmount', { amount: d.total_amount.toFixed(2) })]
      .filter(Boolean)
      .join(', ')
    const ok = window.confirm(i18n.t('form.duplicatePhotoPrompt', { where }))
    if (!ok) throw new CancelledError()
    return await action(true)
  }
}

export default function ExpenseForm({ onSuccess, expense }) {
  const { t } = useTranslation()
  const [categories, setCategories] = useState([])
  const [paymentTypes, setPaymentTypes] = useState([])
  const [form, setForm] = useState(emptyForm)
  const [photoPreview, setPhotoPreview] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [extractionConfidence, setExtractionConfidence] = useState(null)
  const [extractionIssues, setExtractionIssues] = useState([])

  // Fullscreen zoom viewer for the receipt preview (mimics iOS long-press Quick Look)
  const [viewerOpen, setViewerOpen] = useState(false)

  // Preview of the last committed photo (committed = extracted or attached). Restored when a
  // staged pick is discarded or an action fails, so the preview never goes blank while a receipt photo exists.
  const [committedPreview, setCommittedPreview] = useState(null)

  // Photo chosen by the user but not yet processed. Nothing runs until one
  // of the action buttons below is pressed (iPhone's picker can otherwise
  // start processing on a mistaken tap).
  const [stagedFile, setStagedFile] = useState(null)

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
        const url = receiptImageUrl(expense.receipt.file_path)
        setPhotoPreview(url)
        setCommittedPreview(url)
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

  async function handlePicked(e) {
    const file = e.target.files[0]
    // Reset the input so re-picking the same photo fires onChange again
    e.target.value = ''
    if (!file) return
    setStagedFile(file)
    setPhotoPreview(await previewUrlFor(file))
  }

  function discardStaged() {
    setStagedFile(null)
    // Show the last committed photo again (null if there is none)
    setPhotoPreview(committedPreview)
  }

  async function handleScanReceipt() {
    const file = stagedFile
    if (!file) return
    setStagedFile(null)

    setExtracting(true)
    setExtractionConfidence(null)
    setExtractionIssues([])

    try {
      const res = await withPhotoDuplicatePrompt(allow => extractReceipt(file, allow))
      const { receipt_id, extracted } = res.data
      trackNewReceipt(receipt_id)
      applyExtraction(receipt_id, extracted)
      setCommittedPreview(photoPreview)
    } catch (err) {
      if (err instanceof CancelledError) {
        setPhotoPreview(committedPreview)
        return
      }
      // Nothing was saved on the server. Only save the photo if the user confirms.
      const reason = errorReason(err)
      const saveAnyway = window.confirm(t('form.extractionFailedPrompt', { reason }))
      if (saveAnyway) {
        try {
          const res = await uploadReceipt(file, true)
          trackNewReceipt(res.data.id)
          setForm(f => ({ ...f, receipt_id: res.data.id }))
          setCommittedPreview(photoPreview)
        } catch (uploadErr) {
          setPhotoPreview(committedPreview)
          alert(t('form.imageSaveFailed'))
        }
      } else {
        setPhotoPreview(committedPreview)
      }
    } finally {
      setExtracting(false)
    }
  }

  async function handlePhotoOnly() {
    const file = stagedFile
    if (!file) return
    setStagedFile(null)

    setPhotoPreview(await previewUrlFor(file))
    setUploading(true)

    try {
      const res = await withPhotoDuplicatePrompt(allow => uploadReceipt(file, allow))
      trackNewReceipt(res.data.id)
      setForm(f => ({ ...f, receipt_id: res.data.id }))
      setCommittedPreview(photoPreview)
    } catch (err) {
      setPhotoPreview(committedPreview)
      if (!(err instanceof CancelledError)) {
        const detail = err?.response?.data?.detail
        alert(typeof detail === 'string' && detail ? detail : t('form.imageSaveFailed'))
      }
    } finally {
      setUploading(false)
    }
  }

  async function handleRerunExtraction() {
    // A freshly picked photo is shown in the preview but not committed yet.
    // Extract from it, otherwise rerun would act on the older receipt whose
    // photo no longer matches what the user sees (returning stale values).
    if (stagedFile) {
      await handleScanReceipt()
      return
    }

    if (!form.receipt_id) return

    setExtracting(true)
    setExtractionConfidence(null)
    setExtractionIssues([])

    try {
      const res = await rerunExtraction(form.receipt_id)
      applyExtraction(res.data.receipt_id, res.data.extracted)
    } catch (err) {
      alert(t('form.rerunFailedPrompt', { reason: errorReason(err) }))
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
        alert(t('form.itemValidation'))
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
        const where = `${d.merchant || t('form.noMerchant')}, ${d.expense_date}, ${t('form.rmAmount', { amount: d.total_amount.toFixed(2) })}`
        const ok = window.confirm(t('form.duplicateExpensePrompt', { where }))
        if (ok) submit(payload, true)
        return
      }
      alert(typeof detail === 'string' && detail ? detail : t('form.saveFailed'))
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

      {/* Pick a photo, then choose what to do with it (staged confirmation) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '2px' }}>
        <label className="btn btn-ink" aria-disabled={busy} style={{ cursor: busy ? 'not-allowed' : 'pointer' }}>
          {t('form.choosePhoto')}
          <input
            type="file"
            accept="image/*,application/pdf"
            onChange={handlePicked}
            disabled={busy}
            style={{ display: 'none' }}
          />
        </label>

        {stagedFile && (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-ink" disabled={busy} onClick={handleScanReceipt} style={{ flex: 1 }}>
              {extracting ? t('form.extracting') : t('form.autoFill')}
            </button>
            <button type="button" className="btn btn-amber" disabled={busy} onClick={handlePhotoOnly} style={{ flex: 1 }}>
              {uploading ? t('form.uploading') : t('form.attachOnly')}
            </button>
            <button type="button" className="btn btn-outline" onClick={discardStaged}>
              {t('form.discard')}
            </button>
          </div>
        )}
      </div>

      {/* Re-run extraction on the saved photo */}
      {form.receipt_id && (
        <button type="button" className="btn btn-outline" onClick={handleRerunExtraction} disabled={busy} style={{ borderColor: 'var(--ink)', fontWeight: 600 }}>
          {extracting ? t('form.extracting') : t('form.rerun')}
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
          {t('form.confidence')}<strong>{extractionConfidence}</strong>
          {extractionConfidence !== 'high' && t('form.reviewNote')}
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
        <div>
          <img
            src={photoPreview}
            alt={t('expenses.receiptPhoto')}
            onClick={() => setViewerOpen(true)}
            style={{ width: '100%', maxHeight: '240px', objectFit: 'contain', borderRadius: '12px', border: '1px solid var(--border)', background: 'var(--card)', cursor: 'zoom-in' }}
          />
          <div style={{ margin: '6px 0 0', fontSize: '12px', color: 'var(--muted)' }}>
            {t('form.zoomHint')}
          </div>
        </div>
      )}

      <ImageZoomViewer src={photoPreview || ''} open={viewerOpen} onClose={() => setViewerOpen(false)} label={t('form.receiptViewerLabel')} />

      {/* Form fields */}
      <input className="field" name="merchant" aria-label={t('form.merchant')} placeholder={t('form.merchant')} value={form.merchant} onChange={handleChange} />
      <div style={{ display: 'flex', gap: '8px' }}>
        <input className="field" name="expense_date" aria-label={t('form.date')} type="date" value={form.expense_date} onChange={handleChange} required style={{ flex: 1, minWidth: 0 }} />
        <input className="field mono" name="total_amount" aria-label={t('form.amount')} type="number" inputMode="decimal" step="0.01" placeholder={t('form.amount')} value={form.total_amount} onChange={handleChange} required style={{ flex: 1, minWidth: 0, textAlign: 'right' }} />
        <select className="field" name="currency" aria-label={t('form.currency')} value={form.currency || 'MYR'} onChange={handleChange} style={{ width: '96px', fontFamily: "'IBM Plex Mono', monospace", fontSize: '13px' }}>
          {CURRENCIES.map(c => (
            <option key={c.code} value={c.code}>{c.label}</option>
          ))}
        </select>
      </div>
      <select className="field" name="category_id" aria-label={t('form.selectCategory')} value={form.category_id} onChange={handleChange} required>
        <option value="">{t('form.selectCategory')}</option>
        {categories.map(c => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
      <select className="field" name="payment_type_id" aria-label={t('form.selectPaymentType')} value={form.payment_type_id} onChange={handleChange}>
        <option value="">{t('form.selectPaymentType')}</option>
        {paymentTypes.map(p => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>
      <input className="field" name="notes" aria-label={t('form.notesOptional')} placeholder={t('form.notesOptional')} value={form.notes} onChange={handleChange} />

      {/* Item breakdown */}
      {items.length > 0 && (
        <div className="detail-card" style={{ margin: 0, gap: '12px' }}>
          <span className="section-label">{t('form.items')}</span>

          {items.map((item, idx) => (
            <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <input
                className="field"
                aria-label={t('form.itemName')}
                placeholder={t('form.itemName')}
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
                  aria-label={t('form.qty')}
                  placeholder={t('form.qty')}
                  value={item.quantity ?? ''}
                  onChange={e => updateItem(idx, 'quantity', e.target.value)}
                  style={{ width: '80px', flex: 'none' }}
                />
                <input
                  className="field mono"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  aria-label={t('form.lineTotal')}
                  placeholder={t('form.lineTotal')}
                  value={item.total ?? ''}
                  onChange={e => updateItem(idx, 'total', e.target.value)}
                  style={{ flex: 1, minWidth: 0, textAlign: 'right' }}
                />
                <button
                  type="button"
                  onClick={() => removeItem(idx)}
                  style={{ border: 'none', background: 'none', color: 'var(--danger)', fontSize: '13px', height: '44px', padding: '0 6px' }}
                >
                  {t('form.remove')}
                </button>
              </div>
            </div>
          ))}

          <div className="detail-total" style={{ alignItems: 'center' }}>
            <span>
              {t('form.itemsTotalLabel')}<span className="mono" style={{ color: 'var(--ink)', fontWeight: 600 }}>{itemsSum.toFixed(2)}</span>
            </span>
            {showSetAmount && (
              <button
                type="button"
                onClick={() => setForm(f => ({ ...f, total_amount: itemsSum.toFixed(2) }))}
                style={{ border: '1px solid var(--ink)', borderRadius: '8px', background: 'none', color: 'var(--ink)', fontSize: '12px', fontWeight: 600, height: '36px', padding: '0 10px' }}
              >
                {t('form.setAmount')}
              </button>
            )}
          </div>
        </div>
      )}

      <button type="button" className="btn btn-dashed" onClick={addItem}>
        {items.length === 0 ? t('form.addBreakdown') : t('form.addItem')}
      </button>

      <button type="submit" disabled={busy} className="btn btn-ink btn-save" style={{ marginTop: '6px' }}>
        {expense ? t('form.updateExpense') : t('form.saveExpense')}
      </button>
    </form>
  )
}
