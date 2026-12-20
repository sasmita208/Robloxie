
import {
  getMyWishlist,
  addWishlistItem,
  editWishlistItem,
  removeWishlistItem,
  completeWishlist,
} from './wishlistApi.js'

export async function listWishlistsForExchange(
  exchangeId,
  participants,
  currentUserId,
  budget
) {
  const participant = participants.find(
    (person) => String(person.id) === String(currentUserId)
  )
  if (!participant) {
    throw new Error('You are not an active participant in this exchange.')
  }

  const wishlist = await getMyWishlist(exchangeId)
  return [{
    ...wishlist,
    userId: String(currentUserId),
    displayName: participant.name || 'Participant',
    items: wishlist.items.map((item) => ({
      ...item,
      exceedsBudget:
        item.estimatedPrice !== null &&
        Number(item.estimatedPrice) > Number(budget),
    })),
  }]
}

export async function createWishlistItem(exchangeId, _userId, input) {
  return addWishlistItem(exchangeId, input)
}

export async function updateWishlistItem(
  exchangeId,
  _userId,
  itemId,
  input
) {
  return editWishlistItem(exchangeId, itemId, input)
}

export async function deleteWishlistItem(exchangeId, _userId, itemId) {
  return removeWishlistItem(exchangeId, itemId)
}

export async function setWishlistCompletion(exchangeId, _userId, isComplete) {
  if (!isComplete) {
    throw new Error(
      'To mark your wishlist in progress, edit or add a gift idea.'
    )
  }

  return completeWishlist(exchangeId)
}
