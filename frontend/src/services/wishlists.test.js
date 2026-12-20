import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'

const requests = []
const responses = []

globalThis.fetch = async (url, options) => {
  requests.push({
    url: new URL(url),
    method: options.method,
    body: options.body ? JSON.parse(options.body) : null,
  })

  const { status, body } = responses.shift()
  return new Response(body == null ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const {
  createWishlistItem,
  deleteWishlistItem,
  listWishlistsForExchange,
  setWishlistCompletion,
  updateWishlistItem,
} = await import('./wishlists.js')

const item = {
  id: 21,
  name: 'Wool scarf',
  description: 'Dark green',
  product_url: null,
  estimated_price: '250.00',
  priority: 'would_love',
  notes: '',
}

function respond(body, status = 200) {
  responses.push({ status, body })
}

beforeEach(() => {
  requests.length = 0
  responses.length = 0
})

describe('backend wishlist service', () => {
  it('loads only the caller wishlist and preserves its display status', async () => {
    respond({
      participant_id: 20,
      completed_at: '2026-12-19T10:00:00Z',
      legacy_details: null,
      items: [item],
    })

    const wishlists = await listWishlistsForExchange(
      7,
      [
        { id: 10, name: 'Organiser' },
        { id: 20, name: 'Current participant' },
        { id: 30, name: 'Other participant' },
      ],
      20,
      200,
    )

    assert.deepEqual(wishlists, [{
      id: 20,
      userId: '20',
      displayName: 'Current participant',
      items: [{
        id: 21,
        name: 'Wool scarf',
        description: 'Dark green',
        productUrl: '',
        estimatedPrice: 250,
        priority: 'would_love',
        notes: '',
        exceedsBudget: true,
      }],
      isComplete: true,
      completedAt: '2026-12-19T10:00:00Z',
      legacyDetails: '',
    }])
    assert.equal(requests.length, 1)
    assert.equal(requests[0].method, 'GET')
    assert.equal(requests[0].url.pathname, '/groups/7/wishlist/items')
    assert.equal(requests.some(({ url }) => url.pathname.includes('/participants/')), false)
  })

  it('returns the created or edited item from the successful mutation without a follow-up read', async () => {
    const createdItem = { ...item, name: 'New scarf' }
    respond(createdItem, 201)
    assert.equal((await createWishlistItem(7, 20, { name: 'New scarf' })).name, 'New scarf')

    const editedItem = { ...item, name: 'Edited scarf' }
    respond(editedItem)
    assert.equal((await updateWishlistItem(7, 20, 21, { name: 'Edited scarf' })).name, 'Edited scarf')

    assert.deepEqual(requests.map(({ method, url }) => [method, url.pathname]), [
      ['POST', '/groups/7/wishlist/items'],
      ['PATCH', '/groups/7/wishlist/items/21'],
    ])
  })

  it('deletes and completes the caller wishlist through their own endpoints', async () => {
    respond(null, 204)
    assert.equal(await deleteWishlistItem(7, 20, 21), null)

    respond({
      participant_id: 20,
      completed_at: '2026-12-19T10:00:00Z',
      legacy_details: null,
      items: [],
    })
    assert.equal((await setWishlistCompletion(7, 20, true)).isComplete, true)

    assert.deepEqual(requests.map(({ method, url }) => [method, url.pathname]), [
      ['DELETE', '/groups/7/wishlist/items/21'],
      ['POST', '/groups/7/wishlist/complete'],
    ])
  })

  it('rejects a caller without an active participant entry before making a request', async () => {
    await assert.rejects(
      listWishlistsForExchange(7, [{ id: 10, name: 'Organiser' }], 20, 200),
      /active participant/,
    )
    assert.equal(requests.length, 0)
  })
})
