import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Field } from './UI.jsx'
import { adjustWishlistPrice, formatWishlistBudget, validateWishlistPrice } from '../utils/wishlistValidation.js'
import { autoSizeTextarea } from '../utils/wishlistDom.js'

export default function WishlistItemForm({ initialItem, nameInputRef, onSave, onCancel, saving = false, budget, currency }) {
  const [priceError, setPriceError] = useState(() => validateWishlistPrice(initialItem?.estimatedPrice ?? '', budget, currency))
  const [priceValue, setPriceValue] = useState(() => initialItem?.estimatedPrice ?? '')
  const descriptionRef = useRef(null)
  const notesRef = useRef(null)
  const isOverBudget = Number(priceValue) > Number(budget)

  useLayoutEffect(() => {
    autoSizeTextarea(descriptionRef.current)
    autoSizeTextarea(notesRef.current)
  }, [])

  function updatePrice(value) {
    setPriceValue(value)
    setPriceError(validateWishlistPrice(value, budget, currency))
  }

  function adjustPrice(direction) {
    updatePrice(adjustWishlistPrice(priceValue, direction))
  }

  function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const estimatedPrice = String(form.get('estimatedPrice') || '')
    const validationError = validateWishlistPrice(estimatedPrice, budget, currency)
    setPriceError(validationError)
    if (validationError) return
    onSave({
      name: String(form.get('name') || ''),
      description: String(form.get('description') || ''),
      productUrl: String(form.get('productUrl') || ''),
      estimatedPrice,
      priority: String(form.get('priority') || 'medium'),
      notes: String(form.get('notes') || ''),
    })
  }

  return <form className="wishlist-item-form" onSubmit={submit} noValidate>
    <Field ref={nameInputRef} label="Item name" name="name" defaultValue={initialItem?.name || ''} placeholder="e.g. Wool scarf" required maxLength={120} />
    <label className="field"><span>Description</span><textarea ref={descriptionRef} onInput={(event) => autoSizeTextarea(event.currentTarget)} name="description" defaultValue={initialItem?.description || ''} rows="2" maxLength={500} placeholder="A little more about what you have in mind" /></label>
    <Field label="Product URL · optional" name="productUrl" type="url" defaultValue={initialItem?.productUrl || ''} placeholder="https://example.com/item" />
    <div className="wishlist-form-row">
      <label className="field wishlist-price-field"><span>Estimated price · optional</span><small id="wishlist-price-budget">Exchange budget: {formatWishlistBudget(budget, currency)}</small><div className="wishlist-price-control"><input name="estimatedPrice" type="number" min="0" step="0.01" value={priceValue} placeholder="0.00" onChange={(event) => updatePrice(event.target.value)} aria-invalid={Boolean(priceError)} aria-describedby={priceError ? 'wishlist-price-error' : 'wishlist-price-budget'} /><div className="wishlist-price-stepper"><button type="button" aria-label="Increase estimated price by one" onClick={() => adjustPrice(1)}>+</button><button type="button" aria-label="Decrease estimated price by one" onClick={() => adjustPrice(-1)}>−</button></div></div></label>
      <label className="field"><span>Priority</span><select name="priority" defaultValue={initialItem?.priority || 'medium'}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
      {priceError && <div className="wishlist-price-error" id="wishlist-price-error" role="alert"><span className="wishlist-price-error-icon" aria-hidden="true">!</span><strong>{isOverBudget ? 'Price exceeds the exchange budget' : 'Enter a valid estimated price'}</strong><span>{isOverBudget ? `Maximum allowed: ${formatWishlistBudget(budget, currency)}. Please enter a lower amount.` : priceError}</span></div>}
    </div>
    <label className="field"><span>Additional notes</span><textarea ref={notesRef} onInput={(event) => autoSizeTextarea(event.currentTarget)} name="notes" defaultValue={initialItem?.notes || ''} rows="2" maxLength={500} placeholder="Colour, size, or other helpful details" /></label>
    <div className="wishlist-form-actions"><Button type="submit" disabled={saving}>{saving ? 'Saving…' : initialItem ? 'Save changes' : 'Add to wishlist'}</Button><Button type="button" variant="secondary" onClick={onCancel} disabled={saving}>Cancel</Button></div>
  </form>
}
