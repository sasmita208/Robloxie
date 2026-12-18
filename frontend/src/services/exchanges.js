import { readStorage, writeStorage } from './storage.js'
import { getProfileById, getSession } from './auth.js'
import { addDrawNotifications, addPrivateNotifications } from './notifications.js'

const EXCHANGE_KEY = 'exchanges'
const WISHLIST_KEY = 'wishlists'
const SAMPLE = [{
  id: 'winter-warmth-demo', name: 'Winter Warmth Gift Circle', description: 'A little joy for the season.',
  budget: 1500, currency: 'INR', date: '2026-12-24', wishlistDeadline: '', inviteCode: 'SANTA25',
  organizerId: 'sample-organizer', drawStatus: 'not-drawn', assignments: null, restrictions: [],
  participants: [
    { id: 'sample-organizer', name: 'Aarav Mehta', email: 'aarav@example.com' },
    { id: 'sample-friend', name: 'Mira Shah', email: 'mira@example.com' },
  ], activity: [],
}]

function normalize(exchange) {
  return {
    drawStatus: 'not-drawn', assignments: null, drawVersion: 0, drawHistory: [], pendingRecoveryCandidate: null, redrawRequests: [], restrictions: [], restrictionRequests: [],
    restrictionsFinalized: false, restrictionsFinalizedAt: null, restrictionsFinalizedBy: null,
    activity: [], departures: [],
    ...exchange,
  }
}

function all() {
  const exchanges = readStorage(EXCHANGE_KEY, null)
  if (!exchanges) {
    writeStorage(EXCHANGE_KEY, SAMPLE)
    return SAMPLE
  }
  const needsMigration = exchanges.some((exchange) => (
    exchange.drawStatus === undefined || exchange.assignments === undefined || exchange.drawVersion === undefined || exchange.drawHistory === undefined || exchange.pendingRecoveryCandidate === undefined || exchange.redrawRequests === undefined ||
    exchange.restrictions === undefined || exchange.restrictionRequests === undefined ||
    exchange.restrictionsFinalized === undefined || exchange.activity === undefined || exchange.departures === undefined
  ))
  const normalized = exchanges.map(normalize)
  if (needsMigration) writeStorage(EXCHANGE_KEY, normalized)
  return normalized
}

function save(exchanges) {
  writeStorage(EXCHANGE_KEY, exchanges)
}

function clearMembershipWishlist(exchangeId, userId) {
  const wishlists = readStorage(WISHLIST_KEY, [])
  const remaining = wishlists.filter((wishlist) => wishlist.exchangeId !== exchangeId || wishlist.userId !== userId)
  if (remaining.length !== wishlists.length) writeStorage(WISHLIST_KEY, remaining)
}

function eventRecord(type, details) {
  return { id: crypto.randomUUID(), type, createdAt: new Date().toISOString(), ...details }
}

function candidateInvalidationEvent(exchange, actor, reason, createdAt) {
  const candidate = exchange.pendingRecoveryCandidate
  if (!candidate) return null
  const actorName = actor.name || exchange.participants.find((person) => person.id === actor.id)?.name || 'A participant'
  return eventRecord('recovery-candidate-invalidated', {
    candidateId: candidate.id,
    drawVersion: candidate.drawVersion || (exchange.drawVersion || exchange.drawHistory?.length || 0) + 1,
    userId: actor.id,
    name: actorName,
    reason,
    ...(createdAt && { createdAt }),
  })
}

function exchangeView(exchange) {
  if (!exchange) return null
  const view = { ...exchange }
  delete view.assignments
  delete view.pendingRecoveryCandidate
  delete view.redrawRequests
  return { ...view, assignments: null }
}

function exchangeRecord(id) {
  return all().find((exchange) => exchange.id === id) || null
}

export function listForUser(userId) {
  return all()
    .filter((exchange) => exchange.participants.some((person) => person.id === userId))
    .map(exchangeView)
}

function makeCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('')
}

