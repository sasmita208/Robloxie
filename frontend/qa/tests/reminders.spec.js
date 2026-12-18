import { test, expect } from '../fixtures.js'
import { freshAccount, signup } from '../helpers.js'

test.describe('Scheduled reminders', () => {
  test('shows a friendly empty state when the user has no dated active exchanges', async ({ page }) => {
    await signup(page, freshAccount('QA Reminders Empty'))
    await page.getByRole('link', { name: 'Reminders' }).click()

    await expect(page.getByRole('heading', { name: 'Scheduled reminders' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'No reminders yet' })).toBeVisible()
  })

  test('sorts dated reminders, respects preferences and links to the exchange', async ({ page }) => {
    await signup(page, freshAccount('QA Reminders User'))
    await page.evaluate(() => {
      const session = JSON.parse(localStorage.getItem('robloxie.session'))
      const formatDate = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
      const dateInDays = (days) => {
        const date = new Date()
        date.setHours(12, 0, 0, 0)
        date.setDate(date.getDate() + days)
        return formatDate(date)
      }
      const participant = { id: session.id, name: session.name, email: session.email }
      const exchange = (id, name, date, wishlistDeadline, drawStatus = 'not-drawn', drawHistory = []) => ({
        id,
        name,
        description: '',
        budget: 50,
        currency: 'USD',
        date,
        wishlistDeadline,
        organizerId: session.id,
        inviteCode: id.toUpperCase(),
        participants: [participant],
        status: 'active',
        drawStatus,
        drawVersion: drawHistory.length,
        drawHistory,
        restrictions: [],
        restrictionsFinalized: false,
        activity: [],
        departures: [],
      })
      const previousDrawDate = new Date()
      previousDrawDate.setDate(previousDrawDate.getDate() - 5)
      localStorage.setItem('robloxie.exchanges', JSON.stringify([
        exchange('reminder-near', 'Winter Gift Circle', dateInDays(14), dateInDays(4), 'drawn', [
          { version: 1, createdAt: new Date(previousDrawDate.getTime() - 86400000).toISOString() },
          { version: 2, createdAt: previousDrawDate.toISOString() },
        ]),
        exchange('reminder-far', 'Snowy Friends Exchange', dateInDays(28), dateInDays(9)),
      ]))
    })
    await page.getByRole('link', { name: 'Reminders' }).click()

    const cards = page.locator('.reminder-card')
    await expect(cards).toHaveCount(5)
    await expect.poll(() => cards.evaluateAll((items) => items.map((item) => item.dataset.reminderId))).toEqual([
      'reminder-near:wishlist-deadline',
      'reminder-far:wishlist-deadline',
      'reminder-near:event-day',
      'reminder-far:event-day',
      'reminder-near:draw-date',
    ])
    await expect(cards.nth(0).locator('.reminder-status')).toHaveText('Upcoming')
    await expect(cards.nth(4).locator('.reminder-status')).toHaveText('Past')
    await expect(cards.nth(0).locator('.reminder-exchange-name')).toHaveText('Winter Gift Circle')
    await expect(cards.nth(4).locator('time')).toContainText(',')
    await cards.nth(1).getByRole('link', { name: 'View exchange' }).click()
    await expect(page).toHaveURL(/\/exchange\/reminder-far$/)
    await expect(page.getByRole('heading', { name: 'Snowy Friends Exchange' })).toBeVisible()

    await page.getByRole('link', { name: 'Open your profile' }).click()
    await page.getByRole('switch', { name: 'Event-day reminders' }).uncheck()
    await expect(page.getByRole('status')).toHaveText('Notification preferences saved.')
    await page.getByRole('link', { name: 'Reminders' }).click()
    await expect(page.locator('.reminder-card[data-reminder-type="event-day"]')).toHaveCount(0)
    await expect(page.locator('.reminder-card')).toHaveCount(3)
  })
})
