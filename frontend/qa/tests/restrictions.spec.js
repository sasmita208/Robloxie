import { test, expect } from '../fixtures.js'
import { createExchange, freshAccount, joinExchange, login, logout, signup } from '../helpers.js'

test.describe('Restriction requests and organiser review', () => {
  test('clears exchange-specific restriction requests when navigating between exchanges', async ({ page }) => {
    const organiser = freshAccount('QA Scoped Restriction Organiser')
    const otherOrganiser = freshAccount('QA Other Exchange Organiser')
    const requester = freshAccount('QA Scoped Restriction Requester')
    const privateReason = 'EXCHANGE-A-PRIVATE-REASON'

    await signup(page, organiser)
    const firstExchange = await createExchange(page, { name: 'QA Scoped Restrictions A' })
    const firstExchangeUrl = page.url()
    await logout(page)

    await signup(page, otherOrganiser)
    const secondExchange = await createExchange(page, { name: 'QA Scoped Restrictions B' })
    const secondExchangeUrl = page.url()
    await logout(page)

    await signup(page, requester)
    await joinExchange(page, firstExchange.inviteCode)
    const requesterRestrictions = page.locator('#restrictions')
    await requesterRestrictions.getByLabel('Participant').selectOption({ label: organiser.name })
    await requesterRestrictions.getByLabel('Optional reason').fill(privateReason)
    await requesterRestrictions.getByRole('button', { name: 'Send private request' }).click()
    await logout(page)

    await login(page, organiser)
    await joinExchange(page, secondExchange.inviteCode)
    await page.goto(firstExchangeUrl)
    const firstRestrictions = page.locator('#restrictions')
    await expect(firstRestrictions.getByText(privateReason)).toBeVisible()

    await page.evaluate((url) => {
      window.history.pushState({}, '', url)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, secondExchangeUrl)

    await expect(page.getByRole('heading', { name: 'QA Scoped Restrictions B' })).toBeVisible()
    const secondRestrictions = page.locator('#restrictions')
    await expect(secondRestrictions.getByRole('heading', { name: 'Your requests' })).toBeVisible()
    await expect(secondRestrictions.getByText(privateReason)).toHaveCount(0)
    await expect(secondRestrictions.getByRole('heading', { name: 'Participant requests' })).toHaveCount(0)
  })

  test('participants can submit, cancel and privately view requests; organiser approves and finalises', async ({ page }) => {
    const owner = freshAccount('QA Restriction Organiser')
    const requester = freshAccount('QA Restriction Requester')
    const target = freshAccount('QA Restriction Target')
    await signup(page, owner)
    const exchange = await createExchange(page, { name: 'QA Restriction Privacy' })
    const exchangeUrl = page.url()
    await logout(page)

    await signup(page, requester)
    await joinExchange(page, exchange.inviteCode)
    await logout(page)
    await signup(page, target)
    await joinExchange(page, exchange.inviteCode)
    await logout(page)

    await login(page, requester)
    await page.goto(exchangeUrl)
    const restrictionPanel = page.locator('#restrictions')
    await assertRestrictionLayout(page)
    await restrictionPanel.getByLabel('Participant').selectOption({ label: target.name })
    await restrictionPanel.getByLabel('Optional reason').fill('We share a household.')
    await restrictionPanel.getByRole('button', { name: 'Send private request' }).click()
    await expect(restrictionPanel.locator('.restriction-status-pending')).toBeVisible()
    await expect(restrictionPanel.getByText('We share a household.')).toBeVisible()

    await restrictionPanel.getByLabel('Participant').selectOption({ label: target.name })
    await restrictionPanel.getByRole('button', { name: 'Send private request' }).click()
    await expect(restrictionPanel.getByText(/already have a pending request/)).toBeVisible()
    await restrictionPanel.getByRole('button', { name: 'Cancel request' }).click()
    await expect(restrictionPanel.locator('.restriction-status-cancelled')).toBeVisible()

    await restrictionPanel.getByLabel('Participant').selectOption({ label: target.name })
    await restrictionPanel.getByLabel('Optional reason').fill('Please keep this pair separate.')
    await restrictionPanel.getByRole('button', { name: 'Send private request' }).click()
    await expect(restrictionPanel.locator('.restriction-status-pending')).toBeVisible()
    await logout(page)

    await login(page, target)
    await page.goto(exchangeUrl)
    const targetRestrictions = page.locator('#restrictions')
    await expect(targetRestrictions.getByText('You haven’t made any restriction requests for this exchange.')).toBeVisible()
    await expect(targetRestrictions.getByText('Please keep this pair separate.')).toHaveCount(0)
    await expect(targetRestrictions.getByRole('heading', { name: 'Participant requests' })).toHaveCount(0)
    await logout(page)

    await login(page, owner)
    await page.goto(exchangeUrl)
    const organizerRestrictions = page.locator('#restrictions')
    const pendingCard = organizerRestrictions.locator('.restriction-request-card').filter({ hasText: 'Please keep this pair separate.' })
    await expect(pendingCard.getByText(requester.name, { exact: true })).toBeVisible()
    await expect(pendingCard.getByText(target.name, { exact: true })).toBeVisible()
    await pendingCard.getByLabel(`Approval type for ${requester.name}'s request`).selectOption('bidirectional')
    await pendingCard.getByRole('button', { name: 'Approve request' }).click()
    await expect(organizerRestrictions.getByRole('heading', { name: 'Active restrictions' })).toBeVisible()
    await expect(organizerRestrictions.locator('.restriction-direction')).toHaveText('Neither person can be assigned to the other')
    await expect(organizerRestrictions.locator('.restriction-final-state.needs-review')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Run the draw' })).toBeDisabled()
    await organizerRestrictions.getByRole('button', { name: 'Finalise restrictions' }).click()
    await expect(organizerRestrictions.locator('.restriction-final-state.is-finalized')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Run the draw' })).toBeEnabled()
    await assertRestrictionLayout(page)

    await logout(page)
    await login(page, requester)
    await page.goto(exchangeUrl)
    const requesterRestrictions = page.locator('#restrictions')
    await expect(requesterRestrictions.locator('.restriction-status-approved')).toBeVisible()
    const approvedRequest = requesterRestrictions.locator('.my-restriction-list li').filter({ hasText: 'Please keep this pair separate.' })
    await expect(approvedRequest.locator('small').last()).toHaveText('Neither person can be assigned to the other')
    await expect(requesterRestrictions.getByText('Please keep this pair separate.')).toBeVisible()
    await expect(requesterRestrictions.getByText('No active restrictions.')).toHaveCount(0)
  })

  test('organisers can reject requests and manually add, remove and finalise restrictions', async ({ page }) => {
    const owner = freshAccount('QA Restriction Manager')
    const member = freshAccount('QA Restriction Member')
    await signup(page, owner)
    const exchange = await createExchange(page, { name: 'QA Restriction Management' })
    const exchangeUrl = page.url()
    await logout(page)
    await signup(page, member)
    await joinExchange(page, exchange.inviteCode)

    const memberPanel = page.locator('#restrictions')
    await expect(memberPanel.getByRole('heading', { name: 'Add a restriction' })).toHaveCount(0)
    await expect(memberPanel.getByRole('button', { name: 'Finalise restrictions' })).toHaveCount(0)
    await assertRestrictionLayout(page)
    await memberPanel.getByLabel('Participant').selectOption({ label: owner.name })
    await memberPanel.getByLabel('Optional reason').fill('A private request.')
    await memberPanel.getByRole('button', { name: 'Send private request' }).click()
    await expect(memberPanel.locator('.restriction-status-pending')).toBeVisible()
    await logout(page)

    await login(page, owner)
    await page.goto(exchangeUrl)
    const organizerPanel = page.locator('#restrictions')
    await expect(organizerPanel.getByText('A private request.')).toBeVisible()
    await organizerPanel.getByRole('button', { name: 'Reject' }).click()
    await expect(organizerPanel.locator('.restriction-status-rejected')).toBeVisible()

    const personA = organizerPanel.getByLabel('Person A')
    const personB = organizerPanel.getByLabel('Person B')
    await personA.selectOption({ label: `${owner.name} (you)` })
    await personB.selectOption({ label: `${owner.name} (you)` })
    await organizerPanel.getByRole('button', { name: 'Add restriction' }).click()
    await expect(organizerPanel.getByText(/cannot restrict a participant from themselves/)).toBeVisible()

    await personA.selectOption({ label: `${owner.name} (you)` })
    await personB.selectOption({ label: member.name })
    await organizerPanel.getByRole('button', { name: 'Add restriction' }).click()
    await expect(organizerPanel.getByRole('heading', { name: 'Active restrictions' })).toBeVisible()
    await expect(organizerPanel.getByText('The requester cannot be assigned to the selected person')).toBeVisible()
    await personA.selectOption({ label: `${owner.name} (you)` })
    await personB.selectOption({ label: member.name })
    await organizerPanel.getByRole('button', { name: 'Add restriction' }).click()
    await expect(organizerPanel.getByText(/already covers this assignment direction/)).toBeVisible()
    await organizerPanel.getByRole('button', { name: `Remove restriction from ${owner.name} to ${member.name}` }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: 'Remove restriction' }).click()
    await expect(organizerPanel.getByText('No active restrictions.')).toBeVisible()
    await expect(organizerPanel.locator('.restriction-final-state.needs-review')).toBeVisible()
    await organizerPanel.getByRole('button', { name: 'Finalise restrictions' }).click()
    await expect(organizerPanel.locator('.restriction-final-state.is-finalized')).toBeVisible()

    await logout(page)
    await login(page, member)
    await page.goto(exchangeUrl)
    await expect(page.locator('#restrictions .restriction-status-rejected')).toBeVisible()
    await expect(page.locator('#restrictions').getByText('A private request.')).toBeVisible()
  })
})

async function assertRestrictionLayout(page) {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport)
    const layout = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      panelRight: document.querySelector('#restrictions').getBoundingClientRect().right,
    }))
    expect(layout.document, `Restriction layout overflows at ${viewport.width}px: ${JSON.stringify(layout)}`).toBeLessThanOrEqual(layout.viewport)
    expect(layout.panelRight, `Restriction panel exceeds the viewport at ${viewport.width}px: ${JSON.stringify(layout)}`).toBeLessThanOrEqual(layout.viewport + 1)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
}
