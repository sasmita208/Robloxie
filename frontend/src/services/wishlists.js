import { getProfileById } from './auth.js'
import { getExchange } from './exchanges.js'
import { readStorage, writeStorage } from './storage.js'

const WISHLIST_KEY = 'wishlists'
const PRIORITIES = ['low', 'medium', 'high']

function allWishlists() {
  return readStorage(WISHLIST_KEY, [])
}

function saveWishlists(wishlists) {
  writeStorage(WISHLIST_KEY, wishlists)
}

function activeExchange(exchangeId, userId) {
  const exchange = getExchange(exchangeId)
  if (!exchange) throw new Error('This exchange could not be found.')
  if (exchange.status === 'disbanded' || exchange.status === 'closed' || exchange.closed) {
    throw new Error('Wishlists are unavailable because this exchange is closed.')
  }
  if (!exchange.participants.some((participant) => participant.id === userId)) {
    throw new Error('You must be an active participant to access this wishlist.')
  }
  return exchange
}

function findWishlist(wishlists, exchangeId, userId) {
  return wishlists.find((wishlist) => wishlist.exchangeId === exchangeId && wishlist.userId === userId)
}

function emptyWishlist(exchangeId, userId) {
  return {
    id: null,
    exchangeId,
    userId,
    items: [],
    isComplete: false,
    createdAt: null,
    updatedAt: null,
    completedAt: null,
  }
}

function wishlistRecord(exchangeId, userId, wishlists) {
  return findWishlist(wishlists, exchangeId, userId) || emptyWishlist(exchangeId, userId)
}

function wishlistView(exchange, participant, wishlists) {
  const profile = getProfileById(participant.id)
  const record = wishlistRecord(exchange.id, participant.id, wishlists)
  const budget = Number(exchange.budget)
  return {
    ...record,
    items: record.items.map((item) => ({
      ...item,
      exceedsBudget: item.estimatedPrice !== null && item.estimatedPrice !== undefined && item.estimatedPrice > budget,
    })),
    displayName: profile?.name || participant.name,
  }
}

function activeParticipant(exchange, userId) {
  return exchange.participants.find((participant) => participant.id === userId)
}

function requireOwnWishlist(exchangeId, userId, wishlists) {
  const exchange = activeExchange(exchangeId, userId)
  return {
    exchange,
    wishlists,
    wishlist: wishlistRecord(exchangeId, userId, wishlists),
  }
}

function formatBudget(budget, currency) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(budget)
}

function validateItem(item, exchange) {
  if (!item || typeof item !== 'object') throw new Error('Enter the wishlist item details.')
  const name = typeof item.name === 'string' ? item.name.trim() : ''
  if (!name) throw new Error('Enter an item name.')

  const description = item.description ?? ''
  const productUrl = item.productUrl ?? ''
  const notes = item.notes ?? ''
  if (typeof description !== 'string' || typeof productUrl !== 'string' || typeof notes !== 'string') {
    throw new Error('Description, product URL and notes must be text.')
  }
  const cleanUrl = productUrl.trim()
  if (cleanUrl) {
    let parsedUrl
    try {
      parsedUrl = new URL(cleanUrl)
    } catch {
      throw new Error('Enter a valid product URL beginning with http:// or https://.')
    }
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      throw new Error('Product URLs must use http:// or https://.')
    }
  }

  let estimatedPrice = null
  const rawPrice = typeof item.estimatedPrice === 'string' ? item.estimatedPrice.trim() : item.estimatedPrice
  if (rawPrice !== undefined && rawPrice !== null && rawPrice !== '') {
    if (typeof rawPrice !== 'number' && typeof rawPrice !== 'string') {
      throw new Error('Estimated price must be a non-negative number.')
    }
    estimatedPrice = Number(rawPrice)
    if (!Number.isFinite(estimatedPrice) || estimatedPrice < 0) {
      throw new Error('Estimated price must be a non-negative number.')
    }
    if (estimatedPrice > Number(exchange.budget)) {
      throw new Error(`That estimate is above this exchange’s budget of ${formatBudget(exchange.budget, exchange.currency)}. Choose an item at or below the budget.`)
    }
  }

  const priority = item.priority || 'medium'
  if (!PRIORITIES.includes(priority)) throw new Error('Choose Low, Medium or High priority.')

  return {
    name,
    description: description.trim(),
    productUrl: cleanUrl,
    estimatedPrice,
    priority,
    notes: notes.trim(),
  }
}

