import { test, expect } from '../fixtures.js'
import { createExchange, freshAccount, futureDate, joinExchange, logout, signup } from '../helpers.js'

test.describe('Exchange membership and permissions', () => {
  test('creates an exchange, joins by invite code, rejects duplicate and invalid codes', async ({ page }) => {
    const owner = freshAccount('QA Owner')
    const participant = freshAccount('QA Participant')
    await signup(page, owner)
    const exchange = await createExchange(page, { name: 'QA Invitation Exchange' })
    await logout(page)

    await signup(page, participant)
    await joinExchange(page, exchange.inviteCode)
    await expect(page.getByRole('heading', { name: 'QA Invitation Exchange' })).toBeVisible()
    await expect(page.getByText(/YOUR EXCHANGE/)).toBeVisible()

    await page.goto('/exchange/join')
    await page.getByLabel('Invite code').fill(exchange.inviteCode)
    await page.getByRole('button', { name: /Find my exchange/ }).click()
    await expect(page.getByText(/already part of this exchange/)).toBeVisible()

    await page.getByLabel('Invite code').fill('NOTREAL')
    await page.getByRole('button', { name: /Find my exchange/ }).click()
    await expect(page.getByText(/could not find that invite code/)).toBeVisible()
  })

  test.describe('Exchange form and draw eligibility', () => {
    test('uses the user local calendar date for date-only validation', async ({ page }) => {
      const cdpSession = await page.context().newCDPSession(page)
      await cdpSession.send('Emulation.setTimezoneOverride', { timezoneId: 'Pacific/Kiritimati' })
      await page.addInitScript(() => {
        const fixedNow = Date.parse('2026-01-01T10:30:00.000Z')
        const NativeDate = Date
        window.Date = class extends NativeDate {
          constructor(...args) {
            super(...(args.length ? args : [fixedNow]))
          }

          static now() {
            return fixedNow
          }
        }
      })
      await signup(page, freshAccount('QA Local Date'))
      await page.goto('/exchange/create')

      const exchangeDate = page.getByLabel('Exchange date')
      await expect(exchangeDate).toHaveAttribute('min', '2026-01-02')
      await exchangeDate.fill('2026-01-02')
      await page.getByLabel('Exchange name').fill('QA Local Calendar Exchange')
      await page.getByLabel('Gift budget').fill('300')
      await page.getByRole('button', { name: /Create my exchange/ }).click()
      await expect(page.getByRole('heading', { name: 'Your exchange is ready!' })).toBeVisible()
    })

    test('reports successful invite-code clipboard copying', async ({ page }) => {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: async (value) => { window.__copiedInviteCode = value } },
        })
      })
      await signup(page, freshAccount('QA Copy Invite'))
      await page.goto('/exchange/create')
      await page.getByLabel('Exchange name').fill('QA Copy Invite Exchange')
      await page.getByLabel('Gift budget').fill('300')
      await page.getByLabel('Exchange date').fill(futureDate())
      await page.getByRole('button', { name: /Create my exchange/ }).click()
      const inviteCode = (await page.locator('.invite-code').innerText()).trim()

      await page.getByRole('button', { name: 'Copy invite code' }).click()
      await expect(page.getByRole('status')).toContainText('Invite code copied to clipboard.')
      await expect.poll(() => page.evaluate(() => window.__copiedInviteCode)).toBe(inviteCode)
    })

    test('reports invite-code clipboard failures', async ({ page }) => {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: async () => { throw new Error('Clipboard permission denied.') } },
        })
        document.execCommand = () => false
      })
      await signup(page, freshAccount('QA Copy Failure'))
      await page.goto('/exchange/create')
      await page.getByLabel('Exchange name').fill('QA Copy Failure Exchange')
      await page.getByLabel('Gift budget').fill('300')
      await page.getByLabel('Exchange date').fill(futureDate())
      await page.getByRole('button', { name: /Create my exchange/ }).click()

      await page.getByRole('button', { name: 'Copy invite code' }).click()
      await expect(page.getByRole('status')).toContainText('Copy was not available.')
    })

    test('explains why the initial draw is unavailable with one participant', async ({ page }) => {
      await signup(page, freshAccount('QA Draw Eligibility'))
      await createExchange(page, { name: 'QA Draw Eligibility Exchange' })
      await expect(page.getByRole('button', { name: 'Run the draw' })).toBeDisabled()
      await expect(page.getByText('Invite at least one more participant before running the draw.')).toBeVisible()
    })
  })

  test('participant can leave while organiser retains exchange management access', async ({ page }) => {
    const owner = freshAccount('QA Organiser')
    const participant = freshAccount('QA Leaver')
    await signup(page, owner)
    const exchange = await createExchange(page, { name: 'QA Leave Exchange' })
    const exchangeUrl = page.url()
    await logout(page)

    await signup(page, participant)
    await joinExchange(page, exchange.inviteCode)
    await page.getByRole('button', { name: 'Leave this exchange' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('button', { name: 'Yes, leave exchange' }).click()
    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(page.getByRole('heading', { name: 'Your first exchange starts here' })).toBeVisible()

    await page.goto(exchangeUrl)
    await expect(page).toHaveURL(/\/dashboard$/)

    await logout(page)
    await page.goto('/login')
    await page.getByLabel('Email address').fill(owner.email)
    await page.locator('input[name="password"]').fill(owner.password)
    await page.getByRole('button', { name: /Log in/ }).click()
    await expect(page).toHaveURL(/\/dashboard$/)
    await page.getByRole('heading', { name: 'QA Leave Exchange' }).click()
    await expect(page.getByRole('heading', { name: 'QA Leave Exchange' }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Disband exchange' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Leave this exchange' })).toHaveCount(0)
  })

  test('owner has organiser controls and cannot accidentally leave as a participant', async ({ page }) => {
    const owner = freshAccount('QA Owner Controls')
    await signup(page, owner)
    await createExchange(page, { name: 'QA Organiser Controls' })
    await expect(page.getByRole('button', { name: 'Disband exchange' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Leave this exchange' })).toHaveCount(0)
    await expect(page.getByLabel('Transfer ownership to')).toBeVisible()
  })
})
