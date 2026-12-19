import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { setSessionForTesting } from './auth.js'
import { approveRecoveryDraw, createExchange, discardRecoveryCandidate, getExchange, getOwnAssignment, getRecoveryReview, joinExchange, leaveExchange, prepareRecoveryDraw, redrawExchange, runDraw } from './exchanges.js'
import { getNotifications } from './notifications.js'
import { createRestriction, finalizeRestrictions } from './restrictions.js'
import { getDrawHistoryEvents } from '../utils/drawHistory.js'

const storage = new Map()
globalThis.window = {
  localStorage: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  },
}

beforeEach(() => {
  storage.clear()
  setSessionForTesting(null)
})

const owner = { id: 'owner', name: 'Owner', email: 'owner@example.test' }
const leaver = { id: 'leaver', name: 'Leaver', email: 'leaver@example.test' }
const memberA = { id: 'member-a', name: 'Member A', email: 'a@example.test' }
const memberB = { id: 'member-b', name: 'Member B', email: 'b@example.test' }

function exchangeWithMembers(members = [leaver, memberA, memberB]) {
  const exchange = createExchange({ name: 'Recovery Circle', budget: 100, currency: 'INR', date: '2027-12-24' }, owner)
  for (const member of members) joinExchange(exchange.inviteCode, member)
  finalizeRestrictions(exchange.id, owner.id)
  runDraw(exchange.id, owner)
  return exchange
}

function savedExchange(exchangeId) {
  return JSON.parse(storage.get('robloxie.exchanges')).find((exchange) => exchange.id === exchangeId)
}

function signIn(userId) {
  const knownUser = [owner, leaver, memberA, memberB].find((user) => user.id === userId)
  setSessionForTesting(knownUser || { id: userId })
}

