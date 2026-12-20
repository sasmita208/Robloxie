import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { createExchange, joinExchange, runDraw } from './exchanges.js'
import {
  approveRestrictionRequest,
  cancelRestrictionRequest,
  createRestriction,
  createRestrictionRequest,
  finalizeRestrictions,
  getRestrictionData,
  rejectRestrictionRequest,
  removeRestriction,
  reopenRestrictions,
} from './restrictions.js'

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
const carol = { id: 'carol-1', name: 'Carol Member', email: 'carol@example.test' }

function makeExchange() {
  const exchange = createExchange({ name: 'Restriction Test', budget: 100, currency: 'INR', date: '2027-12-24' }, organizer)
  joinExchange(exchange.inviteCode, alice)
  joinExchange(exchange.inviteCode, bob)
  return exchange
}

function makePairExchange(name) {
  const exchange = createExchange({ name, budget: 100, currency: 'INR', date: '2027-12-24' }, organizer)
  joinExchange(exchange.inviteCode, alice)
  return exchange
}

function storedAssignments(exchangeId) {
  return JSON.parse(data.get('robloxie.exchanges')).find((item) => item.id === exchangeId)?.assignments || null
}

describe('restriction requests and approval', () => {
  it('keeps requests exchange-scoped and private to the requester and organiser', () => {
    const exchange = makeExchange()
    const otherExchange = createExchange({ name: 'Another exchange', budget: 50, currency: 'INR', date: '2027-12-25' }, organizer)
    joinExchange(otherExchange.inviteCode, alice)
    const request = createRestrictionRequest(exchange.id, alice.id, bob.id, 'We share a household.')

    assert.equal(request.status, 'pending')
    assert.equal(request.requesterName, alice.name)
    assert.equal(request.requestedParticipantName, bob.name)
    assert.equal('email' in request, false)
    assert.equal('password' in request, false)
    assert.deepEqual(getRestrictionData(exchange.id, alice.id).requests.map((item) => item.id), [request.id])
    assert.deepEqual(getRestrictionData(exchange.id, bob.id).requests, [])
    assert.equal(getRestrictionData(exchange.id, organizer.id).requests.length, 1)
    assert.deepEqual(getRestrictionData(otherExchange.id, alice.id).requests, [])
    assert.throws(() => createRestrictionRequest(exchange.id, alice.id, bob.id), /already have a pending request/)
    assert.throws(() => createRestrictionRequest(exchange.id, alice.id, alice.id), /cannot request a restriction against yourself/)
    assert.throws(() => createRestrictionRequest(exchange.id, 'inactive-id', bob.id), /active participant/)
  })

  it('allows requesters to cancel only their own pending requests', () => {
    const exchange = makeExchange()
    const first = createRestrictionRequest(exchange.id, alice.id, bob.id)
    const second = createRestrictionRequest(exchange.id, bob.id, alice.id)

    assert.throws(() => cancelRestrictionRequest(exchange.id, bob.id, first.id), /only cancel your own/)
    assert.equal(cancelRestrictionRequest(exchange.id, alice.id, first.id).status, 'cancelled')
    assert.throws(() => cancelRestrictionRequest(exchange.id, alice.id, first.id), /Only a pending request/)
    assert.equal(getRestrictionData(exchange.id, organizer.id).requests.find((item) => item.id === second.id).status, 'pending')
  })

  it('allows only the organiser to approve or reject and requires an explicit direction', () => {
    const exchange = makeExchange()
    const request = createRestrictionRequest(exchange.id, alice.id, bob.id, 'Private reason')
    assert.throws(() => approveRestrictionRequest(exchange.id, alice.id, request.id, 'directional'), /Only the organiser/)
    assert.throws(() => rejectRestrictionRequest(exchange.id, bob.id, request.id), /Only the organiser/)
    assert.throws(() => approveRestrictionRequest(exchange.id, organizer.id, request.id, 'unknown'), /Choose a directional or bidirectional/)
    assert.equal(getRestrictionData(exchange.id, alice.id).requests[0].status, 'pending')

    const approved = approveRestrictionRequest(exchange.id, organizer.id, request.id, 'bidirectional')
    assert.equal(approved.status, 'approved')
    assert.equal(approved.direction, 'bidirectional')
    assert.ok(approved.reviewedAt)
    assert.equal(getRestrictionData(exchange.id, alice.id).activeRestrictions.length, 0)
    const organizerView = getRestrictionData(exchange.id, organizer.id)
    assert.equal(organizerView.activeRestrictions.length, 1)
    assert.equal(organizerView.activeRestrictions[0].direction, 'bidirectional')
    assert.equal(organizerView.isFinalized, false)
    assert.throws(() => approveRestrictionRequest(exchange.id, organizer.id, request.id, 'directional'), /no longer pending/)
  })

  it('rejects pending requests without adding them to active restrictions', () => {
    const exchange = makeExchange()
    const request = createRestrictionRequest(exchange.id, alice.id, bob.id, 'No thank you')
    assert.equal(rejectRestrictionRequest(exchange.id, organizer.id, request.id).status, 'rejected')
    assert.equal(getRestrictionData(exchange.id, organizer.id).activeRestrictions.length, 0)
    assert.equal(getRestrictionData(exchange.id, alice.id).requests[0].status, 'rejected')
  })

  it('supports organiser-created restrictions, rejects invalid and duplicate pairs, and requires refinalising changes', () => {
    const exchange = makeExchange()
    assert.throws(() => createRestriction(exchange.id, alice.id, alice.id, bob.id, 'directional'), /Only the organiser/)
    assert.throws(() => createRestriction(exchange.id, organizer.id, alice.id, alice.id, 'directional'), /cannot restrict a participant from themselves/)
    assert.throws(() => createRestriction(exchange.id, organizer.id, alice.id, 'inactive-id', 'directional'), /Both people must be active/)

    const restriction = createRestriction(exchange.id, organizer.id, alice.id, bob.id, 'directional')
    assert.equal(getRestrictionData(exchange.id, organizer.id).activeRestrictions.length, 1)
    assert.equal(finalizeRestrictions(exchange.id, organizer.id).isFinalized, true)
    assert.equal(getRestrictionData(exchange.id, organizer.id).isFinalized, true)
    assert.throws(() => createRestriction(exchange.id, organizer.id, alice.id, bob.id, 'directional'), /already covers/)
    assert.throws(() => createRestriction(exchange.id, organizer.id, alice.id, bob.id, 'bidirectional'), /already covers/)
    assert.throws(() => createRestriction(exchange.id, organizer.id, bob.id, alice.id, 'bidirectional'), /already covers/)

    removeRestriction(exchange.id, organizer.id, restriction.id)
    assert.equal(getRestrictionData(exchange.id, organizer.id).activeRestrictions.length, 0)
    assert.equal(getRestrictionData(exchange.id, organizer.id).isFinalized, false)
    assert.throws(() => finalizeRestrictions(exchange.id, alice.id), /Only the organiser/)
    assert.equal(finalizeRestrictions(exchange.id, organizer.id).isFinalized, true)
    assert.equal(reopenRestrictions(exchange.id, organizer.id).isFinalized, false)
  })

  it('requires finalisation before draws and applies only active finalised restrictions', () => {
    const exchange = makePairExchange('Pending Is Not Active')
    const pending = createRestrictionRequest(exchange.id, alice.id, organizer.id)
    assert.throws(() => runDraw(exchange.id, organizer), /Finalize restrictions/)
    finalizeRestrictions(exchange.id, organizer.id)
    const pendingDraw = runDraw(exchange.id, organizer)
    assert.equal(pendingDraw.assignments, null)
    assert.equal(storedAssignments(exchange.id).some((pair) => pair.giverId === alice.id && pair.recipientId === organizer.id), true)
    assert.equal(pendingDraw.restrictions.length, 0)
    assert.equal(pending.status, 'pending')
  })

  it('applies bidirectional approved restrictions to matching and leaves rejected requests inactive', () => {
    const directionalExchange = makeExchange()
    const directional = createRestriction(directionalExchange.id, organizer.id, alice.id, bob.id, 'directional')
    assert.equal(directional.direction, 'directional')
    finalizeRestrictions(directionalExchange.id, organizer.id)
    const directionalDraw = runDraw(directionalExchange.id, organizer)
    assert.equal(directionalDraw.assignments, null)
    assert.equal(storedAssignments(directionalExchange.id).some((pair) => pair.giverId === alice.id && pair.recipientId === bob.id), false)

    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, carol)
    const request = createRestrictionRequest(exchange.id, alice.id, bob.id)
    approveRestrictionRequest(exchange.id, organizer.id, request.id, 'bidirectional')
    assert.throws(() => runDraw(exchange.id, organizer), /Finalize restrictions/)
    finalizeRestrictions(exchange.id, organizer.id)
    const drawn = runDraw(exchange.id, organizer)
    assert.equal(drawn.assignments, null)
    const bidirectionalAssignments = storedAssignments(exchange.id)
    assert.equal(bidirectionalAssignments.some((pair) => pair.giverId === alice.id && pair.recipientId === bob.id), false)
    assert.equal(bidirectionalAssignments.some((pair) => pair.giverId === bob.id && pair.recipientId === alice.id), false)

    const rejectedExchange = makePairExchange('Rejected Only')
    const rejected = createRestrictionRequest(rejectedExchange.id, alice.id, organizer.id)
    rejectRestrictionRequest(rejectedExchange.id, organizer.id, rejected.id)
    finalizeRestrictions(rejectedExchange.id, organizer.id)
    const rejectedDraw = runDraw(rejectedExchange.id, organizer)
    assert.equal(rejectedDraw.assignments, null)
    assert.equal(storedAssignments(rejectedExchange.id).some((pair) => pair.giverId === alice.id && pair.recipientId === organizer.id), true)
    assert.equal(storedAssignments(rejectedExchange.id).some((pair) => pair.giverId === organizer.id && pair.recipientId === alice.id), true)
  })
})
