import { randomUUID } from 'node:crypto'
import { expect } from './fixtures.js'

export function freshAccount(name = 'QA Giver') {
  const suffix = randomUUID().slice(0, 12)
  return { name, email: `qa-${suffix}@robloxie.test`, password: 'qa-holiday-pass-2026' }
}

export async function signup(page, account) {
  await page.goto('/signup')
  await page.getByLabel('Full name').fill(account.name)
  await page.getByLabel('Email address').fill(account.email)
  await page.locator('input[name="password"]').fill(account.password)
  await page.getByLabel('Confirm password').fill(account.password)
  await page.getByRole('button', { name: /Create my account/ }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByRole('heading', { name: `Hello, ${account.name}.` })).toBeVisible()
}

export async function login(page, account) {
  await page.goto('/login')
  await page.getByLabel('Email address').fill(account.email)
  await page.locator('input[name="password"]').fill(account.password)
  await page.getByRole('button', { name: /Log in/ }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
}

export async function logout(page) {
  await page.evaluate(() => {
    window.__robloxieLogoutPaths = []
    if (window.__robloxieLogoutHistoryPatched) return
    for (const method of ['pushState', 'replaceState']) {
      const original = window.history[method].bind(window.history)
      window.history[method] = (...args) => {
        const result = original(...args)
        window.__robloxieLogoutPaths.push(window.location.pathname)
        return result
      }
    }
    window.__robloxieLogoutHistoryPatched = true
  })
  const profileButton = page.locator('.logout-card').getByRole('button', { name: 'Log out' })
  if (await profileButton.count()) await profileButton.click()
  else await page.getByRole('navigation').getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL('/')
  const paths = await page.evaluate(() => window.__robloxieLogoutPaths)
  expect(paths).not.toContain('/login')
  expect(paths.at(-1)).toBe('/')
}

export function futureDate(days = 14) {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return date.toISOString().slice(0, 10)
}

export async function createExchange(page, { name = `QA Gift Circle ${randomUUID().slice(0, 6)}`, budget = 300, currency = 'INR' } = {}) {
  await page.goto('/exchange/create')
  await page.getByLabel('Exchange name').fill(name)
  await page.getByLabel('Gift budget').fill(String(budget))
  await page.getByLabel('Currency').selectOption(currency)
  await page.getByLabel('Exchange date').fill(futureDate())
  await page.getByRole('button', { name: /Create my exchange/ }).click()
  await expect(page.getByRole('heading', { name: 'Your exchange is ready!' })).toBeVisible()
  const inviteCode = (await page.locator('.invite-code').innerText()).trim()
  await page.getByRole('link', { name: /View exchange/ }).click()
  await expect(page.getByRole('heading', { name }).first()).toBeVisible()
  return { name, inviteCode }
}

export async function joinExchange(page, inviteCode) {
  await page.goto('/exchange/join')
  await page.getByLabel('Invite code').fill(inviteCode)
  await page.getByRole('button', { name: /Find my exchange/ }).click()
  await expect(page).toHaveURL(/\/exchange\//)
  await expect(page.getByText('You’re in! This exchange was added to your dashboard.')).toBeVisible()
}

export async function addWishlistItem(page, { name, price = '', description = '', notes = '' }) {
  const ownWishlist = page.locator('.wishlist-card-own')
  const viewButton = ownWishlist.getByRole('button', { name: /View wishlist|Show less/ })
  if (await viewButton.getAttribute('aria-expanded') !== 'true') await viewButton.click()
  await ownWishlist.getByRole('button', { name: /Add an item/ }).click()
  await page.getByLabel('Item name').fill(name)
  await page.locator('textarea[name="description"]').fill(description)
  await page.locator('input[name="estimatedPrice"]').fill(String(price))
  await page.locator('textarea[name="notes"]').fill(notes)
}