export function createExchange(values, user) {
  const exchanges = all()
  let inviteCode = makeCode()
  while (exchanges.some((exchange) => exchange.inviteCode === inviteCode)) inviteCode = makeCode()
  const exchange = {
    ...values,
    id: crypto.randomUUID(),
    budget: Number(values.budget),
    inviteCode,
    organizerId: user.id,
    participants: [{ id: user.id, name: user.name, email: user.email }],
    drawStatus: 'not-drawn',
    assignments: null,
    drawVersion: 0,
    drawHistory: [],
    pendingRecoveryCandidate: null,
    redrawRequests: [],
    restrictions: [],
    restrictionRequests: [],
    restrictionsFinalized: false,
    restrictionsFinalizedAt: null,
    restrictionsFinalizedBy: null,
    departures: [],
    activity: [eventRecord('exchange-created', { userId: user.id, name: user.name })],
  }
  save([...exchanges, exchange])
  return exchangeView(exchange)
}

export function joinExchange(code, user) {
  const exchanges = all()
  const index = exchanges.findIndex((exchange) => exchange.inviteCode.toUpperCase() === code.trim().toUpperCase())
  if (index < 0) throw new Error('We could not find that invite code. Check it and try again.')
  const exchange = exchanges[index]
  if (exchange.closed || exchange.status === 'closed' || exchange.status === 'disbanded') throw new Error('This exchange is closed and can no longer be joined.')
  if (exchange.participants.some((person) => person.id === user.id)) {
    throw new Error('You are already part of this exchange.')
  }
  const participant = { id: user.id, name: user.name, email: user.email }
  const memberJoined = eventRecord('member-joined', { userId: user.id, name: user.name })
  const activity = [...exchange.activity, memberJoined]
  const candidateInvalidation = candidateInvalidationEvent(exchange, user, 'participants-changed', memberJoined.createdAt)
  if (candidateInvalidation) activity.push(candidateInvalidation)
  const previousDrawVersion = exchange.drawVersion || exchange.drawHistory?.length || 0
  const drawStatus = exchange.drawStatus === 'drawn' ? 'redraw-required' : exchange.drawStatus
  const assignments = drawStatus === 'redraw-required' ? null : exchange.assignments
  if (exchange.drawStatus === 'drawn') {
    activity.push(eventRecord('draw-invalidated', {
      userId: user.id,
      name: user.name,
      reason: 'participant-joined-after-draw',
      drawVersion: previousDrawVersion,
    }))
  }
  const updated = {
    ...exchange,
    participants: [...exchange.participants, participant],
    departures: exchange.departures.filter((departure) => departure.userId !== user.id),
    activity,
    drawStatus,
    assignments,
    pendingRecoveryCandidate: null,
    restrictionsFinalized: false,
    restrictionsFinalizedAt: null,
    restrictionsFinalizedBy: null,
  }
  exchanges[index] = updated
  save(exchanges)
  if (exchange.drawStatus === 'drawn' || exchange.drawStatus === 'redraw-required') {
    const noticeAt = new Date().toISOString()
    const affected = [...new Set([...updated.participants.map((person) => person.id), exchange.organizerId])]
    addPrivateNotifications(affected.map((userId) => ({
        userId,
        exchangeId: exchange.id,
        type: 'redraw-required',
        title: 'A fresh draw is needed',
        message: 'The participant list changed after the draw. The organiser needs to review the exchange before preparing new assignments.',
        href: `/exchange/${exchange.id}#draw`,
        createdAt: noticeAt,
      })))
  }
  // A new membership always starts with a fresh list, including legacy records
  // left behind by an older version of the leave flow.
  clearMembershipWishlist(exchange.id, user.id)
  return exchangeView(updated)
}

export function getExchange(id) {
  return exchangeView(exchangeRecord(id))
}

export function getExchangeForMember(id, userId) {
  const exchange = exchangeRecord(id)
  if (!exchange) return null
  const isActiveMember = exchange.participants.some((person) => person.id === userId)
  const isHistoricalMember = exchange.status === 'disbanded' && exchange.departures.some((person) => person.userId === userId)
  return isActiveMember || isHistoricalMember ? exchangeView(exchange) : null
}

