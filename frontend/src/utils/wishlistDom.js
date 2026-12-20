export function revealWishlistEditor(panel, itemNameInput, scheduleFrame = globalThis.requestAnimationFrame) {
  if (!panel) return
  panel.scrollIntoView({ behavior: 'smooth', block: 'center' })
  const focusInput = () => itemNameInput?.focus({ preventScroll: true })
  if (typeof scheduleFrame === 'function') scheduleFrame(focusInput)
  else focusInput()
}

export function scrollWishlistIntoView(section, scheduleFrame = globalThis.requestAnimationFrame) {
  if (!section) return
  const scroll = () => section.scrollIntoView({ behavior: 'smooth', block: 'start' })
  if (typeof scheduleFrame === 'function') scheduleFrame(scroll)
  else scroll()
}

export function autoSizeTextarea(textarea, minHeight = 60) {
  if (!textarea) return
  textarea.style.height = 'auto'
  textarea.style.height = `${Math.max(textarea.scrollHeight, minHeight)}px`
}
