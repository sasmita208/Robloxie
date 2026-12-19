
import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Field } from './UI.jsx'
import {
  formatWishlistBudget,
  validateWishlistPrice,
} from '../utils/wishlistValidation.js'
import { autoSizeTextarea } from '../utils/wishlistDom.js'

export default function WishlistItemForm({
  initialItem,
  nameInputRef,
  onSave,
  onCancel,
  saving = false,
  budget,
  currency,
}) {
  const [priceValue, setPriceValue] = useState(
    () => initialItem?.estimatedPrice ?? ''
  )
  const [priceError, setPriceError] = useState('')

  const descriptionRef = useRef(null)
  const notesRef = useRef(null)

  const hasPrice = priceValue !== ''
  const exceedsBudget =
    hasPrice &&
    Number.isFinite(Number(priceValue)) &&
    Number(priceValue) > Number(budget)

  useLayoutEffect(() => {
    autoSizeTextarea(descriptionRef.current)
    autoSizeTextarea(notesRef.current)
  }, [])

  function updatePrice(value) {
    setPriceValue(value)
    setPriceError(validateWishlistPrice(value))
  }

  function submit(event) {
    event.preventDefault()

    const form = new FormData(event.currentTarget)
    const estimatedPrice = String(form.get('estimatedPrice') || '')
    const validationError = validateWishlistPrice(estimatedPrice)

    if (validationError) {
      setPriceError(validationError)
      return
    }

    if (
      estimatedPrice !== '' &&
      Number(estimatedPrice) > Number(budget)
    ) {
      setPriceError(
        `This item exceeds your exchange budget of ${formatWishlistBudget(budget, currency)}. Please enter a lower price.`
      )
      return
    }

    setPriceError('')

    onSave({
      name: String(form.get('name') || '').trim(),
      description: String(form.get('description') || ''),
      productUrl: String(form.get('productUrl') || ''),
      estimatedPrice,
      priority: initialItem?.priority || 'would_love',
      notes: String(form.get('notes') || ''),
    })
  }

  return (
    <form className="wishlist-item-form" onSubmit={submit} noValidate>
      <Field
        ref={nameInputRef}
        label="Item name"
        name="name"
        defaultValue={initialItem?.name || ''}
        placeholder="e.g. Wool scarf"
        required
        maxLength={100}
      />

      <label className="field">
        <span>Description</span>
        <textarea
          ref={descriptionRef}
          onInput={(event) => autoSizeTextarea(event.currentTarget)}
          name="description"
          defaultValue={initialItem?.description || ''}
          rows="2"
          maxLength={1000}
          placeholder="A little more about what you have in mind"
        />
      </label>

      <label className="field">
        <span>Product URL · optional</span>
        <input
          name="productUrl"
          type="url"
          defaultValue={initialItem?.productUrl || ''}
          placeholder="https://example.com/item"
        />
      </label>

      <div className="wishlist-price-area">
        <label className="field wishlist-price-field">
          <span>Estimated price · optional</span>
          <input
            className="wishlist-price-input"
            name="estimatedPrice"
            type="number"
            min="0"
            step="0.01"
            value={priceValue}
            placeholder="Enter amount (e.g. 500)"
            onChange={(event) => updatePrice(event.target.value)}
            aria-invalid={Boolean(priceError) || exceedsBudget}
          />
        </label>

        <div
          className={`wishlist-budget-indicator ${
            exceedsBudget ? 'wishlist-budget-over' : 'wishlist-budget-ok'
          }`}
          role="status"
        >
          <span className="wishlist-budget-indicator-title">
            {exceedsBudget ? '⚠ Over the exchange budget' : '✓ Exchange budget'}
          </span>
          <strong>{formatWishlistBudget(budget, currency)}</strong>
          <span>
            {exceedsBudget
              ? 'Please lower the price before saving this gift idea.'
              : 'Your gift idea is within the organiser’s budget.'}
          </span>
        </div>

        {priceError && (
          <p className="wishlist-price-error" role="alert">
            {priceError}
          </p>
        )}
      </div>

      <label className="field">
        <span>Additional notes · optional</span>
        <textarea
          ref={notesRef}
          onInput={(event) => autoSizeTextarea(event.currentTarget)}
          name="notes"
          defaultValue={initialItem?.notes || ''}
          rows="2"
          maxLength={1000}
          placeholder="Colour, size, or other helpful details"
        />
      </label>

      <div className="wishlist-form-actions">
        <Button type="submit" disabled={saving || exceedsBudget}>
          {saving
            ? 'Saving…'
            : initialItem
              ? 'Save changes'
              : 'Add to wishlist'}
        </Button>

        <Button
          type="button"
          variant="secondary"
          onClick={onCancel}
          disabled={saving}
        >
          Cancel
        </Button>
      </div>
    </form>
  )
}
