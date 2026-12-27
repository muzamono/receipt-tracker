// Fullscreen image viewer for receipts.
// iOS Quick Look (long press) cannot be triggered from a web page, so this
// mimics it: tap the small preview to open this overlay, then pinch to zoom,
// drag to pan, double-tap to toggle zoom, and tap outside or the x button to
// dismiss.

import { useEffect, useRef, useState } from 'react'

export default function ImageZoomViewer({ src, open, onClose, label }) {
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })

  useEffect(() => {
    if (open) {
      setScale(1)
      setOffset({ x: 0, y: 0 })
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const touchRef = useRef({ mode: null, dist: 0, baseScale: 1, startX: 0, startY: 0, baseX: 0, baseY: 0 })
  const lastTapRef = useRef(0)
  const mouseRef = useRef({ down: false, startX: 0, startY: 0, baseX: 0, baseY: 0 })

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

  function touchDistance(t) {
    const dx = t[0].clientX - t[1].clientX
    const dy = t[0].clientY - t[1].clientY
    return Math.sqrt(dx * dx + dy * dy)
  }

  function onTouchStart(e) {
    const t = e.touches
    if (t.length === 2) {
      touchRef.current.mode = 'pinch'
      touchRef.current.dist = touchDistance(t)
      touchRef.current.baseScale = scale
      return
    }
    if (t.length !== 1) return
    // Double-tap toggles between 1x and 2.5x, like the native viewer
    const now = Date.now()
    if (now - lastTapRef.current < 300) {
      const nextScale = scale > 1 ? 1 : 2.5
      setScale(nextScale)
      if (nextScale === 1) setOffset({ x: 0, y: 0 })
      touchRef.current.mode = null
      lastTapRef.current = now
      return
    }
    lastTapRef.current = now
    touchRef.current.mode = 'pan'
    touchRef.current.startX = t[0].clientX
    touchRef.current.startY = t[0].clientY
    touchRef.current.baseX = offset.x
    touchRef.current.baseY = offset.y
  }

  function onTouchMove(e) {
    const t = e.touches
    const s = touchRef.current
    if (s.mode === 'pinch' && t.length === 2) {
      const factor = touchDistance(t) / (s.dist || 1)
      setScale(clamp(s.baseScale * factor, 1, 6))
    } else if (s.mode === 'pan' && t.length === 1 && scale > 1) {
      setOffset({
        x: s.baseX + (t[0].clientX - s.startX),
        y: s.baseY + (t[0].clientY - s.startY),
      })
    }
  }

  function onTouchEnd(e) {
    if (e.touches.length === 0) touchRef.current.mode = null
  }

  function onWheel(e) {
    e.preventDefault()
    setScale(prev => clamp(prev * (e.deltaY > 0 ? 0.9 : 1.1), 1, 6))
  }

  function onMouseDown(e) {
    if (scale <= 1) return
    mouseRef.current = { down: true, startX: e.clientX, startY: e.clientY, baseX: offset.x, baseY: offset.y }
    e.preventDefault()
  }

  function onMouseMove(e) {
    const m = mouseRef.current
    if (!m.down) return
    setOffset({ x: m.baseX + (e.clientX - m.startX), y: m.baseY + (e.clientY - m.startY) })
  }

  function onMouseUp() { mouseRef.current.down = false }

  if (!open) return null

  return (
    <div role="dialog" aria-modal="true" aria-label={label}
         onClick={onClose}
         style={{ position: 'fixed', inset: 0, zIndex: 1200, background: 'rgba(0,0,0,0.92)', display: 'flex', alignItems: 'center', justifyContent: 'center', touchAction: 'none' }}>
      <img
        src={src}
        alt={label}
        onClick={e => e.stopPropagation()}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onWheel={onWheel}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        style={{
          maxWidth: '100%',
          maxHeight: '100%',
          objectFit: 'contain',
          transform: `scale(${scale}) translate(${offset.x / scale}px, ${offset.y / scale}px)`,
          cursor: scale > 1 ? 'grab' : 'zoom-in',
        }}
      />
      <button type="button" aria-label={label}
              onClick={e => { e.stopPropagation(); onClose() }}
              style={{ position: 'absolute', top: 'calc(16px + env(safe-area-inset-top))', right: '20px', width: '40px', height: '40px', borderRadius: '20px', border: '1px solid rgba(255,255,255,0.4)', background: 'rgba(0,0,0,0.45)', color: '#fff', fontSize: '20px', lineHeight: '1', cursor: 'pointer' }}>
        ×
      </button>
    </div>
  )
}
