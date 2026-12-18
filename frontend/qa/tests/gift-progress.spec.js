import { test, expect } from '../fixtures.js'
import { createExchange, freshAccount, joinExchange, login, logout, signup } from '../helpers.js'

test.describe('Gift progress', () => {
  test('shows a helpful state before a valid draw exists', async ({ page }) => {
    await signup(page, freshAccount('QA Gift Progress Waiting'))
    await createExchange(page, { name: 'QA Gift Progress Waiting Exchange' })

    await expect(page.getByRole('heading', { name: 'Gift progress', exact: true })).toBeVisible()
    await expect(page.getByText('Progress is not available yet')).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Your gift progress' })).toHaveCount(0)
  })

  test('lets a giver update only their own progress and gives organisers aggregate counts', async ({ page }) => {
    const owner = freshAccount('QA Progress Organiser')
    const member = freshAccount('QA Progress Member')
    const guest = freshAccount('QA Progress Guest')
    await signup(page, owner)
    const exchange = await createExchange(page, { name: 'QA Gift Progress Exchange' })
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

    const ownProgress = page.locator('.gift-progress-section')
    const statusControl = ownProgress.getByRole('combobox', { name: 'Your gift progress' })
    await expect(statusControl).toHaveValue('not-started')
    await expect(page.getByRole('region', { name: 'Aggregate gift progress' })).toBeVisible()
    const aggregate = page.getByRole('region', { name: 'Aggregate gift progress' })
    await expect(aggregate.locator('.gift-progress-count').filter({ hasText: 'Total gifts' })).toContainText('3')
    await expect(aggregate.locator('.gift-progress-count').filter({ hasText: 'Not started' })).toContainText('3')

    const progressTab = await page.context().newPage()
    await progressTab.goto(exchangeUrl)
    const exchangeId = new URL(exchangeUrl).pathname.split('/').pop()
    const giverId = await progressTab.evaluate(({ exchangeId, giverName }) => {
      const exchange = JSON.parse(localStorage.getItem('robloxie.exchanges')).find(({ id }) => id === exchangeId)
      return exchange.participants.find(({ name }) => name === giverName).id
    }, { exchangeId, giverName: guest.name })
    await progressTab.evaluate(({ exchangeId, giverId }) => {
      const exchange = JSON.parse(localStorage.getItem('robloxie.exchanges')).find(({ id }) => id === exchangeId)
      const records = JSON.parse(localStorage.getItem('robloxie.giftProgress') || '[]')
      records.push({
        exchangeId,
        giverId,
        drawVersion: exchange.drawVersion || exchange.drawHistory?.length || 1,
        status: 'purchased',
        updatedAt: new Date().toISOString(),
      })
      localStorage.setItem('robloxie.giftProgress', JSON.stringify(records))
    }, { exchangeId, giverId })
    await expect(aggregate.locator('.gift-progress-count').filter({ hasText: 'Purchased' })).toContainText('1')
    await expect(aggregate.locator('.gift-progress-count').filter({ hasText: 'Not started' })).toContainText('2')

    await statusControl.selectOption('packed')
    await expect(ownProgress.locator('.gift-progress-updated')).toContainText('Last updated')
    await expect(ownProgress.locator('.gift-progress-updated time')).toBeVisible()
    await expect(aggregate.locator('.gift-progress-count').filter({ hasText: 'Packed' })).toContainText('1')
    await expect(aggregate.locator('.gift-progress-count').filter({ hasText: 'Purchased' })).toContainText('1')
    await expect(aggregate.locator('.gift-progress-count').filter({ hasText: 'Not started' })).toContainText('1')
    await expect(ownProgress).not.toContainText(member.name)
    await expect(ownProgress).not.toContainText(guest.name)
    await expect(ownProgress).not.toContainText('recipientId')
    await expect(aggregate).not.toContainText(owner.name)
    await expect(aggregate).not.toContainText(member.name)
    await expect(aggregate).not.toContainText(guest.name)
    await expect(aggregate).not.toContainText('giverId')
    await expect(aggregate).not.toContainText('recipientId')
    await progressTab.close()

    await logout(page)
    await login(page, member)
    await page.goto(exchangeUrl)
    await expect(page.locator('.gift-progress-section').getByRole('combobox', { name: 'Your gift progress' })).toHaveValue('not-started')
    await expect(page.getByRole('region', { name: 'Aggregate gift progress' })).toHaveCount(0)
    await page.locator('.gift-progress-section').getByRole('combobox', { name: 'Your gift progress' }).selectOption('purchased')
    await expect(page.locator('.gift-progress-section').getByRole('combobox', { name: 'Your gift progress' })).toHaveValue('purchased')
  })
})
