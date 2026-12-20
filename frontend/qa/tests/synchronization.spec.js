import { test, expect } from '../fixtures.js'
import { freshAccount, signup } from '../helpers.js'

const groupId = 12

async function mockSyncApi(page, account, initialState = {}) {
  const user = {
    id: 'sync-organiser-id',
    name: account.name,
    email: account.email,
    avatar: 'tree',
    avatar_fallback: 'tree',
    avatar_url: null,
  }
  const state = {
    drawStatus: 'open',
    restrictionsFinalized: false,
    wishlistComplete: false,
    purchased: 1,
    recipientItem: 'First recipient idea',
    ownItems: [],
    ...initialState,
  }
  const requests = []
  let nextItemId = 20

  await page.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const reply = (status, data) => route.fulfill({
      status,
      contentType: 'application/json',
      body: data === null ? '' : JSON.stringify(data),
    })

    if (url.pathname === '/signup' && method === 'POST') {
      return reply(201, { id: user.id, name: user.name, email: user.email })
    }
    if (url.pathname === '/login' && method === 'POST') {
      return reply(200, { access_token: 'sync-test-token', token_type: 'bearer' })
    }
    if (url.pathname === '/me' && method === 'GET') return reply(200, user)
    if (url.pathname === '/logout' && method === 'POST') {
      return route.fulfill({ status: 204, body: '' })
    }
    if (url.pathname === '/groups' && method === 'GET') return reply(200, [])

    if (!url.pathname.startsWith(`/groups/${groupId}`)) {
      return route.continue()
    }

    requests.push({ method, path: url.pathname })

    if (url.pathname === `/groups/${groupId}` && method === 'GET') {
      return reply(200, {
        id: groupId,
        name: 'Synchronization exchange',
        description: '',
        exchange_date: '2026-12-24',
        budget: 300,
        currency: 'INR',
        time_zone: 'Asia/Kolkata',
        invitation_code: 'SYNC-CODE',
        organiser_id: user.id,
        is_organiser: true,
        participant_id: 1,
        participant_count: 2,
        active_draw_version_id: state.drawStatus === 'drawn' ? 7 : null,
        status: state.drawStatus,
        restrictions_finalised: state.restrictionsFinalized,
        participants: [
          { id: 1, user_id: user.id, name: user.name, avatar: 'tree', avatar_fallback: 'tree' },
          { id: 2, user_id: 'sync-member-id', name: 'Other Member', avatar: 'tree', avatar_fallback: 'tree' },
        ],
      })
    }
    if (url.pathname === `/groups/${groupId}/wishlist/items` && method === 'GET') {
      return reply(200, {
        participant_id: 1,
        completed_at: state.wishlistComplete ? '2026-12-19T10:00:00Z' : null,
        legacy_details: null,
        items: state.ownItems,
      })
    }
    if (url.pathname === `/groups/${groupId}/wishlist/items` && method === 'POST') {
      const item = { id: nextItemId++, ...request.postDataJSON() }
      state.ownItems.push(item)
      state.wishlistComplete = false
      return reply(201, item)
    }
    const itemPath = url.pathname.match(new RegExp(`^/groups/${groupId}/wishlist/items/(\\d+)$`))
    if (itemPath && method === 'PATCH') {
      const item = state.ownItems.find(({ id }) => id === Number(itemPath[1]))
      if (!item) return reply(404, { detail: 'Wishlist item not found.' })
      Object.assign(item, request.postDataJSON())
      state.wishlistComplete = false
      return reply(200, item)
    }
    if (itemPath && method === 'DELETE') {
      state.ownItems = state.ownItems.filter(({ id }) => id !== Number(itemPath[1]))
      state.wishlistComplete = false
      return route.fulfill({ status: 204, body: '' })
    }
    if (url.pathname === `/groups/${groupId}/assignment/progress` && method === 'GET') {
      return reply(200, { draw_version_id: 7, status: 'planning' })
    }
    if (url.pathname === `/groups/${groupId}/assignment` && method === 'GET') {
      return reply(200, {
        draw_version_id: 7,
        recipient: { id: 2, name: 'Other Member' },
        budget: 300,
      })
    }
    if (url.pathname === `/groups/${groupId}/participants/2/wishlist` && method === 'GET') {
      return reply(200, {
        participant_id: 2,
        completed_at: null,
        legacy_details: null,
        items: [{
          id: 9,
          name: state.recipientItem,
          description: '',
          product_url: null,
          estimated_price: null,
          priority: 'would_love',
          notes: '',
        }],
      })
    }
    if (url.pathname === `/groups/${groupId}/gift-progress/summary` && method === 'GET') {
      return reply(200, {
        draw_version_id: 7,
        total_assignments: 2,
        planning: 2 - state.purchased,
        purchased: state.purchased,
        wrapped: 0,
        ready_to_give: 0,
      })
    }
    if (url.pathname === `/groups/${groupId}/restriction-requests` && method === 'GET') {
      return reply(200, { requests: [] })
    }
    if (url.pathname === `/groups/${groupId}/restrictions` && method === 'GET') {
      return reply(200, { pairs: [] })
    }

    return reply(404, { detail: 'Not found.' })
  })

  return { requests, state }
}

