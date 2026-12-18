import { getProfileById, getSession } from './auth.js'
import { addPrivateNotification } from './notifications.js'
import { readStorage, writeStorage } from './storage.js'

const EXCHANGE_KEY = 'exchanges'
const MAX_REASON_LENGTH = 500

function requireExchange(exchangeId) {
  const exchange = readStorage(EXCHANGE_KEY, []).find((item) => item.id === exchangeId)
  if (!exchange) throw new Error('This exchange could not be found.')
  if (exchange.status === 'disbanded' || exchange.status === 'closed' || exchange.closed) {
    throw new Error('Redraw requests are unavailable because this exchange is closed.')
  }
  return exchange
}

function requireMember(exchange, userId) {
  const participant = exchange.participants.find((person) => person.id === userId)
  if (!participant) throw new Error('You must be an active exchange participant to use redraw requests.')
  return participant
}

function requireOrganizer(exchange, userId) {
  requireMember(exchange, userId)
  if (exchange.organizerId !== userId) throw new Error('Only the organiser can review redraw requests.')
}

function currentName(participant) {
  return getProfileById(participant.id)?.name || participant.name || 'Participant'
}

function requestView(exchange, request) {
  const participant = exchange.participants.find((person) => person.id === request.requesterId)
  return {
    id: request.id,
    exchangeId: request.exchangeId,
    requesterId: request.requesterId,
    requesterName: participant ? currentName(participant) : request.requesterName || 'Former participant',
    reason: request.reason || '',
    status: request.status,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    reviewedAt: request.reviewedAt || null,
    reviewedBy: request.reviewedBy || null,
  }
}

function persistRequests(exchange, redrawRequests) {
  const exchanges = readStorage(EXCHANGE_KEY, [])
  const index = exchanges.findIndex((item) => item.id === exchange.id)
  if (index < 0) throw new Error('This exchange could not be found.')
  exchanges[index] = { ...exchanges[index], redrawRequests }
  writeStorage(EXCHANGE_KEY, exchanges)
}

function notify(userId, exchangeId, type, title, message) {
  return addPrivateNotification(userId, {
    exchangeId,
    type,
    title,
    message,
    href: `/exchange/${exchangeId}#draw`,
  })
}

export function getRedrawRequestData(exchangeId) {
  const exchange = requireExchange(exchangeId)
  const viewerId = getSession()?.id
  if (!viewerId) throw new Error('Sign in to view redraw requests.')
  requireMember(exchange, viewerId)
  const isOrganizer = exchange.organizerId === viewerId
  const requests = (exchange.redrawRequests || [])
    .filter((request) => isOrganizer || request.requesterId === viewerId)
    .map((request) => requestView(exchange, request))
  return { isOrganizer, requests }
}

export function createRedrawRequest(exchangeId, requesterId, reason = '') {
  const exchange = requireExchange(exchangeId)
  const requester = requireMember(exchange, requesterId)
  if (exchange.drawStatus !== 'drawn' || !exchange.assignments?.length) {
    throw new Error('A redraw can be requested only while a valid draw is active.')
  }
  if (typeof reason !== 'string') throw new Error('The optional reason must be text.')
  const cleanReason = reason.trim()
  if (cleanReason.length > MAX_REASON_LENGTH) throw new Error('Keep the optional reason under 500 characters.')
  const requests = exchange.redrawRequests || []
  if (requests.some((request) => request.requesterId === requesterId && request.status === 'pending')) {
    throw new Error('You already have a pending redraw request for this exchange.')
  }

  const createdAt = new Date().toISOString()
  const request = {
    id: crypto.randomUUID(),
    exchangeId,
    requesterId,
    requesterName: currentName(requester),
    reason: cleanReason,
    status: 'pending',
    createdAt,
    updatedAt: createdAt,
    reviewedAt: null,
    reviewedBy: null,
  }
  persistRequests(exchange, [...requests, request])
  const organizer = exchange.participants.find((person) => person.id === exchange.organizerId)
  if (organizer) {
    notify(organizer.id, exchangeId, 'redraw-request-received', 'A participant requested a redraw', `${currentName(requester)} asked you to consider a new Secret Santa draw.`)
  }
  return requestView(exchange, request)
}

export function cancelRedrawRequest(exchangeId, requesterId, requestId) {
  const exchange = requireExchange(exchangeId)
  requireMember(exchange, requesterId)
  const requests = exchange.redrawRequests || []
  const request = requests.find((item) => item.id === requestId)
  if (!request || request.requesterId !== requesterId) throw new Error('You can only cancel your own redraw request.')
  if (request.status !== 'pending') throw new Error('Only a pending redraw request can be cancelled.')
  const updated = { ...request, status: 'cancelled', updatedAt: new Date().toISOString() }
  persistRequests(exchange, requests.map((item) => item.id === requestId ? updated : item))
  return requestView(exchange, updated)
}

function reviewRequest(exchangeId, organizerId, requestId, status) {
  const exchange = requireExchange(exchangeId)
  requireOrganizer(exchange, organizerId)
  const requests = exchange.redrawRequests || []
  const request = requests.find((item) => item.id === requestId)
  if (!request || request.status !== 'pending') throw new Error('This redraw request is no longer pending.')
  const reviewedAt = new Date().toISOString()
  const updated = { ...request, status, updatedAt: reviewedAt, reviewedAt, reviewedBy: organizerId }
  persistRequests(exchange, requests.map((item) => item.id === requestId ? updated : item))
  const statusLabel = status === 'approved' ? 'approved' : 'declined'
  notify(request.requesterId, exchangeId, `redraw-request-${status}`, `Your redraw request was ${statusLabel}`, status === 'approved'
    ? 'The organiser approved your request to consider a redraw. The current draw remains active unless the organiser separately starts a new draw.'
    : 'The organiser declined your request. Your current assignment remains available.')
  return requestView(exchange, updated)
}

export function approveRedrawRequest(exchangeId, organizerId, requestId) {
  return reviewRequest(exchangeId, organizerId, requestId, 'approved')
}

export function rejectRedrawRequest(exchangeId, organizerId, requestId) {
  return reviewRequest(exchangeId, organizerId, requestId, 'rejected')
}
