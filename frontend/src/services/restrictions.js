import { getProfileById } from './auth.js'
import { getExchange } from './exchanges.js'
import { readStorage, writeStorage } from './storage.js'

const EXCHANGE_KEY = 'exchanges'
const DIRECTIONS = ['directional', 'bidirectional']
const MAX_REASON_LENGTH = 500

function requireExchange(exchangeId) {
  const exchange = getExchange(exchangeId)
  if (!exchange) throw new Error('This exchange could not be found.')
  if (exchange.status === 'disbanded' || exchange.status === 'closed' || exchange.closed) {
    throw new Error('Restrictions are unavailable because this exchange is closed.')
  }
  return exchange
}

function requireActiveMember(exchange, userId) {
  const participant = exchange.participants.find((person) => person.id === userId)
  if (!participant) throw new Error('You must be an active participant to access restrictions.')
  return participant
}

function requireOrganizer(exchange, userId) {
  requireActiveMember(exchange, userId)
  if (exchange.organizerId !== userId) throw new Error('Only the organiser can manage restrictions.')
}

function participantById(exchange, participantId) {
  return exchange.participants.find((person) => person.id === participantId)
}

function currentName(participant) {
  return getProfileById(participant.id)?.name || participant.name || 'Participant'
}

function requestView(exchange, request) {
  const requester = participantById(exchange, request.requesterId)
  const requested = participantById(exchange, request.requestedParticipantId)
  return {
    id: request.id,
    exchangeId: request.exchangeId,
    requesterId: request.requesterId,
    requesterName: requester ? currentName(requester) : request.requesterName || 'Former participant',
    requestedParticipantId: request.requestedParticipantId,
    requestedParticipantName: requested ? currentName(requested) : request.requestedParticipantName || 'Former participant',
    reason: request.reason,
    status: request.status,
    direction: request.direction || null,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    reviewedAt: request.reviewedAt || null,
  }
}

function restrictionView(exchange, restriction) {
  const from = participantById(exchange, restriction.fromParticipantId || restriction.giverId)
  const to = participantById(exchange, restriction.toParticipantId || restriction.recipientId)
  return {
    id: restriction.id || `${restriction.fromParticipantId || restriction.giverId}:${restriction.toParticipantId || restriction.recipientId}`,
    fromParticipantId: restriction.fromParticipantId || restriction.giverId,
    fromParticipantName: from ? currentName(from) : 'Former participant',
    toParticipantId: restriction.toParticipantId || restriction.recipientId,
    toParticipantName: to ? currentName(to) : 'Former participant',
    direction: restriction.direction || 'directional',
    sourceRequestId: restriction.sourceRequestId || null,
    createdAt: restriction.createdAt || null,
    createdBy: restriction.createdBy || null,
  }
}

function storedRestrictionId(restriction) {
  return restriction.id || `${restriction.fromParticipantId || restriction.giverId}:${restriction.toParticipantId || restriction.recipientId}`
}

function persist(exchangeId, changes, actorId = null) {
  const exchanges = readStorage(EXCHANGE_KEY, [])
  const index = exchanges.findIndex((item) => item.id === exchangeId)
  if (index < 0) throw new Error('This exchange could not be found.')
  const current = exchanges[index]
  const updated = {
    ...current,
    ...changes,
  }
  if (Object.hasOwn(changes, 'restrictions') && current.pendingRecoveryCandidate) {
    const candidate = current.pendingRecoveryCandidate
    const actor = current.participants.find((person) => person.id === actorId)
    const createdAt = new Date().toISOString()
    updated.pendingRecoveryCandidate = null
    updated.activity = [...(current.activity || []), {
      id: newRequestId(),
      type: 'recovery-candidate-invalidated',
      createdAt,
      candidateId: candidate.id,
      drawVersion: candidate.drawVersion || (current.drawVersion || current.drawHistory?.length || 0) + 1,
      userId: actorId,
      name: actor ? currentName(actor) : 'The organiser',
      reason: 'restrictions-changed',
    }]
  }
  exchanges[index] = updated
  writeStorage(EXCHANGE_KEY, exchanges)
  return updated
}

function newRequestId() {
  return crypto.randomUUID()
}

