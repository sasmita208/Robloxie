import { mockedCurrentUser, test, expect } from '../fixtures.js'
import { createExchange, freshAccount, joinExchange, login, logout, signup } from '../helpers.js'

test.describe('Notifications centre', () => {
  test('shows an empty state for a signed-in user with no notifications', async ({ page }) => {
    await signup(page, freshAccount('QA Notifications Empty'))
    await page.getByRole('link', { name: 'Notifications' }).click()

    await expect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'No notifications yet' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Mark all as read' })).toHaveCount(0)

    await page.getByRole('button', { name: 'Log out' }).click()
    await page.goto('/notifications')
    await expect(page).toHaveURL(/\/login$/)
  })

  test('displays private notifications, updates read counts and handles exchange navigation safely', async ({ page }) => {
    const owner = freshAccount('QA Notifications Owner')
    const member = freshAccount('QA Notifications Member')
    const guest = freshAccount('QA Notifications Guest')
    await signup(page, owner)
    const exchange = await createExchange(page, { name: 'QA Notification Exchange' })
    const exchangeUrl = page.url()
    await logout(page)

    await signup(page, member)
    await joinExchange(page, exchange.inviteCode)
    await logout(page)
    await signup(page, guest)
    await joinExchange(page, exchange.inviteCode)
    await logout(page)

    await login(page, owner)
    await page.goto(exchangeUrl)
    await page.locator('#restrictions').getByRole('button', { name: 'Finalise restrictions' }).click()
    await page.getByRole('button', { name: 'Run the draw' }).click()
    for (let redraw = 0; redraw < 3; redraw += 1) {
      await page.getByRole('button', { name: 'Redraw Secret Santa' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Yes, redraw Secret Santa' }).click()
      await expect(page.getByText(/A fresh draw is ready/)).toBeVisible()
    }

    const notificationsLink = page.getByRole('link', { name: 'Notifications, 3 unread' })
    await expect(notificationsLink).toBeVisible()
    await notificationsLink.click()
    const header = page.locator('.app-shell > .topbar')
    await expect(header).toBeVisible()
    await expect(header.getByRole('link', { name: 'My exchanges' })).toBeVisible()
    await expect(notificationsLink).toHaveClass(/\bactive\b/)
    await page.mouse.move(0, 0)
    expect(await notificationsLink.evaluate((link) => link.matches(':hover'))).toBe(false)
    await expect(notificationsLink).toHaveCSS('background-color', 'rgb(233, 238, 229)')
    await expect(notificationsLink).toHaveCSS('border-color', 'rgb(189, 201, 180)')
    await expect(header.getByRole('link', { name: 'Open your profile' })).toBeVisible()
    await expect(header.getByText(owner.name)).toBeVisible()
    await expect(header.getByRole('button', { name: 'Log out' })).toBeVisible()
    await expect(page.locator('.notifications-group[aria-label="Today"]')).toBeVisible()
    await expect(page.locator('.notification-card')).toHaveCount(3)
    await expect(page.locator('.notification-card').first().locator('time')).toBeVisible()
    await expect(page.locator('.notifications-page')).not.toContainText('recipientId')
    await expect(page.locator('.notifications-page')).not.toContainText(member.name)
    await expect(page.locator('.notifications-page')).not.toContainText(guest.name)

    const firstCard = page.locator('.notification-card').first()
    await firstCard.getByRole('button', { name: 'Mark as read' }).click()
    await expect(firstCard.locator('.notification-status')).toHaveText('Read')
    await expect(page.getByRole('link', { name: 'Notifications, 2 unread' })).toBeVisible()
    await page.getByRole('button', { name: 'Mark all as read' }).click()
    await expect(page.getByRole('link', { name: 'Notifications' })).toBeVisible()
    await expect(page.locator('.notification-status')).toHaveText(['Read', 'Read', 'Read'])

    await page.locator('.notification-open').first().click()
    await expect(page).toHaveURL(new RegExp(`/exchange/${exchangeUrl.split('/').pop()}#draw$`))

    await page.goto('/notifications')
    const ownerProfile = await mockedCurrentUser(page)
    await page.evaluate((userId) => {
      const notifications = JSON.parse(localStorage.getItem('robloxie.notifications'))
      notifications.push({
        id: 'stale-exchange-notification',
        userId,
        exchangeId: 'exchange-no-longer-accessible',
        title: 'A past exchange update',
        message: 'This exchange update is no longer available.',
        createdAt: new Date().toISOString(),
        read: false,
      })
      localStorage.setItem('robloxie.notifications', JSON.stringify(notifications))
    }, ownerProfile.id)
    await page.goto('/notifications')
    await expect(page.getByRole('link', { name: 'Notifications, 1 unread' })).toBeVisible()
    await page.getByRole('button', { name: 'Open notification: A past exchange update' }).click()
    await expect(page).toHaveURL(/\/notifications$/)
    await expect(page.getByRole('status')).toHaveText('This exchange is no longer available to you.')
    await expect(page.getByRole('link', { name: 'Notifications' })).toBeVisible()
  })
})
