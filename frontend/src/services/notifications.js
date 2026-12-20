import { apiClient } from './api.js'
import { getSession } from './auth.js'
import { readStorage, writeStorage } from './storage.js'

const NOTIFICATION_PREFERENCES_KEY = 'notificationPreferences'
export const NOTIFICATIONS_UPDATED_EVENT = 'robloxie:notifications-updated'
const NOTIFICATION_PAGE_SIZE = 100
const DEFAULT_NOTIFICATION_PREFERENCES = {
  inAppNotifications: true,
  wishlistReminders: true,
  giftReminders: true,
  drawAnnouncements: true,
  eventDayReminders: true,
}

const NOTIFICATION_COPY = {
  approval_required: {
    title: 'Your draw needs approval',
    message: 'A draw is waiting for your review.',
  },
  repair_required: {
    title: 'A fresh draw is needed',
    message: 'A change to this exchange means the organiser needs to review the draw.',
  },
  draw_active: {
    title: 'A fresh Secret Santa draw is ready',
    message: 'The organiser completed a new draw. Your private assignment is ready to view.',
  },
    draw_invalidated: {
    title: 'A participant has left the exchange',
    message: 'The previous Secret Santa draw is no longer valid. The organiser will decide whether to approve a fresh draw or disband the exchange.',
  },
  exchange_disbanded: {
    title: 'This exchange has been disbanded',
    message: 'The organiser has archived this exchange. Its Secret Santa draw and invitation are no longer active.',
  },
  restriction_request_received: {
    title: 'A participant requested a restriction',
    message: 'Review the restriction request for this exchange.',
  },
  restriction_request_approved: {
    title: 'Your restriction request was approved',
    message: 'The organiser approved your restriction request.',
  },
  restriction_request_rejected: {
    title: 'Your restriction request was declined',
    message: 'The organiser declined your restriction request.',
  },
  redraw_request_received: {
    title: 'A participant requested a redraw',
    message: 'Review the redraw request for this exchange.',
  },
  redraw_request_approved: {
    title: 'Your redraw request was approved',
    message: 'The organiser approved your redraw request. Your current assignment remains active until a new draw is completed.',
  },
  redraw_request_rejected: {
    title: 'Your redraw request was declined',
    message: 'The organiser declined your redraw request. Your current assignment remains active.',
  },
  wishlist_reminder: {
    title: 'A wishlist reminder',
    message: 'Take a moment to review your wishlist for this exchange.',
  },
  gift_deadline_reminder: {
    title: 'A gift deadline is coming up',
    message: 'Check the gift deadline for this exchange.',
  },
  event_day_reminder: {
    title: 'Your exchange day is here',
    message: 'Your exchange event is coming up.',
  },
}

function notifyNotificationsUpdated() {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(NOTIFICATIONS_UPDATED_EVENT))
  }
}

function positiveInteger(value, label) {
  const parsed = typeof value === 'string' && /^[1-9]\d*$/.test(value)
    ? Number(value)
    : value
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`The API returned an invalid ${label}.`)
  }
  return parsed
}

export function mapNotification(data) {
  if (
    !data
    || typeof data !== 'object'
    || Array.isArray(data)
    || typeof data.type !== 'string'
    || typeof data.created_at !== 'string'
    || Number.isNaN(Date.parse(data.created_at))
    || !(data.read_at === null || (
      typeof data.read_at === 'string' && !Number.isNaN(Date.parse(data.read_at))
    ))
  ) {
    throw new Error('The API returned an invalid notification.')
  }

  const id = positiveInteger(data.id, 'notification ID')
  const groupId = String(positiveInteger(data.group_id, 'notification group ID'))
  const copy = NOTIFICATION_COPY[data.type] || {
    title: 'An update from your exchange',
    message: 'Open to view this exchange update.',
  }

  return {
    id: String(id),
    type: data.type,
    groupId,
    exchangeId: groupId,
    title: copy.title,
    message: copy.message,
    href: data.type === 'exchange_disbanded'
  ? '/dashboard'
  : `/exchange/${encodeURIComponent(groupId)}#draw`,
    createdAt: data.created_at,
    readAt: data.read_at,
    read: data.read_at !== null,
  }
}

function mapNotificationPage(data) {
  if (
    !data
    || typeof data !== 'object'
    || !Array.isArray(data.notifications)
    || !(data.next_before_id === null || Number.isSafeInteger(data.next_before_id))
  ) {
    throw new Error('The API returned an invalid notifications page.')
  }
  return {
    notifications: data.notifications.map(mapNotification),
    nextBeforeId: data.next_before_id === null
      ? null
      : positiveInteger(data.next_before_id, 'notification cursor'),
  }
}

export function createNotificationsService(client) {
  return {
    async getNotifications() {
      const notifications = []
      const seenCursors = new Set()
      let beforeId = null

      while (true) {
        const query = new URLSearchParams({ limit: String(NOTIFICATION_PAGE_SIZE) })
        if (beforeId !== null) query.set('before_id', String(beforeId))

        const page = mapNotificationPage(
          await client.get(`/notifications?${query.toString()}`),
        )
        notifications.push(...page.notifications)

        if (page.nextBeforeId === null) return notifications
        if (seenCursors.has(page.nextBeforeId) || page.notifications.length === 0) {
          throw new Error('The API returned an invalid notifications cursor.')
        }
        seenCursors.add(page.nextBeforeId)
        beforeId = page.nextBeforeId
      }
    },

    async getUnreadNotificationCount() {
      const result = await client.get('/notifications/unread-count')
      const count = result?.unread_count
      if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error('The API returned an invalid unread notification count.')
      }
      return count
    },

    async markNotificationRead(notificationId) {
      const id = positiveInteger(notificationId, 'notification ID')
      const updated = mapNotification(
        await client.patch(`/notifications/${id}`, { read: true }),
      )
      notifyNotificationsUpdated()
      return updated
    },

    async markAllNotificationsRead() {
      const result = await client.patch('/notifications/read-all')
      const count = result?.updated_count
      if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error('The API returned an invalid updated notification count.')
      }
      notifyNotificationsUpdated()
      return count
    },
  }
}

const service = createNotificationsService(apiClient)

export const getNotifications = service.getNotifications
export const getUnreadNotificationCount = service.getUnreadNotificationCount
export const markNotificationRead = service.markNotificationRead
export const markAllNotificationsRead = service.markAllNotificationsRead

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