export function getOwnAssignment(exchangeId) {
  const session = getSession()
  if (!session?.id) return { status: 'unauthenticated' }
  const exchange = exchangeRecord(exchangeId)
  if (!exchange) return { status: 'exchange-not-found' }
  if (exchange.status === 'disbanded' || exchange.status === 'closed' || exchange.closed) return { status: 'exchange-closed' }
  const participant = exchange.participants.find((person) => person.id === session.id)
  if (!participant) return { status: 'not-a-member' }
  if (exchange.drawStatus === 'redraw-required' || exchange.drawStatus === 'invalidated') return { status: 'redraw-required' }
  if (exchange.drawStatus !== 'drawn') return { status: 'not-drawn' }

  const assignment = exchange.assignments?.find((pair) => pair.giverId === session.id)
  const recipientParticipant = assignment && exchange.participants.find((person) => person.id === assignment.recipientId)
  if (!recipientParticipant) return { status: 'missing-assignment' }
  const profile = getProfileById(recipientParticipant.id)
  return {
    status: 'ready',
    drawVersion: exchange.drawVersion || exchange.drawHistory?.length || 1,
    recipient: {
      id: recipientParticipant.id,
      name: profile?.name || recipientParticipant.name || 'Your Secret Santa recipient',
      avatar: profile?.avatar || 'tree',
      avatarData: profile?.avatarData || '',
    },
  }
}

function recoveryRestrictionPairs(restrictions = []) {
  return restrictions.flatMap((restriction) => {
    if (restriction.giverId && restriction.recipientId) {
      return [`${restriction.giverId}:${restriction.recipientId}`]
    }
    const forward = `${restriction.fromParticipantId}:${restriction.toParticipantId}`
    return restriction.direction === 'bidirectional'
      ? [forward, `${restriction.toParticipantId}:${restriction.fromParticipantId}`]
      : [forward]
  }).sort()
}

function recoveryInputSignature(exchange) {
  const participants = exchange.participants.map((person) => person.id).sort()
  return JSON.stringify({ participants, restrictions: recoveryRestrictionPairs(exchange.restrictions) })
}

function validMatching(assignments, exchange) {
  const participantIds = exchange.participants.map((person) => person.id)
  if (!assignments || assignments.length !== participantIds.length) return false
  const expectedIds = new Set(participantIds)
  const giverIds = assignments.map((assignment) => assignment.giverId)
  const recipientIds = assignments.map((assignment) => assignment.recipientId)
  if (new Set(giverIds).size !== expectedIds.size || new Set(recipientIds).size !== expectedIds.size) return false
  if (giverIds.some((id) => !expectedIds.has(id)) || recipientIds.some((id) => !expectedIds.has(id))) return false
  const forbidden = new Set(recoveryRestrictionPairs(exchange.restrictions))
  return assignments.every((assignment) => (
    assignment.giverId !== assignment.recipientId && !forbidden.has(`${assignment.giverId}:${assignment.recipientId}`)
  ))
}

function recoveryOrganizer(exchange, userId) {
  if (exchange.status === 'disbanded' || exchange.closed) throw new Error('A closed exchange cannot prepare a recovery draw.')
  if (exchange.organizerId !== userId) throw new Error('Only the organiser can manage the recovery draw.')
  if (!exchange.participants.some((person) => person.id === userId)) throw new Error('The organiser must be an active participant.')
}

function recoverySummary(exchange) {
  const candidate = exchange.pendingRecoveryCandidate
  if (!candidate) {
    return {
      status: exchange.drawStatus,
      candidatePending: false,
      participantCount: exchange.participants.length,
      restrictionsFinalized: Boolean(exchange.restrictionsFinalized),
      matchingValid: null,
      createdAt: null,
    }
  }
  const currentInputsMatch = candidate.inputSignature === recoveryInputSignature(exchange)
  return {
    status: 'candidate-pending',
    candidatePending: true,
    participantCount: exchange.participants.length,
    restrictionsFinalized: Boolean(exchange.restrictionsFinalized),
    matchingValid: Boolean(exchange.restrictionsFinalized) && currentInputsMatch && validMatching(candidate.assignments, exchange),
    createdAt: candidate.createdAt,
  }
}

export function getRecoveryReview(exchangeId, userId) {
  const exchange = exchangeRecord(exchangeId)
  if (!exchange) throw new Error('This exchange could not be found.')
  recoveryOrganizer(exchange, userId)
  return recoverySummary(exchange)
}

