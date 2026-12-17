import { useEffect, useRef } from 'react'
import { Button } from './UI.jsx'

export default function ConfirmModal({ open, title, description, confirmLabel, cancelLabel = 'Cancel', onConfirm, onClose }) {
  const cancelButton = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    cancelButton.current?.focus()
    function onKeyDown(event) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null
  return <div className="confirm-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title" aria-describedby="confirm-modal-description">
      <div className="confirm-decoration" aria-hidden="true">✳</div>
      <span className="eyebrow">A MOMENT TO MAKE IT OFFICIAL</span>
      <h2 id="confirm-modal-title">{title}</h2>
      <p id="confirm-modal-description">{description}</p>
      <div className="confirm-actions">
        <button ref={cancelButton} type="button" className="button button-secondary" onClick={onClose}>{cancelLabel}</button>
        <Button type="button" onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </section>
  </div>
}
