import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { getSession, login, logout, register } from './auth.js'
import { approveRecoveryDraw, createExchange, disbandExchange, discardRecoveryCandidate, getExchange, getExchangeForMember, getOwnAssignment, getRecoveryReview, joinExchange, leaveExchange, listForUser, prepareRecoveryDraw, redrawExchange, runDraw, transferOwnership } from './exchanges.js'
import { inviteCodeFromSearch, createInvitationLink, protectedReturnTo } from '../utils/invitationLinks.js'
import { createRestriction, finalizeRestrictions } from './restrictions.js'
import { getNotifications } from './notifications.js'

const data = new Map()
globalThis.window = {
  location: { origin: 'http://localhost:5173' },
  localStorage: {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  },
}

beforeEach(() => data.clear())

const organizer = { id: 'organizer-1', name: 'Robin Organizer', email: 'robin@example.test' }
const member = { id: 'member-1', name: 'Piper Participant', email: 'piper@example.test' }
const friend = { id: 'friend-1', name: 'Jamie Friend', email: 'jamie@example.test' }

function makeExchange(user = organizer) {
  return createExchange({ name: 'Holly Jolly Swap', description: '', budget: 1000, currency: 'INR', date: '2026-12-24', wishlistDeadline: '' }, user)
}

function storedAssignments(exchangeId) {
  return JSON.parse(data.get('robloxie.exchanges')).find((item) => item.id === exchangeId)?.assignments || null
}

function storedExchange(exchangeId) {
  return JSON.parse(data.get('robloxie.exchanges')).find((item) => item.id === exchangeId)
}