export function prepareRecoveryDraw(exchangeId, user) {
  const exchanges = all()
  const index = exchanges.findIndex((exchange) => exchange.id === exchangeId)
  if (index < 0) throw new Error('This exchange could not be found.')
  const exchange = exchanges[index]
  recoveryOrganizer(exchange, user.id)
  if (exchange.drawStatus !== 'redraw-required') throw new Error('A recovery draw can only be prepared when a redraw is required.')
  if (exchange.pendingRecoveryCandidate) throw new Error('A replacement candidate is already waiting for review.')
  if (!exchange.restrictionsFinalized) throw new Error('Finalize restrictions before preparing the recovery draw.')
  if (exchange.participants.length < 2) throw new Error('At least two active participants are needed to prepare a recovery draw.')

  const assignments = findAssignments(exchange.participants, exchange.restrictions || [])
  if (!assignments || !validMatching(assignments, exchange)) {
    throw new Error('No valid replacement matching is possible with the remaining participants and finalised restrictions. The exchange remains in redraw-required state.')
  }
  const createdAt = new Date().toISOString()
  const drawVersion = (exchange.drawVersion || exchange.drawHistory?.length || 0) + 1
  const candidate = {
    id: crypto.randomUUID(),
    assignments,
    createdAt,
    drawVersion,
    inputSignature: recoveryInputSignature(exchange),
  }
  const updated = {
    ...exchange,
    pendingRecoveryCandidate: candidate,
    activity: [...exchange.activity, eventRecord('recovery-candidate-prepared', {
      candidateId: candidate.id,
      drawVersion,
      userId: user.id,
      name: user.name || exchange.participants.find((person) => person.id === user.id)?.name || 'The organiser',
      createdAt,
    })],
  }
  exchanges[index] = updated
  save(exchanges)
  return recoverySummary(updated)
}

export function discardRecoveryCandidate(exchangeId, user) {
  const exchanges = all()
  const index = exchanges.findIndex((exchange) => exchange.id === exchangeId)
  if (index < 0) throw new Error('This exchange could not be found.')
  const exchange = exchanges[index]
  recoveryOrganizer(exchange, user.id)
  if (exchange.drawStatus !== 'redraw-required' || !exchange.pendingRecoveryCandidate) {
    throw new Error('There is no pending recovery candidate to discard.')
  }
  const updated = {
    ...exchange,
    pendingRecoveryCandidate: null,
    activity: [...exchange.activity, eventRecord('recovery-candidate-discarded', {
      candidateId: exchange.pendingRecoveryCandidate.id,
      drawVersion: exchange.pendingRecoveryCandidate.drawVersion || (exchange.drawVersion || exchange.drawHistory?.length || 0) + 1,
      userId: user.id,
      name: user.name || exchange.participants.find((person) => person.id === user.id)?.name || 'The organiser',
    })],
  }
  exchanges[index] = updated
  save(exchanges)
  return exchangeView(updated)
}

export function approveRecoveryDraw(exchangeId, user) {
  const exchanges = all()
  const index = exchanges.findIndex((exchange) => exchange.id === exchangeId)
  if (index < 0) throw new Error('This exchange could not be found.')
  const exchange = exchanges[index]
  recoveryOrganizer(exchange, user.id)
  const candidate = exchange.pendingRecoveryCandidate
  if (exchange.drawStatus !== 'redraw-required' || !candidate) throw new Error('Prepare a recovery candidate before approving it.')
  if (!exchange.restrictionsFinalized || candidate.inputSignature !== recoveryInputSignature(exchange) || !validMatching(candidate.assignments, exchange)) {
    throw new Error('The candidate no longer matches the finalised participants and restrictions. Discard it and prepare a fresh candidate.')
  }

  const createdAt = new Date().toISOString()
  const drawVersion = (exchange.drawVersion || exchange.drawHistory?.length || 0) + 1
  const organizerName = user.name || exchange.participants.find((person) => person.id === user.id)?.name || 'The organiser'
  const updated = {
    ...exchange,
    drawStatus: 'drawn',
    assignments: candidate.assignments,
    pendingRecoveryCandidate: null,
    drawVersion,
    drawHistory: [...(exchange.drawHistory || []), {
      version: drawVersion,
      createdAt,
      initiatedById: user.id,
      initiatedByName: organizerName,
      reason: 'departure-recovery',
      candidateCreatedAt: candidate.createdAt,
    }],
    activity: [...exchange.activity, eventRecord('recovery-draw-approved', {
      userId: user.id,
      name: organizerName,
      drawVersion,
      reason: 'departure-recovery-approved',
      candidateId: candidate.id,
      createdAt,
    })],
  }
  exchanges[index] = updated
  save(exchanges)
  try {
    addDrawNotifications(exchange.id, exchange.participants, drawVersion, createdAt)
  } catch (error) {
    exchanges[index] = exchange
    save(exchanges)
    throw error
  }
  return exchangeView(updated)
}

