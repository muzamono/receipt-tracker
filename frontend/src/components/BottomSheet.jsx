import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

// A panel that slides up from the bottom. The close button or Escape closes it.
// The dim area is not tappable, so a stray tap cannot throw away a half-filled form.
// The page behind it does not scroll while it is open.
export default function BottomSheet({ title, onClose, children }) {
  const { t } = useTranslation()
  useEffect(() => {
    function handleKey(e) {
      if (e.key === 'Escape') onClose()
    }
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', handleKey)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', handleKey)
    }
  }, [onClose])

  return (
    <>
      <div className="sheet-backdrop" />
      <section className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-grip" />
        <div className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="sheet-close" aria-label={t('app.close')} onClick={onClose}>×</button>
        </div>
        <div className="sheet-body">{children}</div>
      </section>
    </>
  )
}
