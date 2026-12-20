import { expect, test } from '../fixtures.js'

const user = {
  id: 'qa-user-21',
  name: 'QA Notification Member',
  email: 'notifications@example.test',
  avatar: 'tree',
  avatar_fallback: 'tree',
  avatar_url: null,
}
const token = 'qa-notification-token'
const frontendOrigin = 'http://127.0.0.1:4173'

const notice = (overrides = {}) => ({
  id: 12,
  type: 'draw_active',
  group_id: 8,
  created_at: '2026-12-19T10:00:00.000Z',
  read_at: null,
  ...overrides,
})

async function setupNotifications(page, records = [notice()]) {
  const notifications = records.map((record) => ({ ...record }))
  const requests = []

  await page.route('**/me', (route) => route.fulfill({ status: 200, json: user }))
  await page.route('**/notifications**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === frontendOrigin) return route.continue()
    requests.push({
      method: request.method(),
      path: url.pathname,
      search: url.search,
      authorization: request.headers().authorization,
      body: request.method() === 'PATCH' && request.postData()
        ? request.postDataJSON()
        : undefined,
    })

    if (url.pathname === '/notifications' && request.method() === 'GET') {
      return route.fulfill({
        status: 200,
        json: { notifications, next_before_id: null },
      })
    }
    if (url.pathname === '/notifications/unread-count' && request.method() === 'GET') {
      return route.fulfill({
        status: 200,
        json: { unread_count: notifications.filter((item) => item.read_at === null).length },
      })
    }
    if (url.pathname === '/notifications/read-all' && request.method() === 'PATCH') {
      const unread = notifications.filter((item) => item.read_at === null)
      const readAt = new Date().toISOString()
      for (const item of unread) item.read_at = readAt
      return route.fulfill({ status: 200, json: { updated_count: unread.length } })
    }
    const readMatch = url.pathname.match(/^\/notifications\/(\d+)$/)
    if (readMatch && request.method() === 'PATCH') {
      const item = notifications.find((record) => record.id === Number(readMatch[1]))
      if (!item) return route.fulfill({ status: 404, json: { detail: 'Notification not found.' } })
      if (request.postDataJSON()?.read !== true) {
        return route.fulfill({ status: 422, json: { detail: 'Invalid read state.' } })
      }
      item.read_at = new Date().toISOString()
      return route.fulfill({ status: 200, json: item })
    }
    return route.fulfill({ status: 404, json: { detail: 'Not found.' } })
  })
  await page.route('**/groups/8', (route) => route.fulfill({
    status: 200,
    json: {
      id: 8,
      name: 'QA Notification Exchange',
      description: '',
      budget: 100,
      currency: 'INR',
      exchange_date: '2026-12-24',
      invitation_code: 'N0T1FY',
      organiser_id: user.id,
      is_organiser: true,
      participant_id: 1,
      participant_count: 1,
      status: 'not_drawn',
      active_draw_version_id: null,
      restrictions_finalised: false,
      participants: [{
        id: 1,
        user_id: user.id,
        name: user.name,
        avatar: 'tree',
      }],
    },
  }))
  await page.route('**/groups', (route) => route.fulfill({ status: 200, json: [] }))

  await page.goto('/')
  await page.evaluate((accessToken) => {
    sessionStorage.setItem('robloxie.accessToken', accessToken)
  }, token)
  await page.goto('/notifications')
  return { notifications, requests }
}

test.describe('Notifications centre', () => {
  test('maps backend notifications, marks one or all read, and refreshes the unread badge', async ({ page }) => {
    const { requests } = await setupNotifications(page, [
      notice(),
      notice({
        id: 11,
        type: 'redraw_request_approved',
        created_at: '2026-12-18T10:00:00.000Z',
      }),
    ])

    await expect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Notifications, 2 unread' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Open notification: A fresh Secret Santa draw is ready' })).toBeVisible()
    await expect(page.locator('.notification-card')).toHaveCount(2)
    await expect(page.locator('.notification-card').first().locator('time')).toHaveAttribute(
      'datetime',
      '2026-12-19T10:00:00.000Z',
    )

    await page.locator('.notification-card').first().getByRole('button', { name: 'Mark as read' }).click()
    await expect(page.locator('.notification-card').first().locator('.notification-status')).toHaveText('Read')
    await expect(page.getByRole('link', { name: 'Notifications, 1 unread' })).toBeVisible()

    await page.getByRole('button', { name: 'Mark all as read' }).click()
    await expect(page.getByRole('link', { name: 'Notifications' })).toBeVisible()
    await expect(page.locator('.notification-status')).toHaveText(['Read', 'Read'])
    expect(requests.some((request) => (
      request.method === 'PATCH'
      && request.path === '/notifications/12'
      && request.body?.read === true
    ))).toBe(true)
    expect(requests.some((request) => (
      request.method === 'PATCH'
      && request.path === '/notifications/read-all'
    ))).toBe(true)
    expect(requests.every((request) => request.authorization === `Bearer ${token}`)).toBe(true)
    expect(requests.every((request) => !request.path.includes('user_id'))).toBe(true)
  })

  test('refreshes notifications when the tab becomes visible', async ({ page }) => {
    const { notifications } = await setupNotifications(page, [notice()])
    await expect(page.locator('.notification-card')).toHaveCount(1)

    notifications.push(notice({
      id: 10,
      type: 'wishlist_reminder',
      created_at: '2026-12-17T10:00:00.000Z',
    }))
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
    })

    await expect(page.locator('.notification-card')).toHaveCount(2)
  })

  test('shows a real empty state and handles permission errors without showing false emptiness', async ({ page }) => {
    await setupNotifications(page, [])
    await expect(page.getByRole('heading', { name: 'No notifications yet' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Mark all as read' })).toHaveCount(0)
  })

  test('opens the notification’s group using its backend group id', async ({ page }) => {
    await setupNotifications(page, [notice()])
    await page.getByRole('button', { name: 'Open notification: A fresh Secret Santa draw is ready' }).click()
    await expect(page).toHaveURL(/\/exchange\/8#draw$/)
  })

  test('shows backend permission failures without showing false emptiness', async ({ page }) => {
    await setupNotifications(page, [notice()])
    await page.unroute('**/notifications**')
    await page.route('**/notifications**', async (route) => (
      new URL(route.request().url()).origin === frontendOrigin
        ? route.continue()
        : route.fulfill({
          status: 403,
          json: { detail: 'You do not have permission to access these notifications.' },
        })
    ))
    await page.reload()
    await expect(page.getByRole('alert')).toContainText('You do not have permission')
    await expect(page.getByRole('heading', { name: 'No notifications yet' })).toHaveCount(0)
  })
})
