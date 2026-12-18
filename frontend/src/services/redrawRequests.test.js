import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { createExchange, getExchange, getExchangeForMember, joinExchange, listForUser, runDraw } from './exchanges.js'
import { getNotifications } from './notifications.js'
import {
  approveRedrawRequest,
  cancelRedrawRequest,
  createRedrawRequest,
  getRedrawRequestData,
  rejectRedrawRequest,
} from './redrawRequests.js'
import { finalizeRestrictions } from './restrictions.js'

const data = new Map()
globalThis.window = {
  localStorage: {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  },
}

beforeEach(() => data.clear())

const organizer = { id: 'organizer-1', name: 'Robin Organizer', email: 'robin@example.test' }
const alice = { id: 'alice-1', name: 'Alice Member', email: 'alice@example.test' }
const bob = { id: 'bob-1', name: 'Bob Member', email: 'bob@example.test' }

function makeDrawnExchange() {
  const exchange = createExchange({ name: 'Holiday Request Test', budget: 100, currency: 'INR', date: '2027-12-24' }, organizer)
  joinExchange(exchange.inviteCode, alice)
  joinExchange(exchange.inviteCode, bob)
  finalizeRestrictions(exchange.id, organizer.id)
  runDraw(exchange.id, organizer)
  return exchange
}

function storedExchange(exchangeId) {
  return JSON.parse(data.get('robloxie.exchanges')).find((exchange) => exchange.id === exchangeId)
}

function signInAs(userId) {
  data.set('robloxie.session', JSON.stringify({ id: userId }))
}

describe('private redraw requests', () => {
  it('creates exchange-scoped requests, supports optional reasons and exposes them only to their requester and organiser', () => {
    const exchange = makeDrawnExchange()
    const first = createRedrawRequest(exchange.id, alice.id, 'Please consider a fresh draw.')
    const second = createRedrawRequest(exchange.id, bob.id)

    assert.equal(first.status, 'pending')
    assert.equal(first.reason, 'Please consider a fresh draw.')
    assert.equal(second.reason, '')
    assert.equal('email' in first, false)
    assert.equal('password' in first, false)
    signInAs(alice.id)
    assert.deepEqual(getRedrawRequestData(exchange.id).requests.map((request) => request.id), [first.id])
    signInAs(bob.id)
    assert.deepEqual(getRedrawRequestData(exchange.id).requests.map((request) => request.id), [second.id])
    signInAs(organizer.id)
    assert.equal(getRedrawRequestData(exchange.id).requests.length, 2)
    assert.equal(getExchange(exchange.id).redrawRequests, undefined)
    assert.equal(getExchangeForMember(exchange.id, alice.id).redrawRequests, undefined)
    assert.equal(listForUser(alice.id).some((item) => 'redrawRequests' in item), false)
    assert.equal(storedExchange(exchange.id).drawStatus, 'drawn')
    assert.ok(storedExchange(exchange.id).assignments)

    data.set('robloxie.session', JSON.stringify({ id: organizer.id }))
    assert.equal(getNotifications().filter((notice) => notice.type === 'redraw-request-received').length, 2)
    assert.equal(JSON.stringify(getNotifications()).includes('Please consider a fresh draw.'), false)
    data.set('robloxie.session', JSON.stringify({ id: alice.id }))
    assert.equal(getNotifications().length, 0)
    signInAs('not-a-member')
    assert.throws(() => getRedrawRequestData(exchange.id), /active exchange participant/)
  })

  it('prevents duplicate pending requests and rejects invalid membership and reason data', () => {
    const exchange = makeDrawnExchange()
    createRedrawRequest(exchange.id, alice.id)

    assert.throws(() => createRedrawRequest(exchange.id, alice.id, 'Another request'), /already have a pending/)
    assert.throws(() => createRedrawRequest(exchange.id, 'inactive-user'), /active exchange participant/)
    assert.throws(() => createRedrawRequest(exchange.id, bob.id, 42), /must be text/)
    assert.throws(() => createRedrawRequest(exchange.id, bob.id, 'x'.repeat(501)), /under 500 characters/)
    signInAs('inactive-user')
    assert.throws(() => getRedrawRequestData(exchange.id), /active exchange participant/)
  })

  it('allows requesters to cancel only their own pending request', () => {
    const exchange = makeDrawnExchange()
    const request = createRedrawRequest(exchange.id, alice.id)
    assert.throws(() => cancelRedrawRequest(exchange.id, bob.id, request.id), /only cancel your own/)
    const cancelled = cancelRedrawRequest(exchange.id, alice.id, request.id)
    assert.equal(cancelled.status, 'cancelled')
    assert.throws(() => cancelRedrawRequest(exchange.id, alice.id, request.id), /Only a pending/)
    const replacement = createRedrawRequest(exchange.id, alice.id)
    assert.equal(replacement.status, 'pending')
  })

  it('allows only the organiser to approve or reject and never executes or invalidates the draw', () => {
    const exchange = makeDrawnExchange()
    const first = createRedrawRequest(exchange.id, alice.id, 'A private reason')
    const second = createRedrawRequest(exchange.id, bob.id)
    const assignmentsBefore = storedExchange(exchange.id).assignments
    const versionBefore = storedExchange(exchange.id).drawVersion

    assert.throws(() => approveRedrawRequest(exchange.id, alice.id, first.id), /Only the organiser/)
    assert.throws(() => rejectRedrawRequest(exchange.id, bob.id, second.id), /Only the organiser/)
    const approved = approveRedrawRequest(exchange.id, organizer.id, first.id)
    const rejected = rejectRedrawRequest(exchange.id, organizer.id, second.id)

    assert.equal(approved.status, 'approved')
    assert.equal(approved.reviewedBy, organizer.id)
    assert.equal(rejected.status, 'rejected')
    assert.equal(storedExchange(exchange.id).drawStatus, 'drawn')
    assert.deepEqual(storedExchange(exchange.id).assignments, assignmentsBefore)
    assert.equal(storedExchange(exchange.id).drawVersion, versionBefore)
    assert.equal(getExchange(exchange.id).assignments, null)
    signInAs(alice.id)
    assert.equal(getRedrawRequestData(exchange.id).requests[0].status, 'approved')
    signInAs(bob.id)
    assert.equal(getRedrawRequestData(exchange.id).requests[0].status, 'rejected')

    data.set('robloxie.session', JSON.stringify({ id: alice.id }))
    assert.deepEqual(getNotifications().map((notice) => notice.type), ['redraw-request-approved'])
    assert.equal(getNotifications()[0].href, `/exchange/${exchange.id}#draw`)
    assert.equal(getNotifications()[0].message.includes('current draw remains active'), true)
    data.set('robloxie.session', JSON.stringify({ id: bob.id }))
    assert.deepEqual(getNotifications().map((notice) => notice.type), ['redraw-request-rejected'])
  })

  it('keeps requests isolated by exchange and rejects submissions when no active draw exists', () => {
    const exchange = makeDrawnExchange()
    const other = createExchange({ name: 'Other Gift Circle', budget: 50, currency: 'INR', date: '2027-12-25' }, organizer)
    joinExchange(other.inviteCode, alice)
    const request = createRedrawRequest(exchange.id, alice.id)

    signInAs(alice.id)
    assert.deepEqual(getRedrawRequestData(other.id).requests, [])
    assert.throws(() => createRedrawRequest(other.id, alice.id), /valid draw is active/)
    signInAs(organizer.id)
    assert.equal(getRedrawRequestData(exchange.id).requests[0].id, request.id)
  })
})
