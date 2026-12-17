import { readStorage, writeStorage } from './storage.js'

const EXCHANGE_KEY = 'exchanges'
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
    drawStatus: 'not-drawn', assignments: null, restrictions: [], activity: [], departures: [],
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
    exchange.drawStatus === undefined || exchange.assignments === undefined ||
    exchange.restrictions === undefined || exchange.activity === undefined || exchange.departures === undefined
  ))
  const normalized = exchanges.map(normalize)
  if (needsMigration) writeStorage(EXCHANGE_KEY, normalized)
  return normalized
}

function save(exchanges) {
  writeStorage(EXCHANGE_KEY, exchanges)
}

function eventRecord(type, details) {
  return { id: crypto.randomUUID(), type, createdAt: new Date().toISOString(), ...details }
}

export function listForUser(userId) {
  return all().filter((exchange) => exchange.participants.some((person) => person.id === userId))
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
    restrictions: [],
    departures: [],
    activity: [eventRecord('exchange-created', { userId: user.id, name: user.name })],
  }
  save([...exchanges, exchange])
  return exchange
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
  const activity = [...exchange.activity, eventRecord('member-joined', { userId: user.id, name: user.name })]
  const drawStatus = exchange.drawStatus === 'drawn' ? 'redraw-required' : exchange.drawStatus
  const assignments = drawStatus === 'redraw-required' ? null : exchange.assignments
  if (exchange.drawStatus === 'drawn') {
    activity.push(eventRecord('draw-invalidated', {
      userId: user.id,
      name: user.name,
      reason: 'participant-joined-after-draw',
    }))
  }
  const updated = {
    ...exchange,
    participants: [...exchange.participants, participant],
    departures: exchange.departures.filter((departure) => departure.userId !== user.id),
    activity,
    drawStatus,
    assignments,
  }
  exchanges[index] = updated
  save(exchanges)
  return updated
}

export function getExchange(id) {
  return all().find((exchange) => exchange.id === id) || null
}

export function getExchangeForMember(id, userId) {
  const exchange = getExchange(id)
  if (!exchange) return null
  const isActiveMember = exchange.participants.some((person) => person.id === userId)
  const isHistoricalMember = exchange.status === 'disbanded' && exchange.departures.some((person) => person.userId === userId)
  return isActiveMember || isHistoricalMember ? exchange : null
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
  return updated
}

export function disbandExchange(exchangeId, user) {
  const exchanges = all()
  const index = exchanges.findIndex((exchange) => exchange.id === exchangeId)
  if (index < 0) throw new Error('This exchange could not be found.')

  const exchange = exchanges[index]
  if (exchange.organizerId !== user.id) throw new Error('Only the current owner can disband this exchange.')
  if (exchange.status === 'disbanded') throw new Error('This exchange has already been disbanded.')

  const disbandedAt = new Date().toISOString()
  const updated = {
    ...exchange,
    status: 'disbanded',
    closed: true,
    disbandedBy: user.id,
    disbandedAt,
    drawStatus: 'invalidated',
    assignments: null,
    activity: [...exchange.activity, {
      id: crypto.randomUUID(),
      type: 'exchange-disbanded',
      userId: user.id,
      name: user.name || exchange.participants.find((person) => person.id === user.id)?.name,
      createdAt: disbandedAt,
    }],
  }
  exchanges[index] = updated
  save(exchanges)
  return updated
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

  const departure = eventRecord('member-left', { userId: user.id, name: user.name || member.name })
  const activity = [...exchange.activity, departure]
  let drawStatus = exchange.drawStatus
  let assignments = exchange.assignments

  if (drawStatus === 'drawn') {
    drawStatus = 'redraw-required'
    assignments = null
    activity.push(eventRecord('draw-invalidated', {
      userId: user.id,
      name: user.name || member.name,
      reason: 'participant-left-after-draw',
    }))
  }

  const updated = {
    ...exchange,
    participants: exchange.participants.filter((person) => person.id !== user.id),
    departures: [...exchange.departures, { userId: user.id, name: user.name || member.name, leftAt: departure.createdAt }],
    activity,
    drawStatus,
    assignments,
  }
  exchanges[index] = updated
  save(exchanges)
  return updated
}

function shuffle(items) {
  const shuffled = [...items]
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1))
    ;[shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]]
  }
  return shuffled
}

function findAssignments(participants, restrictions) {
  const forbidden = new Set(restrictions.map(({ giverId, recipientId }) => `${giverId}:${recipientId}`))
  const givers = shuffle(participants).sort((left, right) => {
    const options = (giver) => participants.filter((recipient) => recipient.id !== giver.id && !forbidden.has(`${giver.id}:${recipient.id}`)).length
    return options(left) - options(right)
  })
  const assignments = []
  const usedRecipients = new Set()

  function assign(index) {
    if (index === givers.length) return true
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
  if (exchange.drawStatus === 'drawn') throw new Error('The draw is already complete.')
  if (exchange.participants.length < 2) throw new Error('At least two active participants are needed to run the draw.')

  const assignments = findAssignments(exchange.participants, exchange.restrictions)
  if (!assignments) throw new Error('No valid draw is possible with the current participants and restrictions.')

  const wasRedraw = exchange.drawStatus === 'redraw-required'
  const updated = {
    ...exchange,
    drawStatus: 'drawn',
    assignments,
    activity: [...exchange.activity, eventRecord(wasRedraw ? 'draw-redone' : 'draw-completed', { userId: user.id, name: user.name })],
  }
  exchanges[index] = updated
  save(exchanges)
  return updated
}
