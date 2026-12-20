import { test, expect } from '../fixtures.js'
import { freshAccount, login, signup } from '../helpers.js'

async function openProfile(page) {
  await page.getByRole('link', { name: 'Open your profile' }).click()
  await expect(page.getByRole('heading', { name: 'Your profile' })).toBeVisible()
}

async function logoutFromProfile(page) {
  await page.locator('.topbar').getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL('/')
}

test.describe('Profile & Settings', () => {
  test('shows the signed-in profile while profile editing is deferred', async ({ page }) => {
    const account = freshAccount('QA Read Only Profile')
    await signup(page, account)
    await openProfile(page)

    await expect(page.getByLabel('Display name')).toHaveValue(account.name)
    await expect(page.getByLabel('Display name')).toHaveAttribute('readonly', '')
    await expect(page.getByText('Profile editing will be available in a later integration phase.')).toBeVisible()
    await expect(page.getByLabel('Upload a profile picture')).toBeDisabled()
    await expect(page.getByRole('button', { name: /Save profile/ })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Choose Christmas tree' })).toBeDisabled()
  })

  test('keeps preferences isolated and auth sessions scoped to each tab', async ({ page }) => {
    const firstAccount = freshAccount('QA Profile First Account')
    const secondAccount = freshAccount('QA Profile Second Account')
    await signup(page, firstAccount)
    await openProfile(page)
    await page.getByRole('switch', { name: 'Wishlist reminders' }).uncheck()

    const otherTab = await page.context().newPage()
    await signup(otherTab, secondAccount)
    await openProfile(otherTab)

    await expect(page.getByLabel('Display name')).toHaveValue(firstAccount.name)
    await expect(page.getByRole('switch', { name: 'Wishlist reminders' })).not.toBeChecked()
    await expect(otherTab.getByLabel('Display name')).toHaveValue(secondAccount.name)
    await expect(otherTab.getByRole('switch', { name: 'Wishlist reminders' })).toBeChecked()

    await logoutFromProfile(page)
    await login(page, firstAccount)
    await openProfile(page)
    await expect(page.getByRole('switch', { name: 'Wishlist reminders' })).not.toBeChecked()

    await logoutFromProfile(otherTab)
    await login(otherTab, secondAccount)
    await openProfile(otherTab)
    await expect(otherTab.getByRole('switch', { name: 'Wishlist reminders' })).toBeChecked()
    await otherTab.close()
  })
})
