export function formatWishlistBudget(amount, currency) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(amount)
}

export function validateWishlistPrice(value, budget, currency) {
  if (value === '' || value === null || value === undefined) return ''
  const price = Number(value)
  if (!Number.isFinite(price) || price < 0) return 'Price must be zero or more.'
  if (price > Number(budget)) {
    return `Price cannot exceed the exchange budget of ${formatWishlistBudget(budget, currency)}.`
  }
  return ''
}

export function adjustWishlistPrice(value, direction) {
  const current = value === '' || value === null || value === undefined ? 0 : Number(value)
  const safeCurrent = Number.isFinite(current) ? current : 0
  const adjusted = Math.max(0, Math.round((safeCurrent + direction) * 100) / 100)
  return adjusted.toFixed(2)
}