describe('dropout recovery draw approval', () => {
  it('invalidates previous assignments immediately and privately notifies the organiser and remaining members', () => {
    const exchange = exchangeWithMembers()
    const oldAssignments = savedExchange(exchange.id).assignments
    const initialDraw = getExchange(exchange.id).activity.find((event) => event.type === 'draw-completed')
    assert.ok(initialDraw)
    assert.equal(initialDraw.drawVersion, 1)
    assert.equal(initialDraw.userId, owner.id)
    assert.equal(initialDraw.createdAt, getExchange(exchange.id).drawHistory[0].createdAt)
    const updated = leaveExchange(exchange.id, leaver)

    assert.equal(updated.drawStatus, 'redraw-required')
    assert.equal(updated.assignments, null)
    assert.equal(getExchange(exchange.id).pendingRecoveryCandidate, undefined)
    assert.equal(savedExchange(exchange.id).pendingRecoveryCandidate, null)
    assert.notEqual(oldAssignments.length, 0)
    assert.ok(updated.activity.some((event) => event.type === 'draw-invalidated' && event.reason === 'participant-left-after-draw'))
    const drawTimeline = getDrawHistoryEvents(updated.drawHistory, updated.activity)
    assert.ok(drawTimeline.some((event) => event.kind === 'draw-invalidated'))
    assert.equal(drawTimeline.some((event) => event.kind === 'participant-departed'), false)
    const departure = updated.activity.find((event) => event.type === 'member-left')
    const invalidation = updated.activity.find((event) => event.type === 'draw-invalidated')
    assert.equal(departure.userId, leaver.id)
    assert.equal(departure.drawVersion, 1)
    assert.ok(departure.createdAt)
    assert.equal(invalidation.drawVersion, 1)
    assert.ok(invalidation.createdAt)
    for (const participant of updated.participants) {
      signIn(participant.id)
      assert.equal(getOwnAssignment(exchange.id).status, 'redraw-required')
      assert.ok(getNotifications().some((notice) => notice.type === 'redraw-required'))
    }
    assert.throws(() => prepareRecoveryDraw(exchange.id, memberA), /Only the organiser/)
    assert.throws(() => redrawExchange(exchange.id, owner), /only when a valid draw is active/)
  })

  it('prepares a private valid candidate and activates it only after organiser approval', () => {
    const exchange = exchangeWithMembers()
    leaveExchange(exchange.id, leaver)
    createRestriction(exchange.id, owner.id, memberA.id, memberB.id, 'directional')
    finalizeRestrictions(exchange.id, owner.id)

    const summary = prepareRecoveryDraw(exchange.id, owner)
    assert.deepEqual({ status: summary.status, participantCount: summary.participantCount, restrictionsFinalized: summary.restrictionsFinalized, matchingValid: summary.matchingValid }, {
      status: 'candidate-pending', participantCount: 3, restrictionsFinalized: true, matchingValid: true,
    })
    assert.equal('assignments' in summary, false)
    assert.equal(getExchange(exchange.id).drawStatus, 'redraw-required')
    assert.equal(getExchange(exchange.id).pendingRecoveryCandidate, undefined)
    assert.equal(savedExchange(exchange.id).assignments, null)
    const candidate = savedExchange(exchange.id).pendingRecoveryCandidate.assignments
    const storedCandidate = savedExchange(exchange.id).pendingRecoveryCandidate
    const prepared = getExchange(exchange.id).activity.find((event) => event.type === 'recovery-candidate-prepared')
    assert.equal(prepared.candidateId, storedCandidate.id)
    assert.equal(prepared.drawVersion, 2)
    assert.equal(prepared.userId, owner.id)
    assert.equal(prepared.createdAt, storedCandidate.createdAt)
    assert.equal(JSON.stringify(prepared).includes('giverId'), false)
    assert.equal(JSON.stringify(prepared).includes('recipientId'), false)
    assert.equal(candidate.length, 3)
    assert.equal(candidate.some((pair) => pair.giverId === memberA.id && pair.recipientId === memberB.id), false)
    assert.equal(JSON.stringify(getRecoveryReview(exchange.id, owner.id)).includes('giverId'), false)

    signIn(owner.id)
    assert.equal(getOwnAssignment(exchange.id).status, 'redraw-required')
    signIn(memberA.id)
    assert.equal(getOwnAssignment(exchange.id).status, 'redraw-required')
    const active = approveRecoveryDraw(exchange.id, owner)
    assert.equal(active.drawStatus, 'drawn')
    assert.equal(active.assignments, null)
    assert.equal(active.drawHistory.at(-1).reason, 'departure-recovery')
    const approval = active.activity.at(-1)
    assert.equal(approval.type, 'recovery-draw-approved')
    assert.equal(approval.drawVersion, 2)
    assert.equal(approval.userId, owner.id)
    assert.equal(approval.candidateId, prepared.candidateId)
    assert.equal(approval.createdAt, active.drawHistory.at(-1).createdAt)
    assert.equal(JSON.stringify(active.drawHistory).includes('recipientId'), false)
    assert.equal(savedExchange(exchange.id).pendingRecoveryCandidate, null)
    for (const participant of active.participants) {
      signIn(participant.id)
      assert.equal(getOwnAssignment(exchange.id).status, 'ready')
      assert.ok(getNotifications().some((notice) => notice.type === 'new-assignments-released'))
    }
  })

  it('discarding a candidate returns to recovery-required and does not activate assignments', () => {
    const exchange = exchangeWithMembers([leaver, memberA])
    leaveExchange(exchange.id, leaver)
    finalizeRestrictions(exchange.id, owner.id)
    prepareRecoveryDraw(exchange.id, owner)

    discardRecoveryCandidate(exchange.id, owner)
    const discardedEvent = getExchange(exchange.id).activity.at(-1)
    assert.equal(discardedEvent.type, 'recovery-candidate-discarded')
    assert.equal(discardedEvent.userId, owner.id)
    assert.ok(discardedEvent.createdAt)
    assert.equal(getExchange(exchange.id).drawStatus, 'redraw-required')
    assert.equal(savedExchange(exchange.id).assignments, null)
    assert.equal(savedExchange(exchange.id).pendingRecoveryCandidate, null)
    assert.throws(() => runDraw(exchange.id, owner), /private recovery candidate/)
  })

  it('keeps the invalidated state if restrictions make matching impossible', () => {
    const exchange = exchangeWithMembers([leaver, memberA])
    leaveExchange(exchange.id, leaver)
    createRestriction(exchange.id, owner.id, owner.id, memberA.id, 'bidirectional')
    finalizeRestrictions(exchange.id, owner.id)

    assert.throws(() => prepareRecoveryDraw(exchange.id, owner), /No valid replacement matching/)
    assert.equal(getExchange(exchange.id).drawStatus, 'redraw-required')
    assert.equal(savedExchange(exchange.id).assignments, null)
    assert.equal(savedExchange(exchange.id).pendingRecoveryCandidate, null)
    assert.equal(getExchange(exchange.id).activity.some((event) => event.type === 'recovery-candidate-prepared'), false)
  })

  it('normalizes missing draw history without removing activity or inventing events', () => {
    const exchange = createExchange({ name: 'Legacy Circle', budget: 100, currency: 'INR', date: '2027-12-24' }, owner)
    const stored = JSON.parse(storage.get('robloxie.exchanges'))
    const record = stored.find((item) => item.id === exchange.id)
    delete record.drawHistory
    storage.set('robloxie.exchanges', JSON.stringify(stored))

    const normalized = getExchange(exchange.id)
    assert.deepEqual(normalized.drawHistory, [])
    assert.deepEqual(normalized.activity.map((event) => event.type), ['exchange-created'])
    assert.deepEqual(savedExchange(exchange.id).drawHistory, [])
  })

  it('records candidate invalidation when participant or restriction inputs change', () => {
    const exchange = exchangeWithMembers()
    leaveExchange(exchange.id, leaver)
    finalizeRestrictions(exchange.id, owner.id)
    prepareRecoveryDraw(exchange.id, owner)
    const firstCandidate = savedExchange(exchange.id).pendingRecoveryCandidate
    createRestriction(exchange.id, owner.id, owner.id, memberA.id, 'directional')

    const restrictionInvalidation = getExchange(exchange.id).activity.at(-1)
    assert.equal(restrictionInvalidation.type, 'recovery-candidate-invalidated')
    assert.equal(restrictionInvalidation.candidateId, firstCandidate.id)
    assert.equal(restrictionInvalidation.drawVersion, firstCandidate.drawVersion)
    assert.equal(restrictionInvalidation.userId, owner.id)
    assert.equal(restrictionInvalidation.reason, 'restrictions-changed')
    assert.ok(restrictionInvalidation.createdAt)
    assert.equal(savedExchange(exchange.id).pendingRecoveryCandidate, null)

    finalizeRestrictions(exchange.id, owner.id)
    prepareRecoveryDraw(exchange.id, owner)
    const nextCandidate = savedExchange(exchange.id).pendingRecoveryCandidate
    const lateMember = { id: 'late-member', name: 'Late Member', email: 'late@example.test' }
    joinExchange(exchange.inviteCode, lateMember)
    const membershipInvalidation = getExchange(exchange.id).activity.at(-1)
    assert.equal(membershipInvalidation.type, 'recovery-candidate-invalidated')
    assert.equal(membershipInvalidation.candidateId, nextCandidate.id)
    assert.equal(membershipInvalidation.drawVersion, nextCandidate.drawVersion)
    assert.equal(membershipInvalidation.reason, 'participants-changed')
    assert.equal(savedExchange(exchange.id).pendingRecoveryCandidate, null)
  })
})
