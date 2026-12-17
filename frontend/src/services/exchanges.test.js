import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { getSession, login, logout, register } from './auth.js'
import { createExchange, disbandExchange, getExchange, getExchangeForMember, joinExchange, leaveExchange, listForUser, runDraw, transferOwnership } from './exchanges.js'
import { inviteCodeFromSearch, createInvitationLink, protectedReturnTo } from '../utils/invitationLinks.js'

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
    const drawn = runDraw(exchange.id, organizer)
    const transferred = transferOwnership(exchange.id, organizer, member.id)

    assert.equal(transferred.drawStatus, 'drawn')
    assert.deepEqual(transferred.assignments, drawn.assignments)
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
    runDraw(exchange.id, organizer)

    assert.throws(() => disbandExchange(exchange.id, member), /Only the current owner/)
    const closed = disbandExchange(exchange.id, organizer)
    assert.equal(closed.status, 'disbanded')
    assert.equal(closed.closed, true)
    assert.equal(closed.drawStatus, 'invalidated')
    assert.equal(closed.assignments, null)
    assert.equal(closed.disbandedBy, organizer.id)
    assert.ok(closed.disbandedAt)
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

  it('invalidates a completed draw on departure and requires organiser-approved redraw', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    joinExchange(exchange.inviteCode, friend)
    const stored = JSON.parse(data.get('robloxie.exchanges'))
    const target = stored.find((item) => item.id === exchange.id)
    target.restrictions = [{ giverId: member.id, recipientId: friend.id }]
    data.set('robloxie.exchanges', JSON.stringify(stored))

    assert.throws(() => runDraw(exchange.id, member), /Only the organiser/)
    const initialDraw = runDraw(exchange.id, organizer)
    assert.equal(initialDraw.drawStatus, 'drawn')
    assert.equal(initialDraw.assignments.length, 3)
    assert.equal(initialDraw.assignments.some((assignment) => assignment.giverId === assignment.recipientId), false)
    assert.equal(initialDraw.assignments.some((assignment) => assignment.giverId === member.id && assignment.recipientId === friend.id), false)

    const afterLeave = leaveExchange(exchange.id, member)
    assert.equal(afterLeave.drawStatus, 'redraw-required')
    assert.equal(afterLeave.assignments, null)
    assert.equal(getExchangeForMember(exchange.id, member.id), null)
    assert.ok(afterLeave.activity.some((event) => event.type === 'member-left' && event.name === member.name))
    assert.ok(afterLeave.activity.some((event) => event.type === 'draw-invalidated' && event.reason === 'participant-left-after-draw'))
    assert.throws(() => runDraw(exchange.id, friend), /Only the organiser/)

    const redrawn = runDraw(exchange.id, organizer)
    const remainingIds = new Set(redrawn.participants.map((person) => person.id))
    assert.equal(redrawn.drawStatus, 'drawn')
    assert.equal(redrawn.assignments.length, 2)
    assert.equal(redrawn.assignments.every((assignment) => remainingIds.has(assignment.giverId) && remainingIds.has(assignment.recipientId)), true)
    assert.equal(redrawn.assignments.some((assignment) => assignment.giverId === assignment.recipientId), false)
    assert.ok(redrawn.activity.some((event) => event.type === 'draw-redone'))
  })
})
