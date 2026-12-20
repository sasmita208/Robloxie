import { getSession } from './auth.js'
import { listForUser } from './exchanges.js'
import { getNotificationPreferences } from './notifications.js'

const STATUS_ORDER = { Due: 0, Upcoming: 1, Past: 2 }

function parseReminderDate(value) {
  if (typeof value !== 'string' || !value.trim()) return null

  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value)
  let date
  if (dateOnly) {
    const [year, month, day] = value.split('-').map(Number)
    date = new Date(year, month - 1, day, 12)
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  } else {
    date = new Date(value)
  }
  if (Number.isNaN(date.getTime())) return null
  return { date, dateOnly }
}

function reminderStatus(date, now) {
  const reminderDay = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const currentDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (reminderDay < currentDay) return 'Past'
  if (reminderDay === currentDay) return 'Due'
  return 'Upcoming'
}

function addReminder(reminders, exchange, type, title, description, dateValue, now) {
  const parsedDate = parseReminderDate(dateValue)
  if (!parsedDate) return

  reminders.push({
    id: `${exchange.id}:${type}`,
    type,
    title,
    description,
    exchangeId: exchange.id,
    exchangeName: exchange.name,
    dateValue,
    dateOnly: parsedDate.dateOnly,
    status: reminderStatus(parsedDate.date, now),
    sortTime: parsedDate.date.getTime(),
  })
}

function activeExchange(exchange) {
  return exchange.status !== 'disbanded' && exchange.status !== 'closed' && !exchange.closed
}

export function getReminders(now = new Date()) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error('A valid current date is required to build reminders.')
  }

  const userId = getSession()?.id
  if (!userId) return []

  const preferences = getNotificationPreferences()
  if (!preferences.inAppNotifications) return []

  const reminders = []
  for (const exchange of listForUser(userId).filter(activeExchange)) {
    if (preferences.wishlistReminders) {
      addReminder(
        reminders,
        exchange,
        'wishlist-deadline',
        'Wishlist deadline',
        'Add or update your wishlist before this deadline.',
        exchange.wishlistDeadline,
        now,
      )
    }

    if (preferences.drawAnnouncements && exchange.drawStatus === 'drawn') {
      const currentDraw = Array.isArray(exchange.drawHistory) ? exchange.drawHistory.at(-1) : null
      addReminder(
        reminders,
        exchange,
        'draw-date',
        'Draw date',
        'The current Secret Santa draw was completed.',
        currentDraw?.createdAt,
        now,
      )
    }

    if (preferences.eventDayReminders) {
      addReminder(
        reminders,
        exchange,
        'event-day',
        'Secret Santa event day',
        'Your exchange’s gift-giving day.',
        exchange.date,
        now,
      )
    }
  }

  return reminders
    .sort((first, second) => {
      const statusDifference = STATUS_ORDER[first.status] - STATUS_ORDER[second.status]
      if (statusDifference) return statusDifference
      return first.status === 'Past'
        ? second.sortTime - first.sortTime
        : first.sortTime - second.sortTime
    })
    .map((reminder) => {
      const { sortTime: _sortTime, ...visibleReminder } = reminder
      return visibleReminder
    })
}
