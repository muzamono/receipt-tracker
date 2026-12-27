import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import client from '../api/client'

const textButton = {
  border: 'none',
  background: 'none',
  minWidth: '44px',
  height: '44px',
  fontSize: '13px',
  fontWeight: 600,
  color: 'var(--ink)'
}

export default function PaymentTypes() {
  const { t } = useTranslation()
  const [paymentTypes, setPaymentTypes] = useState([])
  const [newName, setNewName] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [editName, setEditName] = useState('')

  function failureMessage(err) {
    const detail = err?.response?.data?.detail
    return typeof detail === 'string' && detail ? detail : t('paymentTypes.failure')
  }

  function fetchPaymentTypes() {
    client.get('/payment-types').then(res => setPaymentTypes(res.data))
  }

  useEffect(() => {
    fetchPaymentTypes()
  }, [])

  function handleAdd(e) {
    e.preventDefault()
    if (!newName.trim()) return
    client
      .post('/payment-types', { name: newName.trim() })
      .then(() => {
        setNewName('')
        fetchPaymentTypes()
      })
      .catch(err => alert(failureMessage(err)))
  }

  function handleDelete(paymentType) {
    if (!window.confirm(t('paymentTypes.confirmDelete', { name: paymentType.name }))) return
    client
      .delete(`/payment-types/${paymentType.id}`)
      .then(fetchPaymentTypes)
      .catch(err => alert(failureMessage(err)))
  }

  function startEdit(paymentType) {
    setEditingId(paymentType.id)
    setEditName(paymentType.name)
  }

  function handleUpdate(id) {
    if (!editName.trim()) return
    client
      .put(`/payment-types/${id}`, { name: editName.trim() })
      .then(() => {
        setEditingId(null)
        fetchPaymentTypes()
      })
      .catch(err => alert(failureMessage(err)))
  }

  return (
    <section className="panel">
      <h2 className="section-label" style={{ marginBottom: '12px' }}>{t('paymentTypes.title')}</h2>

      <form onSubmit={handleAdd} style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
        <input
          className="field"
          aria-label={t('paymentTypes.newName')}
          placeholder={t('paymentTypes.newName')}
          value={newName}
          onChange={e => setNewName(e.target.value)}
          style={{ flex: 1, minWidth: 0 }}
        />
        <button type="submit" className="btn btn-ink" style={{ flex: 'none' }}>{t('paymentTypes.add')}</button>
      </form>

      {paymentTypes.map(pt => (
        <div key={pt.id} style={{ borderTop: '1px solid var(--divider)', marginTop: '8px', paddingTop: '4px' }}>
          {editingId === pt.id ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', minHeight: '52px' }}>
              <input
                className="field"
                aria-label={t('paymentTypes.typeName')}
                value={editName}
                onChange={e => setEditName(e.target.value)}
                style={{ flex: 1, minWidth: 0, height: '44px' }}
              />
              <button type="button" style={textButton} onClick={() => handleUpdate(pt.id)}>{t('paymentTypes.save')}</button>
              <button type="button" style={{ ...textButton, color: 'var(--muted)', fontWeight: 500 }} onClick={() => setEditingId(null)}>{t('paymentTypes.cancel')}</button>
            </div>
          ) : (
            <div className="list-row" style={{ minHeight: '52px' }}>
              <span style={{ flex: 1, minWidth: 0, fontSize: '15px' }}>{pt.name}</span>
              <button type="button" style={textButton} onClick={() => startEdit(pt)}>{t('paymentTypes.edit')}</button>
              <button type="button" style={{ ...textButton, color: 'var(--danger)' }} onClick={() => handleDelete(pt)}>{t('paymentTypes.delete')}</button>
            </div>
          )}
        </div>
      ))}
    </section>
  )
}