export function transferOwnership(exchangeId, currentOwner, newOwnerId) {
  const exchanges = all()
  const index = exchanges.findIndex((exchange) => exchange.id === exchangeId)
  if (index < 0) throw new Error('This exchange could not be found.')

  const exchange = exchanges[index]
  if (exchange.status === 'disbanded' || exchange.closed) throw new Error('Ownership cannot be transferred for a disbanded exchange.')
  if (exchange.organizerId !== currentOwner.id) throw new Error('Only the current owner can transfer ownership.')
  if (!exchange.participants.some((person) => person.id === currentOwner.id)) throw new Error('The current owner must be an active participant.')
  const nextOwner = exchange.participants.find((person) => person.id === newOwnerId)
  if (!nextOwner) throw new Error('Choose an active participant to become the new owner.')
  if (nextOwner.id === currentOwner.id) throw new Error('Choose another active participant as the new owner.')

  const activity = eventRecord('ownership-transferred', {
    previousOwnerId: currentOwner.id,
    previousOwnerName: currentOwner.name || exchange.participants.find((person) => person.id === currentOwner.id)?.name,
    newOwnerId: nextOwner.id,
    newOwnerName: nextOwner.name,
  })
  const updated = { ...exchange, organizerId: nextOwner.id, activity: [...exchange.activity, activity] }
  exchanges[index] = updated
  save(exchanges)
  return exchangeView(updated)
}

export function disbandExchange(exchangeId, user) {
  const exchanges = all()
  const index = exchanges.findIndex((exchange) => exchange.id === exchangeId)
  if (index < 0) throw new Error('This exchange could not be found.')

  const exchange = exchanges[index]
  if (exchange.organizerId !== user.id) throw new Error('Only the current owner can disband this exchange.')
  if (exchange.status === 'disbanded') throw new Error('This exchange has already been disbanded.')

  const disbandedAt = new Date().toISOString()
  const activity = [...exchange.activity]
  const candidateInvalidation = candidateInvalidationEvent(exchange, user, 'exchange-closed', disbandedAt)
  if (candidateInvalidation) activity.push(candidateInvalidation)
  if (exchange.drawStatus === 'drawn') {
    activity.push(eventRecord('draw-invalidated', {
      userId: user.id,
      name: user.name || exchange.participants.find((person) => person.id === user.id)?.name || 'The organiser',
      reason: 'exchange-disbanded',
      drawVersion: exchange.drawVersion || exchange.drawHistory?.length || 1,
      createdAt: disbandedAt,
    }))
  }
  activity.push({
    id: crypto.randomUUID(),
    type: 'exchange-disbanded',
    userId: user.id,
    name: user.name || exchange.participants.find((person) => person.id === user.id)?.name,
    createdAt: disbandedAt,
  })
  const updated = {
    ...exchange,
    status: 'disbanded',
    closed: true,
    disbandedBy: user.id,
    disbandedAt,
    drawStatus: 'invalidated',
    assignments: null,
    pendingRecoveryCandidate: null,
    activity,
  }
  exchanges[index] = updated
  save(exchanges)
  return exchangeView(updated)
}

