import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { login, logout, register } from './auth.js'
import { createExchange, disbandExchange, joinExchange, leaveExchange } from './exchanges.js'
import { createWishlistItem, deleteWishlistItem, getWishlist, listWishlistsForExchange, setWishlistCompletion, updateWishlistItem } from './wishlists.js'
import { toggleExpandedParticipant } from '../utils/wishlistExpansion.js'
import { adjustWishlistPrice, validateWishlistPrice } from '../utils/wishlistValidation.js'
import { autoSizeTextarea, revealWishlistEditor, scrollWishlistIntoView } from '../utils/wishlistDom.js'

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
const member = { id: 'member-1', name: 'Piper Participant', email: 'piper@example.test' }
const friend = { id: 'friend-1', name: 'Jamie Friend', email: 'jamie@example.test' }

function makeExchange(user = organizer, name = 'Holly Jolly Swap') {
  return createExchange({ name, description: '', budget: 1000, currency: 'INR', date: '2026-12-24', wishlistDeadline: '' }, user)
}

const scarf = {
  name: 'Wool scarf',
  description: 'Dark green, soft wool',
  productUrl: 'https://shop.example.test/scarf',
  estimatedPrice: 0,
  priority: 'high',
  notes: 'No fringe, please',
}

describe('wishlist service', () => {
  it('validates optional, non-negative and budget-limited prices for inline form feedback', () => {
    assert.equal(validateWishlistPrice('', 300, 'INR'), '')
    assert.equal(validateWishlistPrice('0', 300, 'INR'), '')
    assert.equal(validateWishlistPrice('300', 300, 'INR'), '')
    assert.equal(validateWishlistPrice('-1', 300, 'INR'), 'Price must be zero or more.')
    assert.match(validateWishlistPrice('300.01', 300, 'INR'), /Price cannot exceed the exchange budget of ₹300/)
    assert.equal(validateWishlistPrice('299', 300, 'INR'), '')
  })

  it('adjusts prices by exactly one while preserving decimals and preventing negative values', () => {
    assert.equal(adjustWishlistPrice('100.00', 1), '101.00')
    assert.equal(adjustWishlistPrice('100.00', -1), '99.00')
    assert.equal(adjustWishlistPrice('100.50', 1), '101.50')
    assert.equal(adjustWishlistPrice('100.50', -1), '99.50')
    assert.equal(adjustWishlistPrice('0.00', -1), '0.00')
    assert.equal(adjustWishlistPrice('', -1), '0.00')
    assert.equal(validateWishlistPrice(adjustWishlistPrice('299.00', 1), 300, 'INR'), '')
    assert.match(validateWishlistPrice(adjustWishlistPrice('300.00', 1), 300, 'INR'), /cannot exceed/)
  })

  it('keeps participant wishlist expansion independent by participant ID', () => {
    let expanded = new Set()
    expanded = toggleExpandedParticipant(expanded, 'member-1')
    assert.deepEqual([...expanded], ['member-1'])
    expanded = toggleExpandedParticipant(expanded, 'friend-1')
    assert.deepEqual([...expanded], ['member-1', 'friend-1'])
    expanded = toggleExpandedParticipant(expanded, 'member-1')
    assert.deepEqual([...expanded], ['friend-1'])
    expanded = toggleExpandedParticipant(expanded, 'friend-1')
    assert.deepEqual([...expanded], [])
  })

  it('scrolls to the editor and focuses its item name field without a timed delay', () => {
    let scrollOptions
    let scheduled
    let focusOptions
    revealWishlistEditor(
      { scrollIntoView: (options) => { scrollOptions = options } },
      { focus: (options) => { focusOptions = options } },
      (callback) => { scheduled = callback },
    )
    assert.deepEqual(scrollOptions, { behavior: 'smooth', block: 'center' })
    assert.equal(focusOptions, undefined)
    scheduled()
    assert.deepEqual(focusOptions, { preventScroll: true })

    let returnScrollOptions
    scrollWishlistIntoView({ scrollIntoView: (options) => { returnScrollOptions = options } }, (callback) => callback())
    assert.deepEqual(returnScrollOptions, { behavior: 'smooth', block: 'start' })
  })

  it('auto-sizes wishlist textareas to a readable minimum and grows for longer content', () => {
    const textarea = { style: {}, scrollHeight: 42 }
    autoSizeTextarea(textarea)
    assert.equal(textarea.style.height, '60px')
    textarea.scrollHeight = 174
    autoSizeTextarea(textarea)
    assert.equal(textarea.style.height, '174px')
  })

  it('returns empty wishlists for every active member without exposing account fields', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)

    const wishlists = listWishlistsForExchange(exchange.id, member.id)

    assert.deepEqual(wishlists.map(({ userId, displayName, items, isComplete }) => ({ userId, displayName, items, isComplete })), [
      { userId: organizer.id, displayName: organizer.name, items: [], isComplete: false },
      { userId: member.id, displayName: member.name, items: [], isComplete: false },
    ])
    for (const wishlist of wishlists) {
      assert.equal(Object.hasOwn(wishlist, 'email'), false)
      assert.equal(Object.hasOwn(wishlist, 'passwordHash'), false)
      assert.equal(Object.hasOwn(wishlist, 'avatarData'), false)
    }
    const stored = JSON.parse(data.get('robloxie.wishlists') || '[]')
    assert.equal(stored.length, 0)
  })

  it('allows every active member to view each active member wishlist, but rejects non-members', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    const created = createWishlistItem(exchange.id, member.id, scarf)

    assert.equal(getWishlist(exchange.id, member.id, organizer.id).items[0].name, 'Wool scarf')
    assert.equal(getWishlist(exchange.id, member.id, member.id).items[0].name, 'Wool scarf')
    assert.equal(created.displayName, member.name)
    assert.throws(() => listWishlistsForExchange(exchange.id, friend.id), /active participant/)
    assert.throws(() => getWishlist(exchange.id, friend.id, organizer.id), /no longer active/)
  })

  it('creates, edits and deletes only the acting owner’s items', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    const created = createWishlistItem(exchange.id, member.id, {
      ...scarf,
      email: 'private@example.test',
      passwordHash: 'must-not-be-kept',
      authToken: 'must-not-be-kept',
    })
    const item = created.items[0]

    assert.equal(item.name, 'Wool scarf')
    assert.equal(item.estimatedPrice, 0)
    assert.equal(item.priority, 'high')
    assert.ok(item.id)
    assert.ok(item.createdAt)
    assert.ok(item.updatedAt)
    assert.equal(Object.hasOwn(created, 'email'), false)
    assert.equal(Object.hasOwn(item, 'email'), false)
    assert.equal(Object.hasOwn(item, 'passwordHash'), false)
    assert.equal(Object.hasOwn(item, 'authToken'), false)
    assert.equal(created.isComplete, false)

    assert.throws(() => updateWishlistItem(exchange.id, organizer.id, item.id, { ...scarf, name: 'Changed by organiser' }), /find that item/)
    assert.throws(() => deleteWishlistItem(exchange.id, organizer.id, item.id), /find that item/)
    assert.equal(getWishlist(exchange.id, member.id, organizer.id).items[0].name, 'Wool scarf')

    const edited = updateWishlistItem(exchange.id, member.id, item.id, { ...scarf, name: 'Green scarf', estimatedPrice: '12.50' })
    assert.equal(edited.items.length, 1)
    assert.equal(edited.items[0].name, 'Green scarf')
    assert.equal(edited.items[0].estimatedPrice, 12.5)
    assert.equal(edited.items[0].createdAt, item.createdAt)
    assert.ok(Date.parse(edited.items[0].updatedAt) >= Date.parse(item.updatedAt))

    const deleted = deleteWishlistItem(exchange.id, member.id, item.id)
    assert.deepEqual(deleted.items, [])
    assert.throws(() => deleteWishlistItem(exchange.id, member.id, item.id), /find that item/)
  })

  it('validates required names, non-negative prices, safe URLs and priority values', () => {
    const exchange = makeExchange()

    assert.throws(() => createWishlistItem(exchange.id, organizer.id, { ...scarf, name: '  ' }), /item name/)
    assert.throws(() => createWishlistItem(exchange.id, organizer.id, { ...scarf, estimatedPrice: -1 }), /non-negative/)
    assert.throws(() => createWishlistItem(exchange.id, organizer.id, { ...scarf, estimatedPrice: 'not a price' }), /non-negative/)
    assert.throws(() => createWishlistItem(exchange.id, organizer.id, { ...scarf, productUrl: 'not a URL' }), /valid product URL/)
    assert.throws(() => createWishlistItem(exchange.id, organizer.id, { ...scarf, productUrl: 'javascript:alert(1)' }), /must use http/)
    assert.throws(() => createWishlistItem(exchange.id, organizer.id, { ...scarf, priority: 'urgent' }), /Choose Low, Medium or High/)
    assert.throws(() => createWishlistItem(exchange.id, organizer.id, { ...scarf, estimatedPrice: true }), /non-negative/)

    const minimal = createWishlistItem(exchange.id, organizer.id, { name: 'Gift card' })
    assert.deepEqual(minimal.items[0] && {
      description: minimal.items[0].description,
      productUrl: minimal.items[0].productUrl,
      estimatedPrice: minimal.items[0].estimatedPrice,
      priority: minimal.items[0].priority,
      notes: minimal.items[0].notes,
    }, { description: '', productUrl: '', estimatedPrice: null, priority: 'medium', notes: '' })
  })

  it('accepts zero, a price equal to the exchange budget, and an empty optional price', () => {
    const exchange = makeExchange()
    const zero = createWishlistItem(exchange.id, organizer.id, { name: 'Handmade card', estimatedPrice: 0 })
    const equal = createWishlistItem(exchange.id, organizer.id, { name: 'Gift basket', estimatedPrice: exchange.budget })
    const empty = createWishlistItem(exchange.id, organizer.id, { name: 'A surprise', estimatedPrice: '' })

    assert.equal(zero.items[0].estimatedPrice, 0)
    assert.equal(equal.items[1].estimatedPrice, exchange.budget)
    assert.equal(empty.items[2].estimatedPrice, null)
  })

  it('rejects create and edit prices above the exchange budget with a currency-aware message', () => {
    const exchange = makeExchange()
    const created = createWishlistItem(exchange.id, organizer.id, { name: 'Warm blanket', estimatedPrice: 900 })
    const itemId = created.items[0].id

    assert.throws(
      () => createWishlistItem(exchange.id, organizer.id, { name: 'Large hamper', estimatedPrice: exchange.budget + 0.01 }),
      /above this exchange’s budget of ₹1,000/,
    )
    assert.throws(
      () => updateWishlistItem(exchange.id, organizer.id, itemId, { name: 'Large blanket', estimatedPrice: exchange.budget + 1 }),
      /above this exchange’s budget of ₹1,000/,
    )
    assert.equal(getWishlist(exchange.id, organizer.id, organizer.id).items[0].estimatedPrice, 900)
  })

  it('preserves existing items and flags them when the exchange budget is reduced', () => {
    const exchange = makeExchange()
    const created = createWishlistItem(exchange.id, organizer.id, { name: 'Winter coat', estimatedPrice: 900 })
    const savedExchanges = JSON.parse(data.get('robloxie.exchanges'))
    savedExchanges.find((item) => item.id === exchange.id).budget = 800
    data.set('robloxie.exchanges', JSON.stringify(savedExchanges))

    const visible = listWishlistsForExchange(exchange.id, organizer.id)[0]
    const persisted = JSON.parse(data.get('robloxie.wishlists'))[0]
    assert.equal(visible.items.length, 1)
    assert.equal(visible.items[0].id, created.items[0].id)
    assert.equal(visible.items[0].estimatedPrice, 900)
    assert.equal(visible.items[0].exceedsBudget, true)
    assert.equal(persisted.items.length, 1)
    assert.equal(persisted.items[0].estimatedPrice, 900)
    assert.equal(Object.hasOwn(persisted.items[0], 'exceedsBudget'), false)
  })

  it('allows an empty wishlist to be marked complete and item changes reset completion', () => {
    const exchange = makeExchange()
    const completeEmpty = setWishlistCompletion(exchange.id, organizer.id, true)

    assert.deepEqual(completeEmpty.items, [])
    assert.equal(completeEmpty.isComplete, true)
    assert.ok(completeEmpty.completedAt)
    assert.ok(completeEmpty.createdAt)

    const withItem = createWishlistItem(exchange.id, organizer.id, scarf)
    assert.equal(withItem.isComplete, false)
    assert.equal(withItem.completedAt, null)
    setWishlistCompletion(exchange.id, organizer.id, true)

    const afterEdit = updateWishlistItem(exchange.id, organizer.id, withItem.items[0].id, { ...scarf, name: 'Updated scarf' })
    assert.equal(afterEdit.isComplete, false)
    assert.equal(afterEdit.completedAt, null)
    setWishlistCompletion(exchange.id, organizer.id, true)

    const afterDelete = deleteWishlistItem(exchange.id, organizer.id, withItem.items[0].id)
    assert.deepEqual(afterDelete.items, [])
    assert.equal(afterDelete.isComplete, false)
    assert.equal(afterDelete.completedAt, null)
    assert.throws(() => setWishlistCompletion(exchange.id, organizer.id, 'yes'), /Choose whether/)
  })

  it('persists items and completion state across service reloads', () => {
    const exchange = makeExchange()
    createWishlistItem(exchange.id, organizer.id, scarf)
    const complete = setWishlistCompletion(exchange.id, organizer.id, true)

    const reloaded = getWishlist(exchange.id, organizer.id, organizer.id)
    assert.equal(reloaded.id, complete.id)
    assert.equal(reloaded.isComplete, true)
    assert.equal(reloaded.completedAt, complete.completedAt)
    assert.equal(reloaded.items[0].name, 'Wool scarf')
    assert.equal(reloaded.items[0].estimatedPrice, 0)
  })

  it('keeps wishlists isolated by user and exchange', () => {
    const first = makeExchange(organizer, 'First exchange')
    const second = makeExchange(organizer, 'Second exchange')
    joinExchange(first.inviteCode, member)
    joinExchange(second.inviteCode, member)
    createWishlistItem(first.id, member.id, scarf)
    createWishlistItem(second.id, member.id, { name: 'Book' })

    assert.deepEqual(getWishlist(first.id, member.id, organizer.id).items.map((item) => item.name), ['Wool scarf'])
    assert.deepEqual(getWishlist(second.id, member.id, organizer.id).items.map((item) => item.name), ['Book'])
    assert.equal(getWishlist(first.id, organizer.id, organizer.id).items.length, 0)
  })

  it('deletes a leaver’s wishlist and starts fresh after rejoining without affecting other participants', () => {
    const exchange = makeExchange()
    joinExchange(exchange.inviteCode, member)
    joinExchange(exchange.inviteCode, friend)
    const leaverWishlist = createWishlistItem(exchange.id, member.id, {
      ...scarf,
      description: 'private old description',
      productUrl: 'https://shop.example.test/old',
      estimatedPrice: 75,
      priority: 'high',
      notes: 'old details',
    })
    setWishlistCompletion(exchange.id, member.id, true)
    createWishlistItem(exchange.id, friend.id, { name: 'Friend gift idea', notes: 'keep this' })
    const savedItems = JSON.parse(data.get('robloxie.wishlists'))
    assert.equal(savedItems.find((wishlist) => wishlist.userId === member.id).items[0].id, leaverWishlist.items[0].id)

    leaveExchange(exchange.id, member)

    const afterDeparture = JSON.parse(data.get('robloxie.wishlists'))
    assert.equal(afterDeparture.some((wishlist) => wishlist.exchangeId === exchange.id && wishlist.userId === member.id), false)
    assert.equal(afterDeparture.find((wishlist) => wishlist.userId === friend.id).items[0].name, 'Friend gift idea')
    assert.throws(() => getWishlist(exchange.id, member.id, organizer.id), /no longer active/)
    assert.throws(() => listWishlistsForExchange(exchange.id, member.id), /active participant/)
    assert.equal(listWishlistsForExchange(exchange.id, organizer.id).some((wishlist) => wishlist.userId === member.id), false)

    joinExchange(exchange.inviteCode, member)
    const fresh = getWishlist(exchange.id, member.id, member.id)
    assert.deepEqual(fresh.items, [])
    assert.equal(fresh.isComplete, false)
    assert.equal(fresh.completedAt, null)
    assert.equal(fresh.id, null)
    assert.equal(getWishlist(exchange.id, friend.id, organizer.id).items[0].name, 'Friend gift idea')
  })

  it('never restores a wishlist in another exchange and preserves an active wishlist across logout/login', async () => {
    const account = await register({ name: 'Sam Member', email: 'sam-wishlist@example.test', password: 'sam-password-1' })
    const firstExchange = makeExchange(organizer, 'First exchange')
    const secondExchange = makeExchange(organizer, 'Second exchange')
    joinExchange(firstExchange.inviteCode, account)
    createWishlistItem(firstExchange.id, account.id, { ...scarf, name: 'First exchange only' })
    leaveExchange(firstExchange.id, account)
    joinExchange(secondExchange.inviteCode, account)

    assert.deepEqual(getWishlist(secondExchange.id, account.id, account.id).items, [])
    createWishlistItem(secondExchange.id, account.id, { ...scarf, name: 'Active exchange item' })
    logout()
    const signedIn = await login({ email: account.email, password: 'sam-password-1' })

    assert.equal(getWishlist(secondExchange.id, signedIn.id, signedIn.id).items[0].name, 'Active exchange item')
    assert.equal(JSON.parse(data.get('robloxie.wishlists')).some((wishlist) => wishlist.userId === account.id && wishlist.exchangeId === firstExchange.id), false)
  })

  it('rejects wishlist access for missing and disbanded exchanges', () => {
    const exchange = makeExchange()
    assert.throws(() => listWishlistsForExchange('missing-exchange', organizer.id), /could not be found/)
    disbandExchange(exchange.id, organizer)
    assert.throws(() => listWishlistsForExchange(exchange.id, organizer.id), /exchange is closed/)
    assert.throws(() => createWishlistItem(exchange.id, organizer.id, scarf), /exchange is closed/)
  })
})
