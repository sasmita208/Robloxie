import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { setSessionForTesting } from './auth.js'
import { saveNotificationPreferences } from './notifications.js'
import { getReminders } from './reminders.js'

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
  setSessionForTesting({ id: 'user-a' })
  data.set('robloxie.exchanges', JSON.stringify([]))
})

function exchange({
  id,
  userId = 'user-a',
  status = 'active',
  date = '',
  wishlistDeadline = '',
  drawStatus = 'not-drawn',
  drawHistory = [],
}) {
  return {
    id,
    name: `Exchange ${id}`,
    organizerId: userId,
    participants: [{ id: userId, name: userId }],
    status,
    date,
    wishlistDeadline,
    drawStatus,
    drawHistory,
  }
}

function saveExchanges(exchanges) {
  data.set('robloxie.exchanges', JSON.stringify(exchanges))
}

describe('scheduled reminders', () => {
  it('creates one reminder per available date and uses the latest completed draw date', () => {
    saveExchanges([exchange({
      id: 'winter',
      date: '2026-12-24',
      wishlistDeadline: '2026-12-20',
      drawStatus: 'drawn',
      drawHistory: [
        { version: 1, createdAt: '2026-12-10T09:00:00.000Z' },
        { version: 2, createdAt: '2026-12-12T11:30:00.000Z' },
      ],
    })])

    const reminders = getReminders(new Date('2026-12-18T12:00:00'))
    assert.deepEqual(reminders.map(({ type }) => type), ['wishlist-deadline', 'event-day', 'draw-date'])
    assert.equal(reminders.filter(({ type }) => type === 'draw-date').length, 1)
    assert.equal(reminders.find(({ type }) => type === 'draw-date').dateValue, '2026-12-12T11:30:00.000Z')
    assert.deepEqual(reminders.map(({ status }) => status), ['Upcoming', 'Upcoming', 'Past'])
  })

  it('sorts upcoming reminders chronologically and marks dates due today', () => {
    saveExchanges([
      exchange({ id: 'later', date: '2026-12-25', wishlistDeadline: '2026-12-22' }),
      exchange({ id: 'sooner', date: '2026-12-23', wishlistDeadline: '2026-12-19' }),
      exchange({ id: 'today', date: '2026-12-18' }),
    ])

    const reminders = getReminders(new Date('2026-12-18T12:00:00'))
    assert.deepEqual(reminders.map(({ id }) => id), [
      'today:event-day',
      'sooner:wishlist-deadline',
      'later:wishlist-deadline',
      'sooner:event-day',
      'later:event-day',
    ])
    assert.equal(reminders[0].status, 'Due')
    assert.ok(reminders.slice(1).every(({ status }) => status === 'Upcoming'))
  })

  it('omits missing dates, inactive exchanges and exchanges belonging to other users', () => {
    saveExchanges([
      exchange({ id: 'no-dates' }),
      exchange({ id: 'bad-date', date: 'not-a-date', wishlistDeadline: '2026-02-31' }),
      exchange({ id: 'closed', status: 'disbanded', date: '2026-12-20' }),
      exchange({ id: 'another-user', userId: 'user-b', date: '2026-12-20' }),
    ])

    assert.deepEqual(getReminders(new Date('2026-12-18T12:00:00')), [])
  })

  it('respects global and category notification preferences', () => {
    saveExchanges([exchange({
      id: 'preferred',
      date: '2026-12-24',
      wishlistDeadline: '2026-12-20',
      drawStatus: 'drawn',
      drawHistory: [{ version: 1, createdAt: '2026-12-12T11:30:00.000Z' }],
    })])
    saveNotificationPreferences({ wishlistReminders: false, drawAnnouncements: false })

    assert.deepEqual(getReminders(new Date('2026-12-18T12:00:00')).map(({ type }) => type), ['event-day'])

    saveNotificationPreferences({ inAppNotifications: false })
    assert.deepEqual(getReminders(new Date('2026-12-18T12:00:00')), [])
  })
})
