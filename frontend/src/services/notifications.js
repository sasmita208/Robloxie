import { getSession } from './auth.js'
import { readStorage, writeStorage } from './storage.js'

const NOTIFICATION_KEY = 'notifications'
const NOTIFICATION_PREFERENCES_KEY = 'notificationPreferences'
const NOTIFICATIONS_UPDATED_EVENT = 'robloxie:notifications-updated'
const DEFAULT_NOTIFICATION_PREFERENCES = {
  inAppNotifications: true,
  wishlistReminders: true,
  giftReminders: true,
  drawAnnouncements: true,
  eventDayReminders: true,
}

function notifyNotificationsUpdated() {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(NOTIFICATIONS_UPDATED_EVENT))
  }
}

export function addDrawNotifications(exchangeId, participants, drawVersion, createdAt) {
  const notifications = readStorage(NOTIFICATION_KEY, [])
  const created = participants.map((participant) => ({
    id: crypto.randomUUID(),
    userId: participant.id,
    exchangeId,
    type: 'new-assignments-released',
    title: 'A fresh Secret Santa draw is ready',
    message: 'The organiser completed a new draw. Your private assignment is ready to view.',
    href: `/exchange/${exchangeId}#draw`,
    drawVersion,
    createdAt,
    read: false,
  }))
  writeStorage(NOTIFICATION_KEY, [...notifications, ...created])
  notifyNotificationsUpdated()
  return created
}

export function addPrivateNotification(userId, notification) {
  return addPrivateNotifications([{ userId, ...notification }])[0]
}

export function addPrivateNotifications(entries) {
  const notifications = readStorage(NOTIFICATION_KEY, [])
  const created = entries.map((entry) => ({
    id: crypto.randomUUID(),
    ...entry,
    createdAt: entry.createdAt || new Date().toISOString(),
    read: false,
  }))
  writeStorage(NOTIFICATION_KEY, [...notifications, ...created])
  notifyNotificationsUpdated()
  return created
}

export function getNotifications() {
  const userId = getSession()?.id
  if (!userId) return []
  return readStorage(NOTIFICATION_KEY, []).filter((notification) => notification.userId === userId)
}

export function getUnreadNotificationCount() {
  return getNotifications().filter((notification) => !notification.read).length
}

export function markNotificationRead(notificationId) {
  const userId = getSession()?.id
  if (!userId) return false

  const notifications = readStorage(NOTIFICATION_KEY, [])
  let changed = false
  const updated = notifications.map((notification) => {
    if (notification.userId !== userId || notification.id !== notificationId || notification.read) {
      return notification
    }
    changed = true
    return { ...notification, read: true }
  })

  if (changed) {
    writeStorage(NOTIFICATION_KEY, updated)
    notifyNotificationsUpdated()
  }
  return changed
}

export function markAllNotificationsRead() {
  const userId = getSession()?.id
  if (!userId) return 0

  const notifications = readStorage(NOTIFICATION_KEY, [])
  let updatedCount = 0
  const updated = notifications.map((notification) => {
    if (notification.userId !== userId || notification.read) return notification
    updatedCount += 1
    return { ...notification, read: true }
  })

  if (updatedCount) {
    writeStorage(NOTIFICATION_KEY, updated)
    notifyNotificationsUpdated()
  }
  return updatedCount
}

export function getNotificationPreferences() {
  const userId = getSession()?.id
  if (!userId) return { ...DEFAULT_NOTIFICATION_PREFERENCES }

  const preferencesByUser = readStorage(NOTIFICATION_PREFERENCES_KEY, {})
  const saved = preferencesByUser && typeof preferencesByUser === 'object' && !Array.isArray(preferencesByUser)
    ? preferencesByUser[userId]
    : null

  return Object.fromEntries(Object.entries(DEFAULT_NOTIFICATION_PREFERENCES).map(([key, defaultValue]) => [
    key,
    typeof saved?.[key] === 'boolean' ? saved[key] : defaultValue,
  ]))
}

export function saveNotificationPreferences(preferences) {
  const userId = getSession()?.id
  if (!userId) throw new Error('Sign in to save notification preferences.')
  if (!preferences || typeof preferences !== 'object' || Array.isArray(preferences)) {
    throw new Error('Notification preferences must be provided as an object.')
  }

  const updated = getNotificationPreferences()
  for (const [key, value] of Object.entries(preferences)) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_NOTIFICATION_PREFERENCES, key)) {
      throw new Error(`Unknown notification preference: ${key}.`)
    }
    if (typeof value !== 'boolean') {
      throw new Error(`Notification preference "${key}" must be true or false.`)
    }
    updated[key] = value
  }

  const preferencesByUser = readStorage(NOTIFICATION_PREFERENCES_KEY, {})
  const stored = preferencesByUser && typeof preferencesByUser === 'object' && !Array.isArray(preferencesByUser)
    ? preferencesByUser
    : {}
  writeStorage(NOTIFICATION_PREFERENCES_KEY, { ...stored, [userId]: updated })
  return updated
}
