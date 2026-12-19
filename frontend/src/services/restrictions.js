
import { apiClient } from './api.js'

function validateId(value, label) {
  const id = Number(value)

  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`Invalid ${label}.`)
  }

  return id
}

function participantIdFor(exchange, accountId) {
  const participant = exchange.participants.find(
    (person) => String(person.userId) === String(accountId)
  )

  if (!participant) {
    throw new Error('You are not an active participant in this exchange.')
  }

  return validateId(participant.id, 'participant ID')
}

function groupPath(exchangeId) {
  return `/groups/${validateId(exchangeId, 'exchange ID')}`
}

function mapRequest(request, exchange) {
  const requester = exchange.participants.find(
    (person) => String(person.id) === String(request.requester_participant_id)
  )

  const requested = exchange.participants.find(
    (person) => String(person.id) === String(request.target_participant_id)
  )

  return {
    id: request.id,
    requesterId: String(request.requester_participant_id ?? ''),
    requesterName: request.requester_name || requester?.name || 'Participant',
    requestedParticipantId: String(request.target_participant_id),
    requestedParticipantName:
      request.target_name || requested?.name || 'Participant',
    reason: request.reason || '',
    status: request.status,
    direction: request.behavior || null,
    createdAt: request.created_at,
  }
}

function mapRestrictionPairs(pairs, exchange) {
  return pairs.map(([fromId, toId]) => {
    const from = exchange.participants.find(
      (person) => String(person.id) === String(fromId)
    )
    const to = exchange.participants.find(
      (person) => String(person.id) === String(toId)
    )

    return {
      id: `${fromId}:${toId}`,
      fromParticipantId: String(fromId),
      fromParticipantName: from?.name || 'Participant',
      toParticipantId: String(toId),
      toParticipantName: to?.name || 'Participant',
      direction: 'bidirectional',
    }
  })
}

export async function getRestrictionData(exchange, viewerId) {
  const base = groupPath(exchange.id)
  const isOrganizer = exchange.organizerId === viewerId

  const group = await apiClient.get(base)
  const isFinalized = Boolean(group.restrictions_finalised)

  if (isOrganizer) {
    const [requestResult, restrictionResult] = await Promise.all([
      apiClient.get(`${base}/restriction-requests`),
      apiClient.get(`${base}/restrictions`),
    ])

    return {
      isOrganizer: true,
      isFinalized,
      finalizedAt: group.restrictions_finalised_at || null,
      requests: (requestResult.requests || []).map((request) =>
        mapRequest(request, exchange)
      ),
      activeRestrictions: mapRestrictionPairs(
        restrictionResult.pairs || [],
        exchange
      ),
    }
  }

  const requestResult = await apiClient.get(
    `${base}/restriction-requests/mine`
  )

  return {
    isOrganizer: false,
    isFinalized,
    finalizedAt: null,
    requests: (requestResult.requests || []).map((request) =>
      mapRequest(request, exchange)
    ),
    activeRestrictions: [],
  }
}

export async function createRestrictionRequest(
  exchange,
  requesterId,
  requestedParticipantId,
  reason = ''
) {
  const targetId = validateId(requestedParticipantId, 'participant ID')

  return apiClient.post(`${groupPath(exchange.id)}/restriction-requests`, {
    target_participant_id: targetId,
    reason: reason.trim() || null,
  })
}

export async function cancelRestrictionRequest(exchangeId, requesterId, requestId) {
  return apiClient.delete(
    `${groupPath(exchangeId)}/restriction-requests/${validateId(requestId, 'request ID')}`
  )
}

export async function approveRestrictionRequest(
  exchangeId,
  organizerId,
  requestId,
  direction
) {
  if (!['directional', 'bidirectional'].includes(direction)) {
    throw new Error('Invalid restriction type.')
  }

  return apiClient.patch(
    `${groupPath(exchangeId)}/restriction-requests/${validateId(requestId, 'request ID')}`,
    {
      decision: 'approve',
      behavior: direction,
    }
  )
}

export async function rejectRestrictionRequest(exchangeId, organizerId, requestId) {
  return apiClient.patch(
    `${groupPath(exchangeId)}/restriction-requests/${validateId(requestId, 'request ID')}`,
    { decision: 'reject' }
  )
}

export async function createRestriction(
  exchange,
  organizerId,
  fromParticipantId,
  toParticipantId
) {
  const fromId = validateId(fromParticipantId, 'participant ID')
  const toId = validateId(toParticipantId, 'participant ID')

  if (fromId === toId) {
    throw new Error('You cannot restrict a participant from themselves.')
  }

  if (!exchange.participants.some((person) => Number(person.id) === fromId) ||
      !exchange.participants.some((person) => Number(person.id) === toId)) {
    throw new Error('Both participants must belong to this exchange.')
  }

  const current = await apiClient.get(
    `${groupPath(exchange.id)}/restrictions`
  )

  const pairs = current.pairs || []
  const duplicate = pairs.some(
    ([a, b]) =>
      (Number(a) === fromId && Number(b) === toId) ||
      (Number(a) === toId && Number(b) === fromId)
  )

  if (duplicate) {
    throw new Error('This restriction already exists.')
  }

  return apiClient.put(`${groupPath(exchange.id)}/restrictions`, {
    pairs: [...pairs, [fromId, toId]],
  })
}

export async function removeRestriction(exchangeId, organizerId, restrictionId) {
  const [fromId, toId] = String(restrictionId).split(':').map(Number)

  const current = await apiClient.get(
    `${groupPath(exchangeId)}/restrictions`
  )

  const pairs = (current.pairs || []).filter(
    ([a, b]) =>
      !(
        (Number(a) === fromId && Number(b) === toId) ||
        (Number(a) === toId && Number(b) === fromId)
      )
  )

  return apiClient.put(`${groupPath(exchangeId)}/restrictions`, { pairs })
}

export async function finalizeRestrictions(exchangeId, organizerId) {
  return apiClient.post(
    `${groupPath(exchangeId)}/restrictions/finalise`,
    {}
  )
}

export async function reopenRestrictions(exchangeId, organizerId) {
  throw new Error(
    'Restrictions cannot be reopened after finalisation through the current backend API.'
  )
}
