
import {
  getMyWishlist,
  getParticipantWishlist,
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
  const results = await Promise.all(
    participants.map(async (participant) => {
      const wishlist =
        String(participant.id) === String(currentUserId)
          ? await getMyWishlist(exchangeId)
          : await getParticipantWishlist(exchangeId, participant.id)

      return {
        ...wishlist,
        userId: String(participant.id),
        displayName: participant.name || 'Participant',
        items: wishlist.items.map((item) => ({
          ...item,
          exceedsBudget:
            item.estimatedPrice !== null &&
            Number(item.estimatedPrice) > Number(budget),
        })),
      }
    })
  )

  return results
}

export async function createWishlistItem(exchangeId, _userId, input) {
  await addWishlistItem(exchangeId, input)
  return getMyWishlist(exchangeId)
}

export async function updateWishlistItem(
  exchangeId,
  _userId,
  itemId,
  input
) {
  await editWishlistItem(exchangeId, itemId, input)
  return getMyWishlist(exchangeId)
}

export async function deleteWishlistItem(exchangeId, _userId, itemId) {
  await removeWishlistItem(exchangeId, itemId)
  return getMyWishlist(exchangeId)
}

export async function setWishlistCompletion(exchangeId, _userId, isComplete) {
  if (!isComplete) {
    throw new Error(
      'To mark your wishlist in progress, edit or add a gift idea.'
    )
  }

  return completeWishlist(exchangeId)
}