function persistWishlist(wishlists, existing, exchangeId, userId, items, isComplete = false) {
  const now = new Date().toISOString()
  const updated = {
    id: existing.id || crypto.randomUUID(),
    exchangeId,
    userId,
    items,
    isComplete,
    createdAt: existing.createdAt || now,
    updatedAt: now,
    completedAt: null,
  }
  const index = wishlists.findIndex((wishlist) => wishlist.exchangeId === exchangeId && wishlist.userId === userId)
  if (index < 0) wishlists.push(updated)
  else wishlists[index] = updated
  saveWishlists(wishlists)
  return updated
}

export function listWishlistsForExchange(exchangeId, viewerId) {
  const exchange = activeExchange(exchangeId, viewerId)
  const wishlists = allWishlists()
  return exchange.participants.map((participant) => wishlistView(exchange, participant, wishlists))
}

export function getWishlist(exchangeId, ownerId, viewerId) {
  const exchange = activeExchange(exchangeId, viewerId)
  if (!exchange.participants.some((participant) => participant.id === ownerId)) {
    throw new Error('This participant is no longer active in the exchange.')
  }
  const participant = exchange.participants.find((person) => person.id === ownerId)
  return wishlistView(exchange, participant, allWishlists())
}

export function createWishlistItem(exchangeId, userId, itemInput) {
  const wishlists = allWishlists()
  const { exchange, wishlist } = requireOwnWishlist(exchangeId, userId, wishlists)
  const now = new Date().toISOString()
  const item = { id: crypto.randomUUID(), ...validateItem(itemInput, exchange), createdAt: now, updatedAt: now }
  const updated = persistWishlist(wishlists, wishlist, exchangeId, userId, [...wishlist.items, item])
  return wishlistView(exchange, activeParticipant(exchange, userId), [updated])
}

export function updateWishlistItem(exchangeId, userId, itemId, itemInput) {
  const wishlists = allWishlists()
  const { exchange, wishlist } = requireOwnWishlist(exchangeId, userId, wishlists)
  const itemIndex = wishlist.items.findIndex((item) => item.id === itemId)
  if (itemIndex < 0) throw new Error('We could not find that item in your wishlist.')
  const now = new Date().toISOString()
  const updatedItem = { id: itemId, ...validateItem(itemInput, exchange), createdAt: wishlist.items[itemIndex].createdAt, updatedAt: now }
  const items = [...wishlist.items]
  items[itemIndex] = updatedItem
  const updated = persistWishlist(wishlists, wishlist, exchangeId, userId, items)
  return wishlistView(exchange, activeParticipant(exchange, userId), [updated])
}

export function deleteWishlistItem(exchangeId, userId, itemId) {
  const wishlists = allWishlists()
  const { exchange, wishlist } = requireOwnWishlist(exchangeId, userId, wishlists)
  if (!wishlist.items.some((item) => item.id === itemId)) throw new Error('We could not find that item in your wishlist.')
  const updated = persistWishlist(wishlists, wishlist, exchangeId, userId, wishlist.items.filter((item) => item.id !== itemId))
  return wishlistView(exchange, activeParticipant(exchange, userId), [updated])
}

export function setWishlistCompletion(exchangeId, userId, isComplete) {
  if (typeof isComplete !== 'boolean') throw new Error('Choose whether your wishlist is complete.')
  const wishlists = allWishlists()
  const { exchange, wishlist } = requireOwnWishlist(exchangeId, userId, wishlists)
  const now = new Date().toISOString()
  const updated = {
    ...wishlist,
    id: wishlist.id || crypto.randomUUID(),
    isComplete,
    createdAt: wishlist.createdAt || now,
    updatedAt: now,
    completedAt: isComplete ? now : null,
  }
  const index = wishlists.findIndex((item) => item.exchangeId === exchangeId && item.userId === userId)
  if (index < 0) wishlists.push(updated)
  else wishlists[index] = updated
  saveWishlists(wishlists)
  return wishlistView(exchange, activeParticipant(exchange, userId), [updated])
}
