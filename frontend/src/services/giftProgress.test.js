import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { setSessionForTesting } from './auth.js'
import { getGiftProgressSummary, getOwnGiftProgress, GIFT_PROGRESS_STATUSES, GIFT_PROGRESS_UPDATED_EVENT, updateOwnGiftProgress } from './giftProgress.js'

const data = new Map()
const dispatchedEvents = []
globalThis.window = {
  localStorage: {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  },
  dispatchEvent: (event) => {
    dispatchedEvents.push(event.type)
    return true
  },
}

const giverIds = ['giver-a', 'giver-b', 'giver-c', 'giver-d']

beforeEach(() => {
  data.clear()
  dispatchedEvents.length = 0
  setUser('giver-a')
  saveExchange()
})

function setUser(userId) {
  setSessionForTesting({ id: userId })
}

function makeExchange({
  participants = giverIds,
  drawStatus = 'drawn',
  drawVersion = 1,
  organizerId = 'giver-a',
  assignments = participants.map((giverId, index) => ({
    giverId,
    recipientId: participants[(index + 1) % participants.length],
  })),
} = {}) {
  return {
    id: 'exchange-1',
    name: 'Holiday Exchange',
    organizerId,
    participants: participants.map((id) => ({ id, name: id })),
    status: 'active',
    closed: false,
    drawStatus,
    drawVersion,
    drawHistory: [{ version: drawVersion, createdAt: '2026-12-10T12:00:00.000Z' }],
    assignments,
    activity: [],
    departures: [],
  }
}

function saveExchange(exchange = makeExchange()) {
  data.set('robloxie.exchanges', JSON.stringify([exchange]))
}

describe('gift progress', () => {
  it('notifies same-tab views after a successful progress update', () => {
    updateOwnGiftProgress('exchange-1', 'purchased')
    assert.deepEqual(dispatchedEvents, [GIFT_PROGRESS_UPDATED_EVENT])
  })

  it('supports all statuses and stores only giver progress metadata', () => {
    for (const { value } of GIFT_PROGRESS_STATUSES) {
      const updated = updateOwnGiftProgress('exchange-1', value)
      assert.equal(updated.status, value)
      assert.equal(updated.drawVersion, 1)
      assert.ok(Number.isFinite(Date.parse(updated.updatedAt)))
      assert.deepEqual(getOwnGiftProgress('exchange-1'), updated)
    }

    const records = JSON.parse(data.get('robloxie.giftProgress'))
    assert.equal(records.length, 1)
    assert.deepEqual(Object.keys(records[0]).sort(), [
      'drawVersion', 'exchangeId', 'giverId', 'status', 'updatedAt',
    ])
    assert.equal(records[0].giverId, 'giver-a')
    assert.equal(JSON.stringify(records).includes('recipientId'), false)
    assert.equal(JSON.stringify(records).includes('giver-b'), false)
  })

  it('allows only signed-in members with a valid active assignment to update', () => {
    assert.equal(updateOwnGiftProgress('exchange-1', 'purchased').status, 'purchased')

    setUser('not-a-member')
    assert.throws(() => updateOwnGiftProgress('exchange-1', 'packed'), /valid active assignment/)

    setUser('giver-b')
    saveExchange(makeExchange({ assignments: [] }))
    assert.throws(() => updateOwnGiftProgress('exchange-1', 'packed'), /valid active assignment/)
  })

  it('returns aggregate counts only to the organiser', () => {
    const statuses = ['not-started', 'purchased', 'packed', 'delivered']
    giverIds.forEach((giverId, index) => {
      setUser(giverId)
      updateOwnGiftProgress('exchange-1', statuses[index])
    })

    setUser('giver-a')
    const summary = getGiftProgressSummary('exchange-1')
    assert.deepEqual(summary, {
      totalGifts: 4,
      notStarted: 1,
      purchased: 1,
      packed: 1,
      delivered: 1,
    })
    assert.deepEqual(Object.keys(summary).sort(), ['delivered', 'notStarted', 'packed', 'purchased', 'totalGifts'])
    assert.equal(JSON.stringify(summary).includes('giver-'), false)
    assert.equal(JSON.stringify(summary).includes('recipient'), false)

    setUser('giver-b')
    assert.throws(() => getGiftProgressSummary('exchange-1'), /active organiser/)
  })

  it('ignores previous draw progress and rejects updates after draw invalidation', () => {
    updateOwnGiftProgress('exchange-1', 'delivered')
    saveExchange(makeExchange({ drawVersion: 2 }))

    assert.deepEqual(getOwnGiftProgress('exchange-1'), {
      drawVersion: 2,
      status: 'not-started',
      updatedAt: null,
    })
    assert.deepEqual(getGiftProgressSummary('exchange-1'), {
      totalGifts: 4,
      notStarted: 4,
      purchased: 0,
      packed: 0,
      delivered: 0,
    })

    saveExchange(makeExchange({ drawStatus: 'redraw-required', drawVersion: 2 }))
    assert.equal(getOwnGiftProgress('exchange-1'), null)
    assert.equal(getGiftProgressSummary('exchange-1'), null)
    assert.throws(() => updateOwnGiftProgress('exchange-1', 'packed'), /valid active assignment/)
  })

  it('rejects unknown status values', () => {
    assert.throws(() => updateOwnGiftProgress('exchange-1', 'shipped'), /valid gift progress status/)
  })
})
