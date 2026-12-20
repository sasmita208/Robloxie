import { test as base, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

const authStates = new WeakMap()

async function mockAuthenticationApi(context) {
  const accounts = new Map()
  const sessions = new Map()
  authStates.set(context, { sessions })
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname !== '127.0.0.1' || url.port !== '8000') {
      await route.continue()
      return
    }

    const method = route.request().method()
    const body = method === 'POST' ? route.request().postDataJSON() : null
    const reply = (status, data) => route.fulfill({
      status,
      contentType: 'application/json',
      body: data === null ? '' : JSON.stringify(data),
    })

    if (url.pathname === '/signup' && method === 'POST') {
      const email = body.email.trim().toLowerCase()
      if (accounts.has(email)) return reply(409, { detail: 'An account with this email already exists. Try logging in instead.' })
      const user = { id: randomUUID(), name: body.name.trim(), email, avatar: 'tree', avatar_fallback: 'tree', avatar_url: null }
      accounts.set(email, { user, password: body.password })
      return reply(201, { id: user.id, name: user.name, email: user.email })
    }

    if (url.pathname === '/login' && method === 'POST') {
      const account = accounts.get(body.email.trim().toLowerCase())
      if (!account) return reply(401, { detail: 'No account found for this email. Create an account first.' })
      if (account.password !== body.password) return reply(401, { detail: 'Incorrect password. Check it and try again.' })
      const token = `qa-${randomUUID()}`
      sessions.set(token, account.user)
      return reply(200, { access_token: token, token_type: 'bearer', expires_in: 1800 })
    }

    if (url.pathname === '/me' && method === 'GET') {
      const token = route.request().headers().authorization?.replace(/^Bearer /, '')
      const user = sessions.get(token)
      return user ? reply(200, user) : reply(401, { detail: 'Your session has expired or is invalid. Please sign in again.' })
    }

    if (url.pathname === '/logout' && method === 'POST') {
      const token = route.request().headers().authorization?.replace(/^Bearer /, '')
      sessions.delete(token)
      return route.fulfill({ status: 204, body: '' })
    }

    return reply(404, { detail: 'Not found.' })
  })
}

export async function mockedCurrentUser(page) {
  const token = await page.evaluate(() => sessionStorage.getItem('robloxie.accessToken'))
  const user = mockedUserForToken(page, token)
  if (!user) throw new Error('The mocked authentication API has no profile for the active session token.')
  return user
}

export function mockedUserForToken(page, token) {
  const sessions = authStates.get(page.context())?.sessions
  return token ? sessions?.get(token) || null : null
}

export const test = base.extend({
  page: async ({ page }, runFixture, testInfo) => {
    const diagnostics = { consoleErrors: [], pageErrors: [], failedRequests: [] }

    page.on('console', (message) => {
      if (message.type() === 'error') diagnostics.consoleErrors.push(message.text())
    })
    page.on('pageerror', (error) => diagnostics.pageErrors.push(error.stack || error.message))
    page.on('requestfailed', (request) => diagnostics.failedRequests.push({
      url: request.url(),
      method: request.method(),
      error: request.failure()?.errorText || 'Unknown network failure',
    }))

    await mockAuthenticationApi(page.context())

    // Every test gets its own browser context. This clears only that isolated
    // context's app storage once and preserves it through page reloads.
    await page.addInitScript(() => {
      if (location.protocol !== 'http:' && location.protocol !== 'https:') return
      if (sessionStorage.getItem('__robloxie_qa_context_initialized__')) return
      localStorage.clear()
      sessionStorage.clear()
      sessionStorage.setItem('__robloxie_qa_context_initialized__', 'yes')
    })

    await runFixture(page)

    await testInfo.attach('browser-diagnostics', {
      body: Buffer.from(JSON.stringify(diagnostics, null, 2)),
      contentType: 'application/json',
    })

    if (testInfo.status !== testInfo.expectedStatus && !page.isClosed()) {
      const screenshotPath = testInfo.outputPath('failure.png')
      try {
        await page.screenshot({ path: screenshotPath, fullPage: true })
        await testInfo.attach('failure-screenshot', { path: screenshotPath, contentType: 'image/png' })
      } catch (error) {
        diagnostics.screenshotError = error.message
      }
    }
  },
})

export { expect }