function normalizedDirection(direction) {
  if (!DIRECTIONS.includes(direction)) throw new Error('Choose a directional or bidirectional restriction.')
  return direction
}

function validatePair(exchange, fromParticipantId, toParticipantId, direction) {
  if (!participantById(exchange, fromParticipantId) || !participantById(exchange, toParticipantId)) {
    throw new Error('Both people must be active participants in this exchange.')
  }
  if (fromParticipantId === toParticipantId) throw new Error('You cannot restrict a participant from themselves.')
  return normalizedDirection(direction)
}

function effectivePairs(restriction) {
  if (restriction.giverId && restriction.recipientId) {
    return [`${restriction.giverId}:${restriction.recipientId}`]
  }
  const forward = `${restriction.fromParticipantId}:${restriction.toParticipantId}`
  return restriction.direction === 'bidirectional'
    ? [forward, `${restriction.toParticipantId}:${restriction.fromParticipantId}`]
    : [forward]
}

function assertNoDuplicate(exchange, fromParticipantId, toParticipantId, direction) {
  const requestedPairs = effectivePairs({ fromParticipantId, toParticipantId, direction })
  const existingPairs = new Set((exchange.restrictions || []).flatMap(effectivePairs))
  if (requestedPairs.some((pair) => existingPairs.has(pair))) {
    throw new Error('An active restriction already covers this assignment direction.')
  }
}

function makeRestriction(exchange, fromParticipantId, toParticipantId, direction, createdBy, sourceRequestId = null) {
  const now = new Date().toISOString()
  return {
    id: newRequestId(),
    exchangeId: exchange.id,
    fromParticipantId,
    toParticipantId,
    direction,
    sourceRequestId,
    createdBy,
    createdAt: now,
  }
}

function resetFinalization() {
  return {
    restrictionsFinalized: false,
    restrictionsFinalizedAt: null,
    restrictionsFinalizedBy: null,
  }
}

export function getRestrictionData(exchangeId, viewerId) {
  const exchange = requireExchange(exchangeId)
  requireActiveMember(exchange, viewerId)
  const isOrganizer = exchange.organizerId === viewerId
  const requests = (exchange.restrictionRequests || [])
    .filter((request) => isOrganizer || request.requesterId === viewerId)
    .map((request) => requestView(exchange, request))
  return {
    isOrganizer,
    isFinalized: Boolean(exchange.restrictionsFinalized),
    finalizedAt: exchange.restrictionsFinalizedAt || null,
    requests,
    activeRestrictions: isOrganizer ? (exchange.restrictions || []).map((restriction) => restrictionView(exchange, restriction)) : [],
  }
}

export function createRestrictionRequest(exchangeId, requesterId, requestedParticipantId, reason = '') {
  const exchange = requireExchange(exchangeId)
  requireActiveMember(exchange, requesterId)
  const requested = participantById(exchange, requestedParticipantId)
  if (!requested) throw new Error('Choose an active participant in this exchange.')
  if (requesterId === requestedParticipantId) throw new Error('You cannot request a restriction against yourself.')
  if (typeof reason !== 'string') throw new Error('The reason must be text.')
  const cleanReason = reason.trim()
  if (cleanReason.length > MAX_REASON_LENGTH) throw new Error('Keep the optional reason under 500 characters.')

  const requests = exchange.restrictionRequests || []
  if (requests.some((request) => request.requesterId === requesterId && request.requestedParticipantId === requestedParticipantId && request.status === 'pending')) {
    throw new Error('You already have a pending request for this participant.')
  }
  const now = new Date().toISOString()
  const request = {
    id: newRequestId(),
    exchangeId,
    requesterId,
    requesterName: currentName(participantById(exchange, requesterId)),
    requestedParticipantId,
    requestedParticipantName: currentName(requested),
    reason: cleanReason,
    status: 'pending',
    direction: null,
    createdAt: now,
    updatedAt: now,
    reviewedAt: null,
  }
  persist(exchangeId, { restrictionRequests: [...requests, request] })
  return requestView(exchange, request)
}

