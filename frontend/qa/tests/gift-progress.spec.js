import { test, expect } from '../fixtures.js'
import { freshAccount, signup } from '../helpers.js'

const groupId = 12

async function mockExchangeApi(page, account, {
  drawStatus = 'drawn',
  progressStatus = 'planning',
  summaryStatus = 200,
} = {}) {
  const user = {
    id: 'gift-progress-organiser',
    name: account.name,
    email: account.email,
    avatar: 'tree',
    avatar_fallback: 'tree',
    avatar_url: null,
  }
  const requests = []
  let currentProgress = progressStatus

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
      return reply(200, { access_token: 'gift-progress-test-token', token_type: 'bearer' })
    }

    if (url.pathname === '/me' && method === 'GET') {
      return reply(200, user)
    }

    if (url.pathname === '/logout' && method === 'POST') {
      return route.fulfill({ status: 204, body: '' })
    }

    if (!url.pathname.startsWith(`/groups/${groupId}`)) {
      return route.continue()
    }

    requests.push({ method, path: url.pathname, body: method === 'PUT' ? request.postDataJSON() : null })

    if (url.pathname === `/groups/${groupId}` && method === 'GET') {
      return reply(200, {
        id: groupId,
        name: 'Gift progress test exchange',
        description: '',
        exchange_date: '2026-12-24',
        budget: 300,
        currency: 'INR',
        time_zone: 'Asia/Kolkata',
        invitation_code: 'TEST-CODE',
        organiser_id: user.id,
        is_organiser: true,
        participant_id: 1,
        participant_count: 3,
        active_draw_version_id: drawStatus === 'drawn' ? 7 : null,
        status: drawStatus,
        restrictions_finalised: true,
        participants: [
          { id: 1, user_id: user.id, name: user.name },
          { id: 2, user_id: 'user-two', name: 'Participant Two' },
          { id: 3, user_id: 'user-three', name: 'Participant Three' },
        ],
      })
    }

    if (url.pathname === `/groups/${groupId}/assignment/progress` && method === 'GET') {
      if (progressStatus === 'conflict') {
        return reply(409, { detail: 'Gift progress is unavailable without an approved draw.' })
      }
      return reply(200, { draw_version_id: 7, status: currentProgress })
    }

    if (url.pathname === `/groups/${groupId}/assignment/progress` && method === 'PUT') {
      const body = request.postDataJSON()
      currentProgress = body.status
      return reply(200, { draw_version_id: body.draw_version_id, status: body.status })
    }

    if (url.pathname === `/groups/${groupId}/gift-progress/summary` && method === 'GET') {
      if (summaryStatus !== 200) {
        return reply(summaryStatus, { detail: 'Only the organiser can view gift progress totals.' })
      }
      const statuses = { planning: 2, purchased: 0, wrapped: 0, ready_to_give: 0 }
      statuses[currentProgress] = (statuses[currentProgress] || 0) + 1
      return reply(200, {
        draw_version_id: 7,
        total_assignments: 3,
        ...statuses,
      })
    }

    if (url.pathname.endsWith('/wishlist/items') || url.pathname.endsWith('/wishlist')) {
      return reply(200, { participant_id: Number(url.pathname.match(/participants\/(\d+)/)?.[1] || 1), items: [], completed_at: null })
    }

    return reply(404, { detail: 'Not found.' })
  })

  return requests
}

async function openGiftProgressExchange(page, options) {
  const account = options.account
  const requests = await mockExchangeApi(page, account, options)
  await signup(page, account)
  await page.goto(`/exchange/${groupId}`)
  await expect(page.getByRole('heading', { name: 'Gift progress', exact: true })).toBeVisible()
  return requests
}

test.describe('Gift progress', () => {
  test('loads and updates private progress through the backend APIs', async ({ page }) => {
    const requests = await openGiftProgressExchange(page, {
      account: freshAccount('QA Gift Progress'),
    })

    const ownProgress = page.locator('.gift-progress-section')
    const statusControl = ownProgress.getByRole('combobox', { name: 'Your gift progress' })
    await expect(statusControl).toHaveValue('not-started')

    const aggregate = page.getByRole('region', { name: 'Aggregate gift progress' })
    await expect(aggregate).toBeVisible()
    await expect(aggregate.locator('.gift-progress-count').filter({ hasText: 'Total gifts' })).toContainText('3')
    await expect(aggregate.locator('.gift-progress-count').filter({ hasText: 'Not started' })).toContainText('3')

    await statusControl.selectOption('packed')
    await expect(statusControl).toHaveValue('packed')
    await expect(ownProgress).toContainText('Update time unavailable')
    await expect(aggregate.locator('.gift-progress-count').filter({ hasText: 'Packed' })).toContainText('1')
    await expect(aggregate.locator('.gift-progress-count').filter({ hasText: 'Not started' })).toContainText('2')

    expect(requests).toContainEqual({
      method: 'PUT',
      path: `/groups/${groupId}/assignment/progress`,
      body: { draw_version_id: 7, status: 'wrapped' },
    })
    expect(requests.some(({ method, path }) => method === 'GET' && path.endsWith('/assignment/progress'))).toBe(true)
    const updateIndex = requests.findIndex(({ method, path }) => method === 'PUT' && path.endsWith('/assignment/progress'))
    expect(requests.slice(updateIndex + 1).some(({ method, path }) => method === 'GET' && path.endsWith('/gift-progress/summary'))).toBe(true)
    await expect(ownProgress).not.toContainText('Participant Two')
    await expect(ownProgress).not.toContainText('Participant Three')
    await expect(aggregate).not.toContainText('Participant Two')
    await expect(aggregate).not.toContainText('Participant Three')
  })

  test('shows a waiting state before a draw and does not request progress', async ({ page }) => {
    const requests = await openGiftProgressExchange(page, {
      account: freshAccount('QA Gift Progress Waiting'),
      drawStatus: 'open',
    })

    await expect(page.getByText('Progress is not available yet')).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Your gift progress' })).toHaveCount(0)
    expect(requests.some(({ path }) => path.endsWith('/assignment/progress') || path.endsWith('/gift-progress/summary'))).toBe(false)
  })

  test('surfaces organiser summary permission errors without hiding own progress', async ({ page }) => {
    await openGiftProgressExchange(page, {
      account: freshAccount('QA Gift Progress Permission'),
      summaryStatus: 403,
    })

    await expect(page.getByRole('combobox', { name: 'Your gift progress' })).toHaveValue('not-started')
    await expect(page.getByText('Only the organiser can view gift progress totals.')).toBeVisible()
  })

  test('shows an unavailable state when the backend has no approved draw', async ({ page }) => {
    await openGiftProgressExchange(page, {
      account: freshAccount('QA Gift Progress Unavailable'),
      summaryStatus: 409,
      progressStatus: 'conflict',
    })

    await expect(page.getByText('Progress is not available yet')).toBeVisible()
    await expect(page.getByText('Gift progress totals are unavailable until there is an approved draw.')).toBeVisible()
  })
})