export function leaveExchange(exchangeId, user) {
  const exchanges = all()
  const index = exchanges.findIndex((exchange) => exchange.id === exchangeId)
  if (index < 0) throw new Error('This exchange could not be found.')

  const exchange = exchanges[index]
  if (exchange.status === 'disbanded' || exchange.closed) throw new Error('This exchange has been disbanded and cannot be changed.')
  if (exchange.organizerId === user.id) {
    throw new Error('Organisers cannot leave an exchange while members depend on it. Transfer ownership or close the exchange first.')
  }
  const member = exchange.participants.find((person) => person.id === user.id)
  if (!member) throw new Error('You are not an active participant in this exchange.')

  const previousDrawVersion = exchange.drawVersion || exchange.drawHistory?.length || (exchange.drawStatus === 'drawn' ? 1 : 0)
  const departure = eventRecord('member-left', {
    userId: user.id,
    name: user.name || member.name,
    ...(previousDrawVersion > 0 && { drawVersion: previousDrawVersion }),
  })
  const activity = [...exchange.activity, departure]
  const candidateInvalidation = candidateInvalidationEvent(exchange, user, 'participants-changed', departure.createdAt)
  if (candidateInvalidation) activity.push(candidateInvalidation)
  let drawStatus = exchange.drawStatus
  let assignments = exchange.assignments

  if (drawStatus === 'drawn') {
    drawStatus = 'redraw-required'
    assignments = null
    activity.push(eventRecord('draw-invalidated', {
      userId: user.id,
      name: user.name || member.name,
      reason: 'participant-left-after-draw',
      drawVersion: previousDrawVersion,
      createdAt: departure.createdAt,
    }))
  }

  const updated = {
    ...exchange,
    participants: exchange.participants.filter((person) => person.id !== user.id),
    departures: [...exchange.departures, { userId: user.id, name: user.name || member.name, leftAt: departure.createdAt }],
    activity,
    drawStatus,
    assignments,
    pendingRecoveryCandidate: null,
    restrictionsFinalized: false,
    restrictionsFinalizedAt: null,
    restrictionsFinalizedBy: null,
  }
  exchanges[index] = updated
  save(exchanges)
  if (drawStatus === 'redraw-required') {
    const noticeAt = departure.createdAt
    const recipients = [...new Set([...updated.participants.map((person) => person.id), exchange.organizerId])]
    addPrivateNotifications(recipients.map((userId) => ({
      userId,
      exchangeId: exchange.id,
      type: 'redraw-required',
      title: 'A participant left the exchange',
      message: `${departure.name} left “${exchange.name}”. The previous draw is invalid; the organiser will review members and restrictions before preparing a replacement.`,
      href: `/exchange/${exchange.id}#draw`,
      createdAt: noticeAt,
    })))
  }
  clearMembershipWishlist(exchange.id, user.id)
  return exchangeView(updated)
}

function shuffle(items) {
  const shuffled = [...items]
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1))
    ;[shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]]
  }
  return shuffled
}

function assignmentSignature(assignments) {
  return [...assignments].map(({ giverId, recipientId }) => `${giverId}:${recipientId}`).sort().join('|')
}

function findAssignments(participants, restrictions, previousAssignments = null) {
  const pairs = restrictions.flatMap((restriction) => {
    if (restriction.giverId && restriction.recipientId) {
      return [{ giverId: restriction.giverId, recipientId: restriction.recipientId }]
    }
    const directional = [{ giverId: restriction.fromParticipantId, recipientId: restriction.toParticipantId }]
    return restriction.direction === 'bidirectional'
      ? [...directional, { giverId: restriction.toParticipantId, recipientId: restriction.fromParticipantId }]
      : directional
  })
  const forbidden = new Set(pairs.map(({ giverId, recipientId }) => `${giverId}:${recipientId}`))
  const givers = shuffle(participants).sort((left, right) => {
    const options = (giver) => participants.filter((recipient) => recipient.id !== giver.id && !forbidden.has(`${giver.id}:${recipient.id}`)).length
    return options(left) - options(right)
  })
  const assignments = []
  const usedRecipients = new Set()

  function assign(index) {
    if (index === givers.length) {
      return !previousAssignments || assignmentSignature(assignments) !== assignmentSignature(previousAssignments)
    }
    const giver = givers[index]
    for (const recipient of shuffle(participants)) {
      if (recipient.id === giver.id || usedRecipients.has(recipient.id) || forbidden.has(`${giver.id}:${recipient.id}`)) continue
      usedRecipients.add(recipient.id)
      assignments[index] = { giverId: giver.id, recipientId: recipient.id }
      if (assign(index + 1)) return true
      usedRecipients.delete(recipient.id)
    }
    return false
  }

  return assign(0) ? assignments : null
}