describe('exchange invitations, membership and draws', () => {
  it('builds an origin-relative share link and accepts the code from that link', () => {
    const exchange = makeExchange()
    const link = createInvitationLink(exchange.inviteCode)
    const url = new URL(link)

    assert.equal(url.origin, 'http://localhost:5173')
    assert.equal(url.pathname, '/exchange/join')
    assert.equal(inviteCodeFromSearch(url.search), exchange.inviteCode)
    assert.equal(protectedReturnTo({ pathname: url.pathname, search: url.search, hash: '' }), `/exchange/join?code=${exchange.inviteCode}`)
    assert.equal(joinExchange(inviteCodeFromSearch(url.search), member).participants.length, 2)
  })

  it('keeps manual code entry case-insensitive, rejects unknown codes and duplicate members', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)

    assert.equal(joinExchange(` ${exchange.inviteCode.toLowerCase()} `, friend).participants.length, 3)
    assert.throws(() => joinExchange('NOTREAL', friend), /could not find that invite code/)
    assert.throws(() => joinExchange(exchange.inviteCode, member), /already part/)
  })

  it('removes membership before a draw without changing draw status or other exchanges', () => {
    const exchange = makeExchange()
    const otherExchange = makeExchange({ ...organizer, id: 'organizer-2' })
    joinExchange(exchange.inviteCode, member)
    joinExchange(otherExchange.inviteCode, member)

    const updated = leaveExchange(exchange.id, member)

    assert.equal(updated.drawStatus, 'not-drawn')
    assert.equal(updated.participants.some((person) => person.id === member.id), false)
    assert.equal(getExchangeForMember(exchange.id, member.id), null)
    assert.deepEqual(listForUser(member.id).map((item) => item.id), [otherExchange.id])
    assert.equal(updated.activity.at(-1).type, 'member-left')
    assert.equal(updated.activity.at(-1).name, member.name)
    assert.ok(updated.activity.at(-1).createdAt)
  })

  it('keeps a departed member out after login while preserving the owner’s exchange access', async () => {
    const owner = await register({ name: 'Alice', email: 'alice@example.test', password: 'alice-password-1' })
    const exchange = makeExchange(owner)
    logout()

    const participant = await register({ name: 'Bob', email: 'bob@example.test', password: 'bob-password-1' })
    joinExchange(exchange.inviteCode, participant)
    const afterLeave = leaveExchange(exchange.id, participant)
    assert.deepEqual(afterLeave.participants.map((person) => person.id), [owner.id])
    logout()

    const participantAgain = await login({ email: participant.email, password: 'bob-password-1' })
    assert.equal(getSession().id, participant.id)
    assert.deepEqual(listForUser(participantAgain.id), [])
    assert.equal(getExchange(exchange.id).id, exchange.id)
    assert.equal(getExchangeForMember(exchange.id, participantAgain.id), null)
    assert.equal(getExchange(exchange.id).activity.at(-1).type, 'member-left')

    logout()
    const ownerAgain = await login({ email: owner.email, password: 'alice-password-1' })
    const ownerView = getExchangeForMember(exchange.id, ownerAgain.id)
    assert.ok(ownerView)
    assert.equal(ownerView.organizerId, ownerAgain.id)
    assert.deepEqual(ownerView.participants.map((person) => person.id), [ownerAgain.id])
    assert.deepEqual(listForUser(ownerAgain.id).map((item) => item.id), [exchange.id])
  })

  it('prevents the organiser from leaving or deleting an exchange', () => {
    const exchange = makeExchange()

    assert.throws(() => leaveExchange(exchange.id, organizer), /Organisers cannot leave/)
    assert.ok(getExchangeForMember(exchange.id, organizer.id))
    assert.equal(getExchange(exchange.id).participants.length, 1)
  })

  it('rejects joining an exchange that has been closed', () => {
    const exchange = makeExchange()
    const stored = JSON.parse(data.get('robloxie.exchanges'))
    stored.find((item) => item.id === exchange.id).closed = true
    data.set('robloxie.exchanges', JSON.stringify(stored))

    assert.throws(() => joinExchange(exchange.inviteCode, member), /exchange is closed/)
  })

  it('transfers ownership only to an active participant and updates organiser permissions', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    finalizeRestrictions(exchange.id, organizer.id)
    const updated = transferOwnership(exchange.id, organizer, member.id)

    assert.equal(updated.organizerId, member.id)
    assert.equal(updated.participants.length, 2)
    assert.ok(getExchangeForMember(exchange.id, organizer.id))
    assert.ok(getExchangeForMember(exchange.id, member.id))
    assert.equal(updated.activity.at(-1).type, 'ownership-transferred')
    assert.equal(updated.activity.at(-1).previousOwnerName, organizer.name)
    assert.equal(updated.activity.at(-1).newOwnerName, member.name)
    assert.ok(updated.activity.at(-1).createdAt)
    assert.throws(() => transferOwnership(exchange.id, organizer, friend.id), /Only the current owner/)
    assert.throws(() => runDraw(exchange.id, organizer), /Only the organiser/)
    assert.equal(runDraw(exchange.id, member).drawStatus, 'drawn')
  })

  it('keeps a valid draw during ownership transfer and lets the former owner leave afterward', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    finalizeRestrictions(exchange.id, organizer.id)
    const drawn = runDraw(exchange.id, organizer)
    const originalAssignments = storedAssignments(exchange.id)
    const transferred = transferOwnership(exchange.id, organizer, member.id)

    assert.equal(transferred.drawStatus, 'drawn')
    assert.equal(drawn.assignments, null)
    assert.deepEqual(storedAssignments(exchange.id), originalAssignments)
    assert.throws(() => leaveExchange(exchange.id, member), /Organisers cannot leave/)
    const afterLeave = leaveExchange(exchange.id, organizer)
    assert.equal(afterLeave.participants.some((person) => person.id === organizer.id), false)
    assert.equal(afterLeave.drawStatus, 'redraw-required')
  })

  it('does not permit transferring ownership to a departed participant', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    leaveExchange(exchange.id, member)

    assert.throws(() => transferOwnership(exchange.id, organizer, member.id), /active participant/)
    assert.equal(getExchange(exchange.id).organizerId, organizer.id)
  })

  it('disbands an exchange for all members, invalidates its draw and preserves its history', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    const secondExchange = makeExchange({ ...organizer, id: 'organizer-2' })
    finalizeRestrictions(exchange.id, organizer.id)
    runDraw(exchange.id, organizer)

    assert.throws(() => disbandExchange(exchange.id, member), /Only the current owner/)
    const closed = disbandExchange(exchange.id, organizer)
    assert.equal(closed.status, 'disbanded')
    assert.equal(closed.closed, true)
    assert.equal(closed.drawStatus, 'invalidated')
    assert.equal(closed.assignments, null)
    assert.equal(closed.disbandedBy, organizer.id)
    assert.ok(closed.disbandedAt)
    const invalidation = closed.activity.find((event) => event.type === 'draw-invalidated')
    assert.equal(invalidation.reason, 'exchange-disbanded')
    assert.equal(invalidation.drawVersion, 1)
    assert.equal(invalidation.createdAt, closed.disbandedAt)
    assert.equal(closed.activity.at(-1).type, 'exchange-disbanded')
    assert.equal(closed.activity.at(-1).name, organizer.name)
    assert.ok(getExchangeForMember(exchange.id, member.id))
    assert.equal(getExchange(secondExchange.id).status, undefined)
    assert.equal(listForUser(organizer.id).find((item) => item.id === exchange.id).status, 'disbanded')
    assert.throws(() => joinExchange(exchange.inviteCode, friend), /closed and can no longer be joined/)
    assert.throws(() => runDraw(exchange.id, organizer), /disbanded exchange/)
    assert.throws(() => disbandExchange(exchange.id, organizer), /already been disbanded/)
  })

  it('keeps transfer and disband activity in local storage when the exchange is reloaded', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    transferOwnership(exchange.id, organizer, member.id)
    disbandExchange(exchange.id, member)

    const loaded = getExchange(exchange.id)
    assert.deepEqual(loaded.activity.map((event) => event.type), ['exchange-created', 'member-joined', 'ownership-transferred', 'exchange-disbanded'])
    assert.equal(loaded.activity.at(-2).previousOwnerId, organizer.id)
    assert.equal(loaded.activity.at(-2).newOwnerId, member.id)
  })

  it('invalidates a completed draw on departure, hides the candidate, and activates only after organiser approval', () => {
    const exchange = makeExchange()
    const extra = { id: 'friend-2', name: 'Taylor Guest', email: 'taylor@example.test' }
    joinExchange(exchange.inviteCode, member)
    joinExchange(exchange.inviteCode, friend)
    joinExchange(exchange.inviteCode, extra)
    const stored = JSON.parse(data.get('robloxie.exchanges'))
    const target = stored.find((item) => item.id === exchange.id)
    target.restrictions = [{ giverId: member.id, recipientId: friend.id }]
    data.set('robloxie.exchanges', JSON.stringify(stored))
    finalizeRestrictions(exchange.id, organizer.id)

    assert.throws(() => runDraw(exchange.id, member), /Only the organiser/)
    const initialDraw = runDraw(exchange.id, organizer)
    const initialAssignments = storedAssignments(exchange.id)
    assert.equal(initialDraw.drawStatus, 'drawn')
    assert.equal(initialDraw.assignments, null)
    assert.equal(initialAssignments.length, 4)
    assert.equal(initialAssignments.some((assignment) => assignment.giverId === assignment.recipientId), false)
    assert.equal(initialAssignments.some((assignment) => assignment.giverId === member.id && assignment.recipientId === friend.id), false)

    const afterLeave = leaveExchange(exchange.id, member)
    assert.equal(afterLeave.drawStatus, 'redraw-required')
    assert.equal(afterLeave.assignments, null)
    assert.equal(getExchangeForMember(exchange.id, member.id), null)
    assert.ok(afterLeave.activity.some((event) => event.type === 'member-left' && event.name === member.name))
    assert.ok(afterLeave.activity.some((event) => event.type === 'draw-invalidated' && event.reason === 'participant-left-after-draw'))
    assert.equal(afterLeave.pendingRecoveryCandidate, undefined)
    assert.equal(getExchange(exchange.id).pendingRecoveryCandidate, undefined)
    assert.throws(() => runDraw(exchange.id, organizer), /private recovery candidate/)
    assert.throws(() => prepareRecoveryDraw(exchange.id, friend), /Only the organiser/)
    for (const participant of afterLeave.participants) {
      data.set('robloxie.session', JSON.stringify({ id: participant.id }))
      assert.equal(getNotifications().some((notice) => notice.type === 'redraw-required'), true)
    }

    createRestriction(exchange.id, organizer.id, friend.id, extra.id, 'directional')
    finalizeRestrictions(exchange.id, organizer.id)
    const prepared = prepareRecoveryDraw(exchange.id, organizer)
    assert.equal(prepared.status, 'candidate-pending')
    assert.equal(prepared.participantCount, 3)
    assert.equal(prepared.restrictionsFinalized, true)
    assert.equal(prepared.matchingValid, true)
    assert.equal('assignments' in prepared, false)
    assert.equal(getExchange(exchange.id).drawStatus, 'redraw-required')
    assert.equal(storedAssignments(exchange.id), null)
    assert.equal(storedExchange(exchange.id).pendingRecoveryCandidate.assignments.length, 3)
    assert.equal(getRecoveryReview(exchange.id, organizer.id).matchingValid, true)
    data.set('robloxie.session', JSON.stringify({ id: organizer.id }))
    assert.equal(getOwnAssignment(exchange.id).status, 'redraw-required')
    data.set('robloxie.session', JSON.stringify({ id: friend.id }))
    assert.equal(getOwnAssignment(exchange.id).status, 'redraw-required')
    data.set('robloxie.session', JSON.stringify({ id: organizer.id }))

    const redrawn = approveRecoveryDraw(exchange.id, organizer)
    const replacementAssignments = storedAssignments(exchange.id)
    const remainingIds = new Set(redrawn.participants.map((person) => person.id))
    assert.equal(redrawn.drawStatus, 'drawn')
    assert.equal(redrawn.assignments, null)
    assert.equal(replacementAssignments.length, 3)
    assert.equal(replacementAssignments.every((assignment) => remainingIds.has(assignment.giverId) && remainingIds.has(assignment.recipientId)), true)
    assert.equal(replacementAssignments.some((assignment) => assignment.giverId === assignment.recipientId), false)
    assert.equal(replacementAssignments.some((assignment) => assignment.giverId === friend.id && assignment.recipientId === extra.id), false)
    assert.ok(redrawn.activity.some((event) => event.type === 'recovery-draw-approved' && event.reason === 'departure-recovery-approved'))
    assert.equal(redrawn.drawHistory.at(-1).reason, 'departure-recovery')
    assert.equal(JSON.stringify(redrawn.drawHistory).includes('giverId'), false)
    for (const participant of redrawn.participants) {
      data.set('robloxie.session', JSON.stringify({ id: participant.id }))
      assert.equal(getOwnAssignment(exchange.id).status, 'ready')
      assert.equal(getNotifications().some((notice) => notice.type === 'new-assignments-released'), true)
    }
  })

  it('returns only the authenticated participant’s own recipient and sanitizes public exchange views', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    joinExchange(exchange.inviteCode, friend)
    finalizeRestrictions(exchange.id, organizer.id)
    const drawn = runDraw(exchange.id, organizer)
    const mapping = storedAssignments(exchange.id)

    data.set('robloxie.session', JSON.stringify({ id: organizer.id }))
    const organizerAssignment = getOwnAssignment(exchange.id)
    const expectedOrganizerPair = mapping.find((pair) => pair.giverId === organizer.id)
    assert.equal(organizerAssignment.status, 'ready')
    assert.equal(organizerAssignment.recipient.id, expectedOrganizerPair.recipientId)
    assert.equal(organizerAssignment.recipient.name, getExchange(exchange.id).participants.find((person) => person.id === expectedOrganizerPair.recipientId).name)
    assert.deepEqual(Object.keys(organizerAssignment.recipient).sort(), ['avatar', 'avatarData', 'id', 'name'])
    assert.equal(drawn.assignments, null)
    assert.equal(getExchange(exchange.id).assignments, null)
    assert.equal(getExchangeForMember(exchange.id, organizer.id).assignments, null)
    assert.equal(listForUser(organizer.id).every((item) => item.assignments === null), true)
    assert.equal(JSON.stringify(getExchangeForMember(exchange.id, organizer.id)).includes('giverId'), false)

    data.set('robloxie.session', JSON.stringify({ id: member.id }))
    const memberAssignment = getOwnAssignment(exchange.id)
    const expectedMemberPair = mapping.find((pair) => pair.giverId === member.id)
    assert.equal(memberAssignment.status, 'ready')
    assert.equal(memberAssignment.recipient.id, expectedMemberPair.recipientId)
    assert.notEqual(memberAssignment.recipient.id, organizerAssignment.recipient.id)
    assert.equal(getOwnAssignment.length, 1)
  })

  it('handles pre-draw, invalidated, non-member, missing-assignment and logged-out states', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    data.set('robloxie.session', JSON.stringify({ id: organizer.id }))
    assert.equal(getOwnAssignment(exchange.id).status, 'not-drawn')

    joinExchange(exchange.inviteCode, friend)
    finalizeRestrictions(exchange.id, organizer.id)
    runDraw(exchange.id, organizer)
    let stored = JSON.parse(data.get('robloxie.exchanges'))
    stored.find((item) => item.id === exchange.id).assignments = storedAssignments(exchange.id).filter((pair) => pair.giverId !== organizer.id)
    data.set('robloxie.exchanges', JSON.stringify(stored))
    assert.equal(getOwnAssignment(exchange.id).status, 'missing-assignment')

    stored = JSON.parse(data.get('robloxie.exchanges'))
    stored.find((item) => item.id === exchange.id).assignments = storedAssignments(exchange.id)
    data.set('robloxie.exchanges', JSON.stringify(stored))
    leaveExchange(exchange.id, member)
    assert.equal(getOwnAssignment(exchange.id).status, 'redraw-required')

    data.set('robloxie.session', JSON.stringify({ id: friend.id }))
    assert.equal(getOwnAssignment(exchange.id).status, 'redraw-required')
    data.set('robloxie.session', JSON.stringify({ id: 'not-a-member' }))
    assert.equal(getOwnAssignment(exchange.id).status, 'not-a-member')
    data.delete('robloxie.session')
    assert.equal(getOwnAssignment(exchange.id).status, 'unauthenticated')
    data.set('robloxie.session', JSON.stringify({ id: organizer.id }))
    assert.equal(getOwnAssignment('missing-exchange').status, 'exchange-not-found')
  })

  it('allows only the organiser to make a general redraw and releases a private fresh assignment to each member', () => {
    const exchange = makeExchange()
    const extra = { id: 'friend-2', name: 'Taylor Guest', email: 'taylor@example.test' }
    joinExchange(exchange.inviteCode, member)
    joinExchange(exchange.inviteCode, friend)
    joinExchange(exchange.inviteCode, extra)
    createRestriction(exchange.id, organizer.id, member.id, extra.id, 'directional')
    finalizeRestrictions(exchange.id, organizer.id)
    runDraw(exchange.id, organizer)
    const original = storedAssignments(exchange.id)

    assert.throws(() => redrawExchange(exchange.id, member), /Only the organiser/)
    const updated = redrawExchange(exchange.id, organizer)
    const replacement = storedAssignments(exchange.id)
    const activeIds = new Set(updated.participants.map((participant) => participant.id))
    assert.equal(updated.drawStatus, 'drawn')
    assert.equal(updated.assignments, null)
    assert.equal(updated.drawVersion, 2)
    assert.notDeepEqual(replacement, original)
    assert.equal(replacement.length, activeIds.size)
    assert.equal(new Set(replacement.map((assignment) => assignment.giverId)).size, activeIds.size)
    assert.equal(new Set(replacement.map((assignment) => assignment.recipientId)).size, activeIds.size)
    assert.equal(replacement.every((assignment) => activeIds.has(assignment.giverId) && activeIds.has(assignment.recipientId) && assignment.giverId !== assignment.recipientId), true)
    assert.equal(replacement.some((assignment) => assignment.giverId === member.id && assignment.recipientId === extra.id), false)
    assert.deepEqual(updated.drawHistory.at(-1), {
      version: 2,
      createdAt: updated.drawHistory.at(-1).createdAt,
      initiatedById: organizer.id,
      initiatedByName: organizer.name,
      reason: 'general-redraw',
    })
    assert.equal(updated.activity.at(-1).createdAt, updated.drawHistory.at(-1).createdAt)
    assert.equal(JSON.stringify(updated.drawHistory).includes('giverId'), false)
    assert.equal(JSON.stringify(updated.activity.at(-1)).includes('recipientId'), false)
    assert.equal(JSON.stringify(getExchange(exchange.id)).includes('giverId'), false)

    for (const participant of updated.participants) {
      data.set('robloxie.session', JSON.stringify({ id: participant.id }))
      assert.equal(getNotifications().length, 1)
      assert.equal(getNotifications()[0].type, 'new-assignments-released')
      assert.equal(getNotifications()[0].href, `/exchange/${exchange.id}#draw`)
      assert.equal(getNotifications()[0].drawVersion, 2)
      assert.equal(JSON.stringify(getNotifications()).includes('recipientId'), false)
      const ownAssignment = getOwnAssignment(exchange.id)
      assert.equal(ownAssignment.status, 'ready')
      assert.ok(replacement.some((assignment) => assignment.giverId === participant.id && assignment.recipientId === ownAssignment.recipient.id))
    }
    data.set('robloxie.session', JSON.stringify({ id: 'unrelated-user' }))
    assert.deepEqual(getNotifications(), [])
  })

  it('requires finalised restrictions and preserves an active draw when no distinct valid matching exists', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    finalizeRestrictions(exchange.id, organizer.id)
    runDraw(exchange.id, organizer)
    const oldAssignments = storedAssignments(exchange.id)
    const oldVersion = getExchange(exchange.id).drawVersion

    const stored = JSON.parse(data.get('robloxie.exchanges'))
    stored.find((item) => item.id === exchange.id).restrictionsFinalized = false
    data.set('robloxie.exchanges', JSON.stringify(stored))
    assert.throws(() => redrawExchange(exchange.id, organizer), /Finalize restrictions/)
    assert.deepEqual(storedAssignments(exchange.id), oldAssignments)

    const finalized = JSON.parse(data.get('robloxie.exchanges'))
    finalized.find((item) => item.id === exchange.id).restrictionsFinalized = true
    data.set('robloxie.exchanges', JSON.stringify(finalized))
    assert.throws(() => redrawExchange(exchange.id, organizer), /No different valid draw/)
    assert.deepEqual(storedAssignments(exchange.id), oldAssignments)
    assert.equal(getExchange(exchange.id).drawVersion, oldVersion)
    data.set('robloxie.session', JSON.stringify({ id: organizer.id }))
    assert.deepEqual(getNotifications(), [])
  })

  it('preserves the active draw when restrictions make every replacement matching impossible', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    joinExchange(exchange.inviteCode, friend)
    finalizeRestrictions(exchange.id, organizer.id)
    runDraw(exchange.id, organizer)
    const oldAssignments = storedAssignments(exchange.id)
    createRestriction(exchange.id, organizer.id, organizer.id, member.id, 'bidirectional')
    createRestriction(exchange.id, organizer.id, member.id, friend.id, 'bidirectional')
    createRestriction(exchange.id, organizer.id, friend.id, organizer.id, 'bidirectional')
    finalizeRestrictions(exchange.id, organizer.id)

    assert.throws(() => redrawExchange(exchange.id, organizer), /No different valid draw/)
    assert.deepEqual(storedAssignments(exchange.id), oldAssignments)
    assert.equal(getExchange(exchange.id).drawStatus, 'drawn')
    assert.equal(getExchange(exchange.id).drawVersion, 1)
    assert.equal(getExchange(exchange.id).drawHistory.length, 1)
  })

  it('keeps dropout recovery separate from general redraw and requires approval after candidate cancellation', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    joinExchange(exchange.inviteCode, friend)
    finalizeRestrictions(exchange.id, organizer.id)
    runDraw(exchange.id, organizer)
    leaveExchange(exchange.id, member)

    assert.throws(() => redrawExchange(exchange.id, organizer), /only when a valid draw is active/)
    assert.equal(getExchange(exchange.id).drawStatus, 'redraw-required')
    assert.equal(storedAssignments(exchange.id), null)
    finalizeRestrictions(exchange.id, organizer.id)
    prepareRecoveryDraw(exchange.id, organizer)
    discardRecoveryCandidate(exchange.id, organizer)
    assert.equal(getExchange(exchange.id).drawStatus, 'redraw-required')
    assert.equal(storedAssignments(exchange.id), null)
    assert.throws(() => runDraw(exchange.id, organizer), /private recovery candidate/)
    prepareRecoveryDraw(exchange.id, organizer)
    approveRecoveryDraw(exchange.id, organizer)
    assert.equal(getExchange(exchange.id).drawHistory.at(-1).reason, 'departure-recovery')
  })

  it('keeps dropout recovery invalidated when no matching satisfies finalised restrictions', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    joinExchange(exchange.inviteCode, friend)
    finalizeRestrictions(exchange.id, organizer.id)
    runDraw(exchange.id, organizer)
    leaveExchange(exchange.id, member)
    createRestriction(exchange.id, organizer.id, organizer.id, friend.id, 'bidirectional')
    finalizeRestrictions(exchange.id, organizer.id)

    assert.throws(() => prepareRecoveryDraw(exchange.id, organizer), /No valid replacement matching/)
    assert.equal(getExchange(exchange.id).drawStatus, 'redraw-required')
    assert.equal(storedAssignments(exchange.id), null)
    assert.equal(storedExchange(exchange.id).pendingRecoveryCandidate, null)
  })
})
