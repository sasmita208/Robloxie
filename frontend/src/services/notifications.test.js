import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import {
  addDrawNotifications,
  getNotifications,
  getNotificationPreferences,
  getUnreadNotificationCount,
  markAllNotificationsRead,
  markNotificationRead,
  saveNotificationPreferences,
} from './notifications.js'

const data = new Map()
globalThis.window = {
  localStorage: {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  },
  dispatchEvent: () => true,
}

beforeEach(() => {
  data.clear()
  data.set('robloxie.session', JSON.stringify({ id: 'user-a' }))
})

function seedNotifications(notifications) {
  data.set('robloxie.notifications', JSON.stringify(notifications))
}

function setCurrentUser(userId) {
  data.set('robloxie.session', JSON.stringify({ id: userId }))
}

describe('notifications', () => {
  it('only returns the signed-in user’s notifications and counts unread records', () => {
    seedNotifications([
      { id: 'a1', userId: 'user-a', read: false },
      { id: 'a2', userId: 'user-a', read: true },
      { id: 'a3', userId: 'user-a' },
      { id: 'b1', userId: 'user-b', read: false },
    ])

    assert.deepEqual(getNotifications().map(({ id }) => id), ['a1', 'a2', 'a3'])
    assert.equal(getUnreadNotificationCount(), 2)
  })

  it('marks only the signed-in user’s matching notification as read', () => {
    seedNotifications([
      { id: 'mine', userId: 'user-a', read: false },
      { id: 'theirs', userId: 'user-b', read: false },
    ])

    assert.equal(markNotificationRead('theirs'), false)
    assert.equal(markNotificationRead('mine'), true)
    assert.equal(markNotificationRead('mine'), false)
    assert.deepEqual(JSON.parse(data.get('robloxie.notifications')), [
      { id: 'mine', userId: 'user-a', read: true },
      { id: 'theirs', userId: 'user-b', read: false },
    ])
    assert.equal(getUnreadNotificationCount(), 0)
  })

  it('marks all and only the signed-in user’s unread notifications as read', () => {
    seedNotifications([
      { id: 'a1', userId: 'user-a', read: false },
      { id: 'a2', userId: 'user-a' },
      { id: 'a3', userId: 'user-a', read: true },
      { id: 'b1', userId: 'user-b', read: false },
    ])

    assert.equal(markAllNotificationsRead(), 2)
    assert.equal(markAllNotificationsRead(), 0)
    assert.deepEqual(JSON.parse(data.get('robloxie.notifications')), [
      { id: 'a1', userId: 'user-a', read: true },
      { id: 'a2', userId: 'user-a', read: true },
      { id: 'a3', userId: 'user-a', read: true },
      { id: 'b1', userId: 'user-b', read: false },
    ])
    assert.equal(getUnreadNotificationCount(), 0)
  })

  it('creates metadata-only draw notifications without exposing assignments', () => {
    const createdAt = '2026-12-01T10:00:00.000Z'
    const created = addDrawNotifications('exchange-1', [
      { id: 'user-a' },
      { id: 'user-b' },
    ], 4, createdAt)

    assert.equal(created.length, 2)
    assert.ok(created.every((notification) => notification.drawVersion === 4 && notification.createdAt === createdAt && !notification.read))
    assert.equal(JSON.stringify(created).includes('recipientId'), false)
    assert.equal(JSON.stringify(created).includes('giverId'), false)
    assert.deepEqual(getNotifications().map(({ userId }) => userId), ['user-a'])
  })

  it('returns enabled defaults when the signed-in user has no saved preferences', () => {
    assert.deepEqual(getNotificationPreferences(), {
      inAppNotifications: true,
      wishlistReminders: true,
      giftReminders: true,
      drawAnnouncements: true,
      eventDayReminders: true,
    })
  })

  it('saves and loads the signed-in user’s preferences', () => {
    const saved = saveNotificationPreferences({ wishlistReminders: false, drawAnnouncements: false })

    assert.deepEqual(saved, {
      inAppNotifications: true,
      wishlistReminders: false,
      giftReminders: true,
      drawAnnouncements: false,
      eventDayReminders: true,
    })
    assert.deepEqual(getNotificationPreferences(), saved)
  })

  it('keeps preferences isolated between users', () => {
    saveNotificationPreferences({ wishlistReminders: false })
    setCurrentUser('user-b')
    assert.equal(getNotificationPreferences().wishlistReminders, true)
    saveNotificationPreferences({ eventDayReminders: false })

    setCurrentUser('user-a')
    assert.equal(getNotificationPreferences().wishlistReminders, false)
    assert.equal(getNotificationPreferences().eventDayReminders, true)
    setCurrentUser('user-b')
    assert.equal(getNotificationPreferences().eventDayReminders, false)
  })

  it('retains preferences after signing out and signing back in', () => {
    const saved = saveNotificationPreferences({ giftReminders: false, eventDayReminders: false })
    data.delete('robloxie.session')
    assert.equal(getNotificationPreferences().giftReminders, true)
    setCurrentUser('user-a')

    assert.deepEqual(getNotificationPreferences(), saved)
  })
})