export function runDraw(exchangeId, user) {
  const exchanges = all()
  const index = exchanges.findIndex((exchange) => exchange.id === exchangeId)
  if (index < 0) throw new Error('This exchange could not be found.')
  const exchange = exchanges[index]
  if (exchange.status === 'disbanded' || exchange.closed) throw new Error('A disbanded exchange cannot run a draw.')
  if (exchange.organizerId !== user.id) throw new Error('Only the organiser can run or redraw this exchange.')
  if (exchange.drawStatus === 'redraw-required') throw new Error('Prepare and approve a private recovery candidate before activating replacement assignments.')
  if (exchange.drawStatus === 'drawn') throw new Error('The draw is already complete.')
  if (exchange.participants.length < 2) throw new Error('At least two active participants are needed to run the draw.')
  if (!exchange.restrictionsFinalized) throw new Error('Finalize restrictions before running the draw.')

  const assignments = findAssignments(exchange.participants, exchange.restrictions || [])
  if (!assignments) throw new Error('No valid draw is possible with the current participants and restrictions.')

  const createdAt = new Date().toISOString()
  const drawVersion = (exchange.drawVersion || exchange.drawHistory?.length || 0) + 1
  const drawRecord = {
    version: drawVersion,
    createdAt,
    initiatedById: user.id,
    initiatedByName: user.name,
    reason: 'initial-draw',
  }
  const updated = {
    ...exchange,
    drawStatus: 'drawn',
    assignments,
    drawVersion,
    drawHistory: [...(exchange.drawHistory || []), drawRecord],
    activity: [...exchange.activity, eventRecord('draw-completed', { userId: user.id, name: user.name, drawVersion, createdAt })],
  }
  exchanges[index] = updated
  save(exchanges)
  return exchangeView(updated)
}

export function redrawExchange(exchangeId, user) {
  const exchanges = all()
  const index = exchanges.findIndex((exchange) => exchange.id === exchangeId)
  if (index < 0) throw new Error('This exchange could not be found.')
  const exchange = exchanges[index]
  if (exchange.status === 'disbanded' || exchange.closed) throw new Error('A disbanded exchange cannot be redrawn.')
  if (exchange.organizerId !== user.id) throw new Error('Only the organiser can redraw this exchange.')
  if (!exchange.participants.some((person) => person.id === user.id)) throw new Error('The organiser must be an active participant to redraw.')
  if (exchange.drawStatus !== 'drawn' || !exchange.assignments?.length) {
    throw new Error('A general redraw is available only when a valid draw is active.')
  }
  if (!exchange.restrictionsFinalized) throw new Error('Finalize restrictions before redrawing.')
  if (exchange.participants.length < 2) throw new Error('At least two active participants are needed to redraw.')

  // Generate and validate entirely in memory. Keep the current assignments
  // untouched if no different valid matching can be found.
  const assignments = findAssignments(exchange.participants, exchange.restrictions || [], exchange.assignments)
  if (!assignments) throw new Error('No different valid draw is possible with the current participants and restrictions. Your existing draw is unchanged.')

  const createdAt = new Date().toISOString()
  const drawVersion = (exchange.drawVersion || exchange.drawHistory?.length || 0) + 1
  const actorName = user.name || exchange.participants.find((person) => person.id === user.id)?.name || 'The organiser'
  const drawRecord = {
    version: drawVersion,
    createdAt,
    initiatedById: user.id,
    initiatedByName: actorName,
    reason: 'general-redraw',
  }
  const updated = {
    ...exchange,
    drawStatus: 'drawn',
    assignments,
    drawVersion,
    drawHistory: [...(exchange.drawHistory || []), drawRecord],
    activity: [...exchange.activity, eventRecord('draw-redone', {
      userId: user.id,
      name: actorName,
      drawVersion,
      reason: 'general-redraw',
      createdAt,
    })],
  }

  exchanges[index] = updated
  save(exchanges)
  try {
    addDrawNotifications(exchange.id, exchange.participants, drawVersion, createdAt)
  } catch (error) {
    exchanges[index] = exchange
    save(exchanges)
    throw error
  }
  return exchangeView(updated)
}
