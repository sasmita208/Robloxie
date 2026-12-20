import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { setSessionForTesting } from './auth.js'
import { createApiClient } from './api.js'
import {
  createNotificationsService,
  getNotificationPreferences,
  mapNotification,
  saveNotificationPreferences,
} from './notifications.js'

const storage = new Map()
globalThis.window = {
  localStorage: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  },
  dispatchEvent: () => true,
}

const firstNotification = {
  id: 12,
  type: 'draw_active',
  group_id: 8,
  created_at: '2026-12-01T10:00:00.000Z',
  read_at: null,
}

function createService(responses) {
  const calls = []
  const client = {
    get: async (path) => {
      calls.push({ method: 'GET', path })
      if (typeof responses.get === 'function') return responses.get(path)
      return responses.get
    },
    patch: async (path, body) => {
      calls.push({ method: 'PATCH', path, body })
      if (typeof responses.patch === 'function') return responses.patch(path, body)
      return responses.patch
    },
  }
  return { service: createNotificationsService(client), calls }
}

beforeEach(() => {
  storage.clear()
  setSessionForTesting({ id: 'user-a' })
})

describe('backend notifications service', () => {
  it('maps backend fields to the existing card fields without assignment data', () => {
    assert.deepEqual(mapNotification(firstNotification), {
      id: '12',
      type: 'draw_active',
      groupId: '8',
      exchangeId: '8',
      title: 'A fresh Secret Santa draw is ready',
      message: 'The organiser completed a new draw. Your private assignment is ready to view.',
      href: '/exchange/8#draw',
      createdAt: '2026-12-01T10:00:00.000Z',
      readAt: null,
      read: false,
    })
    assert.equal(JSON.stringify(mapNotification(firstNotification)).includes('recipientId'), false)
  })

  it('loads all notification pages through the authenticated, caller-scoped endpoint', async () => {
    const { service, calls } = createService({
      get: (path) => path.includes('before_id')
        ? { notifications: [{ ...firstNotification, id: 11, read_at: '2026-12-02T10:00:00.000Z' }], next_before_id: null }
        : { notifications: [firstNotification], next_before_id: 11 },
    })

    const notifications = await service.getNotifications()

    assert.deepEqual(calls, [
      { method: 'GET', path: '/notifications?limit=100' },
      { method: 'GET', path: '/notifications?limit=100&before_id=11' },
    ])
    assert.deepEqual(notifications.map(({ id, read }) => ({ id, read })), [
      { id: '12', read: false },
      { id: '11', read: true },
    ])
    assert.equal(calls.some(({ path }) => path.includes('user_id')), false)
    assert.equal(storage.has('robloxie.notifications'), false)
  })

  it('uses the backend unread-count endpoint and validates its response', async () => {
    const { service, calls } = createService({
      get: { unread_count: 3 },
    })

    assert.equal(await service.getUnreadNotificationCount(), 3)
    assert.deepEqual(calls, [
      { method: 'GET', path: '/notifications/unread-count' },
    ])

    const invalid = createService({ get: { unread_count: -1 } })
    await assert.rejects(invalid.service.getUnreadNotificationCount(), /invalid unread notification count/)
  })

  it('marks one notification read with the required PATCH body', async () => {
    const readAt = '2026-12-02T10:00:00.000Z'
    const { service, calls } = createService({
      patch: (path) => ({ ...firstNotification, id: Number(path.split('/').at(-1)), read_at: readAt }),
    })

    const updated = await service.markNotificationRead('12')

    assert.deepEqual(calls, [{
      method: 'PATCH',
      path: '/notifications/12',
      body: { read: true },
    }])
    assert.equal(updated.read, true)
    assert.equal(updated.readAt, readAt)
  })

  it('marks all notifications read through the backend and returns the updated count', async () => {
    const { service, calls } = createService({
      patch: { updated_count: 4 },
    })

    assert.equal(await service.markAllNotificationsRead(), 4)
    assert.deepEqual(calls, [{
      method: 'PATCH',
      path: '/notifications/read-all',
      body: undefined,
    }])
  })

  it('rejects malformed notification pages and repeated cursors', async () => {
    const malformed = createService({ get: { notifications: [], next_before_id: 'bad' } })
    await assert.rejects(malformed.service.getNotifications(), /invalid notifications page/)

    const repeated = createService({
      get: { notifications: [firstNotification], next_before_id: 12 },
    })
    await assert.rejects(repeated.service.getNotifications(), /invalid notifications cursor/)
  })

  it('keeps notification preferences isolated in local storage when no preferences API is supplied', () => {
    assert.equal(getNotificationPreferences().inAppNotifications, true)
    saveNotificationPreferences({ wishlistReminders: false })
    setSessionForTesting({ id: 'user-b' })
    assert.equal(getNotificationPreferences().wishlistReminders, true)
    saveNotificationPreferences({ giftReminders: false })
    setSessionForTesting({ id: 'user-a' })
    assert.equal(getNotificationPreferences().wishlistReminders, false)
    assert.equal(getNotificationPreferences().giftReminders, true)
  })

  it('sends the signed-in bearer token without adding a user identifier to notification requests', async () => {
    const requests = []
    const client = createApiClient({
      baseUrl: 'http://localhost:8000',
      getToken: () => 'private-token',
      fetchImpl: async (url, options) => {
        requests.push({ url: String(url), authorization: options.headers.get('Authorization') })
        return new Response(JSON.stringify({ unread_count: 2 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      },
    })

    await createNotificationsService(client).getUnreadNotificationCount()

    assert.deepEqual(requests, [{
      url: 'http://localhost:8000/notifications/unread-count',
      authorization: 'Bearer private-token',
    }])
    assert.equal(requests[0].url.includes('user_id'), false)
  })
})
