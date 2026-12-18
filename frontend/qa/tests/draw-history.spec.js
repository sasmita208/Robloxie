import { test, expect } from '../fixtures.js'
import { createExchange, freshAccount, joinExchange, login, logout, signup } from '../helpers.js'

test.describe('Draw history', () => {
  test('shows an empty state and a private chronological timeline for draws', async ({ page }) => {
    const owner = freshAccount('QA History Organiser')
    const member = freshAccount('QA History Member')
    const guest = freshAccount('QA History Guest')
    const privateReason = 'HISTORY-PRIVATE-RESTRICTION-REASON'

    await signup(page, owner)
    const exchange = await createExchange(page, { name: 'QA Draw History' })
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
    const history = page.locator('#draw-history')
    await expect(history.getByRole('heading', { name: 'No draw history yet' })).toBeVisible()
    await logout(page)

    await login(page, member)
    await page.goto(exchangeUrl)
    const restrictions = page.locator('#restrictions')
    await restrictions.getByLabel('Participant').selectOption({ label: guest.name })
    await restrictions.getByLabel('Optional reason').fill(privateReason)
    await restrictions.getByRole('button', { name: 'Send private request' }).click()
    await logout(page)

    await login(page, owner)
    await page.goto(exchangeUrl)
    await page.locator('#restrictions').getByRole('button', { name: 'Finalise restrictions' }).click()
    await page.getByRole('button', { name: 'Run the draw' }).click()
    await expect(history.getByRole('heading', { name: 'Initial draw completed' })).toBeVisible()
    await expect(history.getByText('Draw version 1')).toBeVisible()
    const activity = page.locator('#activity')
    await expect(activity).not.toContainText('completed the Secret Santa draw')

    await page.getByRole('button', { name: 'Redraw Secret Santa' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Yes, redraw Secret Santa' }).click()
    await expect(history.getByRole('heading', { name: 'General redraw completed' })).toBeVisible()
    await expect(history.getByText('Draw version 2')).toBeVisible()
    await expect(activity).not.toContainText('completed the replacement draw')

    const titles = await history.locator('.draw-history-event h3').allTextContents()
    expect(titles.slice(0, 2)).toEqual(['General redraw completed', 'Initial draw completed'])
    const timestamps = await history.locator('time').evaluateAll((elements) => elements.map((element) => Date.parse(element.dateTime)))
    expect(timestamps.every((timestamp, index) => index === 0 || timestamps[index - 1] >= timestamp)).toBe(true)
    await expect(history).not.toContainText(privateReason)
    await expect(history).not.toContainText(member.name)
    await expect(history).not.toContainText(guest.name)
    await expect(history).not.toContainText('giverId')
    await expect(history).not.toContainText('recipientId')

    await logout(page)
    await login(page, member)
    await page.goto(exchangeUrl)
    const memberHistory = page.locator('#draw-history')
    await expect(memberHistory.getByRole('heading', { name: 'General redraw completed' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Redraw Secret Santa' })).toHaveCount(0)
    await expect(memberHistory).not.toContainText(privateReason)
    await expect(memberHistory).not.toContainText('recipientId')
  })
})
