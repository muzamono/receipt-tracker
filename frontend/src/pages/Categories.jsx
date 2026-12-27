import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import client from '../api/client'

const PRESET_COLORS = [
  '#7A9CC6', '#5B8A72', '#E8A33D', '#B07BAC',
  '#C9715B', '#8C9A5B', '#6F8FA8', '#C4A24A',
  '#6FA8A0', '#B8A1C9', '#9B9580', '#C9908E'
]

const textButton = {
  border: 'none',
  background: 'none',
  minWidth: '44px',
  height: '44px',
  fontSize: '13px',
  fontWeight: 600,
  color: 'var(--ink)'
}

// Twelve preset colours plus the browser's own colour picker.
// Defined outside Categories so it keeps its state while the parent re-renders.
function ColorPicker({ value, onChange }) {
  const { t } = useTranslation()
  const isPreset = PRESET_COLORS.includes(value.toUpperCase())

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
      {PRESET_COLORS.map(color => (
        <button
          key={color}
          type="button"
          aria-label={t('categories.colourAria', { value: color })}
          aria-pressed={value.toUpperCase() === color}
          onClick={() => onChange(color)}
          style={{
            width: '36px',
            height: '36px',
            borderRadius: '50%',
            background: color,
            border: value.toUpperCase() === color ? '3px solid var(--ink)' : '3px solid var(--card)',
            boxShadow: '0 0 0 1px var(--border)'
          }}
        />
      ))}
      <label
        aria-label={t('categories.customColour')}
        style={{
          position: 'relative',
          width: '36px',
          height: '36px',
          borderRadius: '50%',
          border: !isPreset ? '3px solid var(--ink)' : '3px solid var(--card)',
          boxShadow: '0 0 0 1px var(--border)',
          background: !isPreset ? value : 'conic-gradient(#E8A33D, #C9715B, #B07BAC, #7A9CC6, #5B8A72, #E8A33D)',
          overflow: 'hidden',
          cursor: 'pointer'
        }}
      >
        <input
          type="color"
          value={value}
          onChange={e => onChange(e.target.value)}
          style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
        />
      </label>
    </div>
  )
}

export default function Categories() {
  const { t } = useTranslation()
  const [categories, setCategories] = useState([])
  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState(PRESET_COLORS[0])
  const [editingId, setEditingId] = useState(null)
  const [editName, setEditName] = useState('')
  const [editColor, setEditColor] = useState(PRESET_COLORS[0])

  function failureMessage(err) {
    const detail = err?.response?.data?.detail
    return typeof detail === 'string' && detail ? detail : t('categories.failure')
  }

  function fetchCategories() {
    client.get('/categories').then(res => setCategories(res.data))
  }

  useEffect(() => {
    fetchCategories()
  }, [])

  function handleAdd(e) {
    e.preventDefault()
    if (!newName.trim()) return
    client
      .post('/categories', { name: newName.trim(), color: newColor })
      .then(() => {
        setNewName('')
        setNewColor(PRESET_COLORS[0])
        fetchCategories()
      })
      .catch(err => alert(failureMessage(err)))
  }

  function handleDelete(category) {
    if (!window.confirm(t('categories.confirmDelete', { name: category.name }))) return
    client
      .delete(`/categories/${category.id}`)
      .then(fetchCategories)
      .catch(err => alert(failureMessage(err)))
  }

  function startEdit(category) {
    setEditingId(category.id)
    setEditName(category.name)
    setEditColor(category.color || PRESET_COLORS[0])
  }

  function handleUpdate(id) {
    if (!editName.trim()) return
    client
      .put(`/categories/${id}`, { name: editName.trim(), color: editColor })
      .then(() => {
        setEditingId(null)
        fetchCategories()
      })
      .catch(err => alert(failureMessage(err)))
  }

  return (
    <section className="panel">
      <h2 className="section-label" style={{ marginBottom: '12px' }}>{t('categories.title')}</h2>

      <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '8px' }}>
        <input
          className="field"
          aria-label={t('categories.newName')}
          placeholder={t('categories.newName')}
          value={newName}
          onChange={e => setNewName(e.target.value)}
        />
        <ColorPicker value={newColor} onChange={setNewColor} />
        <button type="submit" className="btn btn-ink" style={{ marginTop: '4px' }}>
          {t('categories.addCategory')}
        </button>
      </form>

      {categories.map(c => (
        <div key={c.id} style={{ borderTop: '1px solid var(--divider)', marginTop: '8px', paddingTop: '4px' }}>
          {editingId === c.id ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '10px 0' }}>
              <input
                className="field"
                aria-label={t('categories.categoryName')}
                value={editName}
                onChange={e => setEditName(e.target.value)}
              />
              <ColorPicker value={editColor} onChange={setEditColor} />
              <div style={{ display: 'flex', gap: '8px' }}>
                <button type="button" className="btn btn-ink" style={{ flex: 1 }} onClick={() => handleUpdate(c.id)}>
                  {t('categories.save')}
                </button>
                <button type="button" className="btn btn-outline" style={{ flex: 1 }} onClick={() => setEditingId(null)}>
                  {t('categories.cancel')}
                </button>
              </div>
            </div>
          ) : (
            <div className="list-row" style={{ minHeight: '52px' }}>
              <span className="dot" style={{ width: '14px', height: '14px', background: c.color || 'var(--faint)' }} />
              <span style={{ flex: 1, minWidth: 0, fontSize: '15px' }}>{c.name}</span>
              <button type="button" style={textButton} onClick={() => startEdit(c)}>{t('categories.edit')}</button>
              <button type="button" style={{ ...textButton, color: 'var(--danger)' }} onClick={() => handleDelete(c)}>{t('categories.delete')}</button>
            </div>
          )}
        </div>
      ))}
    </section>
  )
}
