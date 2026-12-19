import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { postLoginPath } from '../utils/authNavigation.js'

const sessionData = new Map()
const users = new Map()
const sessions = new Map()
const requests = []
let failNextMe = false

const sessionStorage = {
  getItem: (key) => sessionData.get(key) ?? null,
  setItem: (key, value) => sessionData.set(key, String(value)),
  removeItem: (key) => sessionData.delete(key),
}
const authEvents = new EventTarget()
globalThis.window = {
  sessionStorage,
  dispatchEvent: authEvents.dispatchEvent.bind(authEvents),
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

globalThis.fetch = async (input, options) => {
  const url = new URL(input)
  const body = options.body ? JSON.parse(options.body) : null
  requests.push({
    method: options.method,
    path: url.pathname,
    authorization: options.headers.get('Authorization'),
    body,
  })

  if (url.pathname === '/signup' && options.method === 'POST') {
    if (users.has(body.email)) return jsonResponse({ detail: 'An account with this email already exists.' }, 409)
    const user = { id: crypto.randomUUID(), name: body.name, email: body.email, avatar: 'tree', avatar_fallback: 'tree' }
    users.set(body.email, { user, password: body.password })
    return jsonResponse({ id: user.id, name: user.name, email: user.email }, 201)
  }
  if (url.pathname === '/login' && options.method === 'POST') {
    const account = users.get(body.email)
    if (!account) return jsonResponse({ detail: 'No account found for this email.' }, 401)
    if (account.password !== body.password) return jsonResponse({ detail: 'Incorrect email or password.' }, 401)
    const token = `test-token-${crypto.randomUUID()}`
    sessions.set(token, account.user)
    return jsonResponse({ access_token: token, token_type: 'bearer', expires_in: 1800 })
  }
  if (url.pathname === '/me' && options.method === 'GET') {
    if (failNextMe) {
      failNextMe = false
      return jsonResponse({ detail: 'Your session has expired or is invalid.' }, 401)
    }
    const token = options.headers.get('Authorization')?.replace(/^Bearer /, '')
    const user = sessions.get(token)
    return user ? jsonResponse(user) : jsonResponse({ detail: 'Unauthorized.' }, 401)
  }
  if (url.pathname === '/logout' && options.method === 'POST') {
    sessions.delete(options.headers.get('Authorization')?.replace(/^Bearer /, ''))
    return new Response(null, { status: 204 })
  }
  return jsonResponse({ detail: 'Not found.' }, 404)
}

const { getProfileById, getSession, login, logout, register, restoreSession } = await import('./auth.js')

beforeEach(async () => {
  sessionData.clear()
  users.clear()
  sessions.clear()
  requests.length = 0
  failNextMe = false
  await restoreSession()
})

describe('backend authentication', () => {
  it('keeps successful login navigation on the dashboard', () => {
    assert.equal(postLoginPath('/exchange/old-exchange'), '/dashboard')
    assert.equal(postLoginPath('/exchange/join?code=WINTER25'), '/dashboard')
  })

  it('signs up, logs in, and loads the profile in the contract order', async () => {
    const user = await register({ name: 'Riley Morgan', email: ' Riley@example.com ', password: 'a-secure-holiday-pass' })

    assert.deepEqual(requests.map(({ method, path }) => [method, path]), [
      ['POST', '/signup'],
      ['POST', '/login'],
      ['GET', '/me'],
    ])
    assert.deepEqual(requests[0].body, {
      name: 'Riley Morgan',
      email: 'riley@example.com',
      password: 'a-secure-holiday-pass',
    })
    assert.equal(requests[0].authorization, null)
    assert.equal(requests[1].authorization, null)
    assert.equal(requests[2].authorization, `Bearer ${sessionStorage.getItem('robloxie.accessToken')}`)
    assert.equal(user.name, 'Riley Morgan')
    assert.equal(user.avatar, 'tree')
    assert.deepEqual(getSession(), user)
    assert.deepEqual(getProfileById(user.id), user)
    assert.equal(sessionData.size, 1)
    assert.equal([...sessionData.values()][0].includes('a-secure-holiday-pass'), false)
  })

  it('restores a profile from the session-only access token', async () => {
    const created = await register({ name: 'Asha Rao', email: 'asha@example.test', password: 'holiday-gift-password' })
    const token = sessionStorage.getItem('robloxie.accessToken')
    sessionStorage.removeItem('robloxie.accessToken')
    await restoreSession()
    sessionStorage.setItem('robloxie.accessToken', token)

    assert.deepEqual(await restoreSession(), created)
    assert.equal(getSession().id, created.id)
    assert.equal(requests.at(-1).path, '/me')
  })

  it('clears an expired token and profile when session restoration receives 401', async () => {
    const user = await register({ name: 'Asha Rao', email: 'asha@example.test', password: 'holiday-gift-password' })
    failNextMe = true

    await assert.rejects(restoreSession(), /session has expired/)
    assert.equal(sessionStorage.getItem('robloxie.accessToken'), null)
    assert.equal(getSession(), null)
    assert.equal(getProfileById(user.id), null)
  })

  it('revokes the server session and removes the browser token on logout', async () => {
    const user = await register({ name: 'Riley Morgan', email: 'riley@example.test', password: 'holiday-gift-password' })
    const token = sessionStorage.getItem('robloxie.accessToken')

    await logout()

    assert.equal(sessionStorage.getItem('robloxie.accessToken'), null)
    assert.equal(getSession(), null)
    assert.equal(getProfileById(user.id), null)
    assert.deepEqual(requests.at(-1), {
      method: 'POST',
      path: '/logout',
      authorization: `Bearer ${token}`,
      body: null,
    })
  })

  it('enforces backend signup name and password lengths in Unicode code points', async () => {
    await assert.rejects(register({ name: 'A', email: 'a@example.test', password: 'a-secure-holiday-pass' }), /name must be between 2 and 80/)
    await assert.rejects(register({ name: 'Riley', email: 'a@example.test', password: 'short-pass' }), /password between 12 and 128/)
    await assert.rejects(register({ name: `${'A'.repeat(81)}`, email: 'a@example.test', password: 'a-secure-holiday-pass' }), /name must be between 2 and 80/)
    await assert.rejects(register({ name: 'Riley', email: 'a@example.test', password: '🎁'.repeat(129) }), /password between 12 and 128/)
    const unicodePasswordUser = await register({ name: '🎄'.repeat(80), email: 'unicode@example.test', password: '🎁'.repeat(12) })
    assert.equal(unicodePasswordUser.name, '🎄'.repeat(80))
    assert.deepEqual(requests.map(({ path }) => path), ['/signup', '/login', '/me'])
  })

  it('preserves API errors for invalid credentials and duplicate signup', async () => {
    await assert.rejects(login({ email: 'missing@example.test', password: 'not-the-password' }), /No account found/)
    await register({ name: 'Riley Morgan', email: 'riley@example.test', password: 'holiday-gift-password' })
    await assert.rejects(register({ name: 'Riley Morgan', email: 'riley@example.test', password: 'holiday-gift-password' }), (error) => {
      assert.equal(error.status, 409)
      return true
    })
  })

  it('does not treat a failed credential login as an expired existing session', async () => {
    const user = await register({ name: 'Riley Morgan', email: 'riley@example.test', password: 'holiday-gift-password' })
    const token = sessionStorage.getItem('robloxie.accessToken')

    await assert.rejects(login({ email: 'missing@example.test', password: 'not-the-password' }), /No account found/)

    assert.equal(sessionStorage.getItem('robloxie.accessToken'), token)
    assert.deepEqual(getSession(), user)
  })

  it('rejects missing login fields without making API requests', async () => {
    await assert.rejects(login({ email: '', password: 'holiday-gift-password' }), /Enter your email address/)
    await assert.rejects(login({ email: 'riley@example.test', password: '' }), /Enter your password/)
    assert.equal(requests.length, 0)
  })
})