export function cancelRestrictionRequest(exchangeId, requesterId, requestId) {
  const exchange = requireExchange(exchangeId)
  requireActiveMember(exchange, requesterId)
  const requests = exchange.restrictionRequests || []
  const request = requests.find((item) => item.id === requestId)
  if (!request || request.requesterId !== requesterId) throw new Error('You can only cancel your own request.')
  if (request.status !== 'pending') throw new Error('Only a pending request can be cancelled.')
  const now = new Date().toISOString()
  const updatedRequest = { ...request, status: 'cancelled', updatedAt: now }
  persist(exchangeId, { restrictionRequests: requests.map((item) => item.id === requestId ? updatedRequest : item) })
  return requestView(exchange, updatedRequest)
}

export function approveRestrictionRequest(exchangeId, organizerId, requestId, direction) {
  const exchange = requireExchange(exchangeId)
  requireOrganizer(exchange, organizerId)
  const requests = exchange.restrictionRequests || []
  const request = requests.find((item) => item.id === requestId)
  if (!request || request.status !== 'pending') throw new Error('This request is no longer pending.')
  const approvedDirection = validatePair(exchange, request.requesterId, request.requestedParticipantId, direction)
  assertNoDuplicate(exchange, request.requesterId, request.requestedParticipantId, approvedDirection)
  const now = new Date().toISOString()
  const restriction = makeRestriction(exchange, request.requesterId, request.requestedParticipantId, approvedDirection, organizerId, request.id)
  const updatedRequest = { ...request, status: 'approved', direction: approvedDirection, reviewedAt: now, updatedAt: now }
  persist(exchangeId, {
    restrictions: [...(exchange.restrictions || []), restriction],
    restrictionRequests: requests.map((item) => item.id === requestId ? updatedRequest : item),
    ...resetFinalization(),
  }, organizerId)
  return requestView(exchange, updatedRequest)
}

export function rejectRestrictionRequest(exchangeId, organizerId, requestId) {
  const exchange = requireExchange(exchangeId)
  requireOrganizer(exchange, organizerId)
  const requests = exchange.restrictionRequests || []
  const request = requests.find((item) => item.id === requestId)
  if (!request || request.status !== 'pending') throw new Error('This request is no longer pending.')
  const now = new Date().toISOString()
  const updatedRequest = { ...request, status: 'rejected', reviewedAt: now, updatedAt: now }
  persist(exchangeId, { restrictionRequests: requests.map((item) => item.id === requestId ? updatedRequest : item) })
  return requestView(exchange, updatedRequest)
}

export function createRestriction(exchangeId, organizerId, fromParticipantId, toParticipantId, direction) {
  const exchange = requireExchange(exchangeId)
  requireOrganizer(exchange, organizerId)
  const validDirection = validatePair(exchange, fromParticipantId, toParticipantId, direction)
  assertNoDuplicate(exchange, fromParticipantId, toParticipantId, validDirection)
  const restriction = makeRestriction(exchange, fromParticipantId, toParticipantId, validDirection, organizerId)
  persist(exchangeId, {
    restrictions: [...(exchange.restrictions || []), restriction],
    ...resetFinalization(),
  }, organizerId)
  return restrictionView(exchange, restriction)
}

export function removeRestriction(exchangeId, organizerId, restrictionId) {
  const exchange = requireExchange(exchangeId)
  requireOrganizer(exchange, organizerId)
  const restrictions = exchange.restrictions || []
  if (!restrictions.some((restriction) => storedRestrictionId(restriction) === restrictionId)) throw new Error('This active restriction could not be found.')
  persist(exchangeId, {
    restrictions: restrictions.filter((restriction) => storedRestrictionId(restriction) !== restrictionId),
    ...resetFinalization(),
  }, organizerId)
}

export function finalizeRestrictions(exchangeId, organizerId) {
  const exchange = requireExchange(exchangeId)
  requireOrganizer(exchange, organizerId)
  const finalizedAt = new Date().toISOString()
  persist(exchangeId, {
    restrictionsFinalized: true,
    restrictionsFinalizedAt: finalizedAt,
    restrictionsFinalizedBy: organizerId,
  })
  return { isFinalized: true, finalizedAt }
}

export function reopenRestrictions(exchangeId, organizerId) {
  const exchange = requireExchange(exchangeId)
  requireOrganizer(exchange, organizerId)
  persist(exchangeId, resetFinalization())
  return { isFinalized: false, finalizedAt: null }
}
