
import { apiClient } from './api.js'

function validateId(value, label) {
  const id = Number(value)

  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`Invalid ${label}.`)
  }

  return id
}


function mapItem(item) {
  return {
    id: item.id,
    name: item.name,
    description: item.description || '',
    productUrl: item.product_url || '',
    estimatedPrice:
      item.estimated_price == null ? null : Number(item.estimated_price),
    priority: item.priority || 'would_love',
    notes: item.notes || '',
  }
}

function mapWishlist(data) {
  return {
    id: data.participant_id,
    userId: String(data.participant_id),
    items: (data.items || []).map(mapItem),
    isComplete: Boolean(data.completed_at),
    completedAt: data.completed_at || null,
    legacyDetails: data.legacy_details || '',
  }
}

function toApiItem(item) {
  return {
    name: item.name.trim(),
    description: item.description?.trim() || '',
    product_url: item.productUrl?.trim() || null,
    estimated_price:
      item.estimatedPrice === '' || item.estimatedPrice == null
        ? null
        : Number(item.estimatedPrice),
    priority: item.priority || 'would_love',
    notes: item.notes?.trim() || '',
  }
}

export async function getMyWishlist(exchangeId) {
  const result = await apiClient.get(
    `/groups/${validateId(exchangeId, 'exchange ID')}/wishlist/items`
  )
  return mapWishlist(result)
}

export async function getParticipantWishlist(exchangeId, participantId) {
  const result = await apiClient.get(
    `/groups/${validateId(exchangeId, 'exchange ID')}/participants/${validateId(participantId, 'participant ID')}/wishlist`
  )
  return mapWishlist(result)
}

export async function addWishlistItem(exchangeId, item) {
  const result = await apiClient.post(
    `/groups/${validateId(exchangeId, 'exchange ID')}/wishlist/items`,
    toApiItem(item)
  )
  return mapItem(result)
}

export async function editWishlistItem(exchangeId, itemId, item) {
  const result = await apiClient.patch(
    `/groups/${validateId(exchangeId, 'exchange ID')}/wishlist/items/${validateId(itemId, 'item ID')}`,
    toApiItem(item)
  )
  return mapItem(result)
}

export async function removeWishlistItem(exchangeId, itemId) {
  return apiClient.delete(
    `/groups/${validateId(exchangeId, 'exchange ID')}/wishlist/items/${validateId(itemId, 'item ID')}`
  )
}

export async function completeWishlist(exchangeId) {
  const result = await apiClient.post(
    `/groups/${validateId(exchangeId, 'exchange ID')}/wishlist/complete`
  )
  return mapWishlist(result)
}