async function refreshVisibleData(page) {
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

test('syncs shared exchange state without polling private assignments and cleans up on navigation', async ({ page }) => {
  const account = freshAccount('QA Synchronization')
  const { requests, state } = await mockSyncApi(page, account)
  await signup(page, account)
  await page.goto(`/exchange/${groupId}`)

  await expect(page.getByText('Not drawn yet')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Draw Secret Santa names' })).toHaveCount(0)

  state.restrictionsFinalized = true
  state.wishlistComplete = true
  await refreshVisibleData(page)

  await expect(page.getByRole('button', { name: 'Draw Secret Santa names' })).toBeVisible()
  await expect(page.locator('.wishlist-card-own .wishlist-status')).toHaveText('Complete')

  state.drawStatus = 'drawn'
  await refreshVisibleData(page)

  await expect(page.getByRole('heading', { name: 'Your draw is ready' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reveal my recipient' })).toBeVisible()
  const aggregate = page.getByRole('region', { name: 'Aggregate gift progress' })
  await expect(aggregate.locator('.gift-progress-count').filter({ hasText: 'Purchased' })).toContainText('1')

  state.purchased = 2
  await refreshVisibleData(page)
  await expect(aggregate.locator('.gift-progress-count').filter({ hasText: 'Purchased' })).toContainText('2')

  expect(requests.some(({ method, path }) => method === 'GET' && path === `/groups/${groupId}/assignment`)).toBe(false)
  expect(requests.some(({ path }) => /\/participants\/\d+\/wishlist$/.test(path))).toBe(false)

  await page.goto('/dashboard')
  await expect(page.getByRole('heading', { name: `Hello, ${account.name}.` })).toBeVisible()
  await page.waitForTimeout(50)
  const exchangeRequestsBeforeVisibility = requests.length
  await refreshVisibleData(page)
  await page.waitForTimeout(50)
  expect(requests).toHaveLength(exchangeRequestsBeforeVisibility)
})

test('refreshes only the explicitly revealed recipient wishlist, without re-polling assignments', async ({ page }) => {
  const account = freshAccount('QA Revealed Wishlist Sync')
  const { requests, state } = await mockSyncApi(page, account, {
    drawStatus: 'drawn',
    restrictionsFinalized: true,
  })
  await signup(page, account)
  await page.goto(`/exchange/${groupId}`)

  const revealButton = page.getByRole('button', { name: 'Reveal my recipient' })
  await expect(revealButton).toBeVisible()
  expect(requests.some(({ method, path }) => method === 'GET' && path === `/groups/${groupId}/assignment`)).toBe(false)

  await revealButton.click()
  await expect(page.getByText('First recipient idea')).toBeVisible()
  expect(requests.filter(({ method, path }) => method === 'GET' && path === `/groups/${groupId}/assignment`)).toHaveLength(1)

  state.recipientItem = 'Updated recipient idea'
  await refreshVisibleData(page)
  await expect(page.getByText('Updated recipient idea')).toBeVisible()

  expect(requests.filter(({ method, path }) => method === 'GET' && path === `/groups/${groupId}/assignment`)).toHaveLength(1)
  expect(requests.filter(({ method, path }) => method === 'GET' && path === `/groups/${groupId}/participants/2/wishlist`)).toHaveLength(2)

  await page.getByRole('button', { name: 'Hide my match' }).click()
  const recipientWishlistRequests = requests.filter(({ path }) => path.endsWith('/participants/2/wishlist')).length
  await refreshVisibleData(page)
  await page.waitForTimeout(50)
  expect(requests.filter(({ path }) => path.endsWith('/participants/2/wishlist'))).toHaveLength(recipientWishlistRequests)
})

test('reflects successful wishlist creates and edits without an extra reload', async ({ page }) => {
  const account = freshAccount('QA Immediate Wishlist')
  const { requests } = await mockSyncApi(page, account)
  await signup(page, account)
  await page.goto(`/exchange/${groupId}`)

  const ownWishlist = page.locator('.wishlist-card-own')
  const expand = ownWishlist.getByRole('button', { name: /View wishlist|Show less/ })
  await expect(expand).toBeVisible()
  await expand.click()
  const readsBeforeSave = requests.filter(({ method, path }) => method === 'GET' && path === `/groups/${groupId}/wishlist/items`).length

  await ownWishlist.getByRole('button', { name: /Add an item/ }).click()
  await page.getByLabel('Item name').fill('Wooden train')
  await page.getByRole('button', { name: 'Add to wishlist' }).click()
  await expect(ownWishlist.getByRole('heading', { name: 'Wooden train' })).toBeVisible()
  expect(requests.filter(({ method, path }) => method === 'POST' && path === `/groups/${groupId}/wishlist/items`)).toHaveLength(1)
  expect(requests.filter(({ method, path }) => method === 'GET' && path === `/groups/${groupId}/wishlist/items`)).toHaveLength(readsBeforeSave)

  await ownWishlist.getByRole('button', { name: 'Edit Wooden train' }).click()
  await page.getByLabel('Item name').fill('Red wooden train')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(ownWishlist.getByRole('heading', { name: 'Red wooden train' })).toBeVisible()
  expect(requests.filter(({ method, path }) => method === 'PATCH' && path === `/groups/${groupId}/wishlist/items/20`)).toHaveLength(1)
  expect(requests.filter(({ method, path }) => method === 'GET' && path === `/groups/${groupId}/wishlist/items`)).toHaveLength(readsBeforeSave)
})
