import { useEffect, useRef } from 'react'
import { Button } from './UI.jsx'

export default function ConfirmModal({ open, title, description, confirmLabel, cancelLabel = 'Cancel', onConfirm, onClose }) {
  const dialog = useRef(null)
  const cancelButton = useRef(null)
  const previouslyFocused = useRef(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open) {
      previouslyFocused.current?.focus()
      previouslyFocused.current = null
      return undefined
    }

    if (!previouslyFocused.current && document.activeElement instanceof HTMLElement) {
      previouslyFocused.current = document.activeElement
    }
    if (cancelButton.current) cancelButton.current.focus()
    else dialog.current?.focus()

    function onKeyDown(event) {
      if (event.key === 'Escape') {
        onCloseRef.current()
        return
      }

      if (event.key !== 'Tab') return
      const dialogElement = dialog.current
      if (!dialogElement) return
      const focusableElements = [...dialogElement.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )].filter((element) => element.getClientRects().length > 0)
      if (!focusableElements.length) {
        event.preventDefault()
        dialogElement.focus()
        return
      }

      const first = focusableElements[0]
      const last = focusableElements[focusableElements.length - 1]
      if (event.shiftKey && (document.activeElement === first || !dialogElement.contains(document.activeElement))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (document.activeElement === last || !dialogElement.contains(document.activeElement))) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  if (!open) return null
  return <div className="confirm-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section ref={dialog} className="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title" aria-describedby="confirm-modal-description" tabIndex="-1">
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
