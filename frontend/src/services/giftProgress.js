import { getSession } from './auth.js'
import { getExchangeForMember, getOwnAssignment } from './exchanges.js'
import { readStorage, writeStorage } from './storage.js'

const GIFT_PROGRESS_KEY = 'giftProgress'
export const GIFT_PROGRESS_UPDATED_EVENT = 'robloxie:gift-progress-updated'

export const GIFT_PROGRESS_STATUSES = [
  { value: 'not-started', label: 'Not started' },
  { value: 'purchased', label: 'Purchased' },
  { value: 'packed', label: 'Packed' },
  { value: 'delivered', label: 'Delivered' },
]

const VALID_STATUSES = new Set(GIFT_PROGRESS_STATUSES.map(({ value }) => value))
const EMPTY_COUNTS = {
  totalGifts: 0,
  notStarted: 0,
  purchased: 0,
  packed: 0,
  delivered: 0,
}

function notifyGiftProgressUpdated() {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(GIFT_PROGRESS_UPDATED_EVENT))
  }
}

function progressRecords() {
  const records = readStorage(GIFT_PROGRESS_KEY, [])
  return Array.isArray(records) ? records : []
}

function isActiveMember(exchange, userId) {
  return Boolean(exchange)
    && exchange.participants?.some((participant) => participant.id === userId)
    && exchange.status !== 'disbanded'
    && exchange.status !== 'closed'
    && !exchange.closed
}

function currentGiverContext(exchangeId) {
  const userId = getSession()?.id
  if (!userId) return null

  const exchange = getExchangeForMember(exchangeId, userId)
  if (!isActiveMember(exchange, userId)) return null

  const assignment = getOwnAssignment(exchangeId)
  if (assignment.status !== 'ready') return null

  return { userId, drawVersion: assignment.drawVersion }
}

function requireCurrentGiver(exchangeId) {
  if (!getSession()?.id) throw new Error('Sign in to update gift progress.')

  const context = currentGiverContext(exchangeId)
  if (!context) throw new Error('A valid active assignment is required to update gift progress.')
  return context
}

function currentProgressRecord(exchangeId, giverId, drawVersion) {
  return progressRecords().slice().reverse().find((record) => (
    record.exchangeId === exchangeId
    && record.giverId === giverId
    && record.drawVersion === drawVersion
  ))
}

export function getOwnGiftProgress(exchangeId) {
  const context = currentGiverContext(exchangeId)
  if (!context) return null

  const record = currentProgressRecord(exchangeId, context.userId, context.drawVersion)
  const status = VALID_STATUSES.has(record?.status) ? record.status : 'not-started'
  return {
    drawVersion: context.drawVersion,
    status,
    updatedAt: VALID_STATUSES.has(record?.status) ? record.updatedAt : null,
  }
}

export function updateOwnGiftProgress(exchangeId, status) {
  if (!VALID_STATUSES.has(status)) throw new Error('Choose a valid gift progress status.')
  const { userId, drawVersion } = requireCurrentGiver(exchangeId)
  const updatedAt = new Date().toISOString()
  const record = { exchangeId, giverId: userId, drawVersion, status, updatedAt }
  const records = progressRecords().filter((existing) => !(
    existing.exchangeId === exchangeId
    && existing.giverId === userId
    && existing.drawVersion === drawVersion
  ))
  writeStorage(GIFT_PROGRESS_KEY, [...records, record])
  notifyGiftProgressUpdated()
  return { drawVersion, status, updatedAt }
}

export function getGiftProgressSummary(exchangeId) {
  const userId = getSession()?.id
  if (!userId) throw new Error('Sign in to view gift progress.')

  const exchange = getExchangeForMember(exchangeId, userId)
  if (!isActiveMember(exchange, userId) || exchange.organizerId !== userId) {
    throw new Error('Only the active organiser can view gift progress totals.')
  }
  if (exchange.drawStatus !== 'drawn') return null

  const drawVersion = exchange.drawVersion || exchange.drawHistory?.length || 1
  const giverIds = [...new Set(exchange.participants.map((participant) => participant.id))]
  const records = progressRecords()
  const counts = { ...EMPTY_COUNTS, totalGifts: giverIds.length }

  for (const giverId of giverIds) {
    const record = [...records].reverse().find((item) => (
      item.exchangeId === exchangeId
      && item.giverId === giverId
      && item.drawVersion === drawVersion
    ))
    const status = VALID_STATUSES.has(record?.status) ? record.status : 'not-started'
    if (status === 'not-started') counts.notStarted += 1
    else counts[status] += 1
  }

  return counts
}
