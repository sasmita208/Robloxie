import { test, expect } from '../fixtures.js'
import { createExchange, freshAccount, signup } from '../helpers.js'

test.describe('Dashboard', () => {
  test('shows the empty state, holiday tip, primary actions and profile navigation', async ({ page }) => {
    const account = freshAccount('QA Dashboard')
    await signup(page, account)
    await expect(page.getByRole('heading', { name: 'Your first exchange starts here' })).toBeVisible()
    await expect(page.getByText('A little holiday tip')).toBeVisible()
    await expect(page.getByText('Good gifts start with good hints.')).toBeVisible()
    await expect(page.getByRole('link', { name: /Create exchange/ }).first()).toBeVisible()
    await expect(page.getByRole('link', { name: 'Join with a code' })).toBeVisible()
    await expect(page.getByText('SANTA25')).toHaveCount(0)

    await page.getByRole('link', { name: 'Open your profile' }).click()
    await expect(page).toHaveURL(/\/profile$/)
    await expect(page.getByRole('heading', { name: 'Your profile' })).toBeVisible()
  })

  test('creates and displays an exchange card in the populated dashboard', async ({ page }) => {
    const account = freshAccount('QA Creator')
    await signup(page, account)
    const exchange = await createExchange(page, { name: 'QA Dashboard Exchange' })
    await page.goto('/dashboard')
    await expect(page.getByRole('heading', { name: 'QA Dashboard Exchange' })).toBeVisible()
    await expect(page.getByText('1 person')).toBeVisible()
    await expect(page.getByRole('link', { name: /Open exchange/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Create exchange/ }).first()).toBeVisible()
    await expect(page.getByRole('link', { name: 'Join with a code' })).toBeVisible()
    expect(exchange.inviteCode).toMatch(/^[A-Z0-9]{6}$/)
  })
})
