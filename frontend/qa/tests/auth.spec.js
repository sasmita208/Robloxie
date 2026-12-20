import { test, expect } from '../fixtures.js'
import { freshAccount, login, logout, signup } from '../helpers.js'

test.describe('Authentication', () => {
  test('public landing offers login and signup while protected routes remain gated', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Merry Christmas!' })).toBeVisible()
    await expect(page.locator('.home-nav .nav-actions').getByRole('link', { name: 'Log in' })).toBeVisible()
    await expect(page.locator('.home-nav .nav-actions').getByRole('link', { name: 'Create account' })).toBeVisible()

    await page.goto('/dashboard')
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('link', { name: 'Secret Santa, Sorted home' })).toHaveAttribute('href', '/')
    await expect(page.getByRole('link', { name: /Already signed in|Dashboard/ })).toHaveCount(0)
  })

  test('login guest header has no redundant dashboard link', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByRole('link', { name: 'Secret Santa, Sorted home' })).toHaveAttribute('href', '/')
    await expect(page.getByRole('link', { name: /Already signed in|Dashboard/ })).toHaveCount(0)
    await expect(page.getByText(/Demo authentication/)).toHaveCount(0)
  })

  test('intentional logout from profile returns to the public landing page', async ({ page }) => {
    await signup(page, freshAccount('QA Profile Logout'))
    await page.goto('/profile')
    await logout(page)
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('robloxie.accessToken'))).toBeNull()
    await page.goto('/dashboard')
    await expect(page).toHaveURL(/\/login$/)
  })

  test('signup validates confirmation and creates a backend account', async ({ page }) => {
    const account = freshAccount('QA Signup')
    await page.goto('/signup')
    await page.getByLabel('Full name').fill(account.name)
    await page.getByLabel('Email address').fill(account.email)
    await page.locator('input[name="password"]').fill(account.password)
    await page.locator('input[name="confirm"]').fill('different-pass-2026')
    await page.getByRole('button', { name: /Create my account/ }).click()
    await expect(page.getByText('Those passwords do not match. Give it another try.')).toBeVisible()
    await expect(page).toHaveURL(/\/signup$/)

    await page.locator('input[name="confirm"]').fill(account.password)
    await page.getByRole('button', { name: /Create my account/ }).click()
    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(page.getByRole('heading', { name: `Hello, ${account.name}.` })).toBeVisible()
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('robloxie.accessToken'))).toBeTruthy()
    await expect.poll(() => page.evaluate(() => localStorage.getItem('robloxie.accounts'))).toBeNull()
  })

  test('rejects incorrect credentials and an unknown email', async ({ page }) => {
    const account = freshAccount('QA Login')
    await signup(page, account)
    await logout(page)

    await page.goto('/login')
    await page.getByLabel('Email address').fill(account.email)
    await page.locator('input[name="password"]').fill('incorrect-holiday-pass')
    await page.getByRole('button', { name: /Log in/ }).click()
    await expect(page.getByText(/Incorrect password/)).toBeVisible()
    await expect(page).toHaveURL(/\/login$/)

    await page.getByLabel('Email address').fill('missing@robloxie.test')
    await page.locator('input[name="password"]').fill(account.password)
    await page.getByRole('button', { name: /Log in/ }).click()
    await expect(page.getByText(/No account found/)).toBeVisible()
    await expect(page).toHaveURL(/\/login$/)
  })

  test('session restoration and account switching use the session-only token', async ({ page }) => {
    const alice = freshAccount('QA Alice')
    const bob = freshAccount('QA Bob')
    await signup(page, alice)
    await page.reload()
    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(page.getByRole('heading', { name: `Hello, ${alice.name}.` })).toBeVisible()
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('robloxie.accessToken'))).toBeTruthy()
    await logout(page)
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('robloxie.accessToken'))).toBeNull()

    await signup(page, bob)
    await logout(page)
    await login(page, alice)
    await expect(page.getByRole('heading', { name: `Hello, ${alice.name}.` })).toBeVisible()
    await logout(page)
    await login(page, bob)
    await expect(page.getByRole('heading', { name: `Hello, ${bob.name}.` })).toBeVisible()
  })

  test('keeps protected routes in a loading state until GET /me completes', async ({ page }) => {
    const account = freshAccount('QA Session Restore')
    await signup(page, account)
    await page.route('http://127.0.0.1:8000/me', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 400))
      await route.fallback()
    })

    await page.reload()
    await expect(page.getByRole('status')).toHaveText('Restoring your session…')
    await expect(page).not.toHaveURL(/\/login$/)
    await expect(page.getByRole('heading', { name: `Hello, ${account.name}.` })).toBeVisible()
  })

  test('clears an expired token and redirects to login after GET /me returns 401', async ({ page }) => {
    await signup(page, freshAccount('QA Expired Session'))
    await page.evaluate(() => sessionStorage.setItem('robloxie.accessToken', 'expired-token'))

    await page.reload()
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByText(/session has expired or is invalid/i)).toBeVisible()
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('robloxie.accessToken'))).toBeNull()
  })

  test('requires email and password before login submission', async ({ page }) => {
    await page.goto('/login')
    await expect(page.locator('input[name="email"]')).toHaveAttribute('required', '')
    await expect(page.locator('input[name="password"]')).toHaveAttribute('required', '')
    await page.getByRole('button', { name: /Log in/ }).click()
    await expect(page).toHaveURL(/\/login$/)
  })
})
