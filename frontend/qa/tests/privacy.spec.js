import { test, expect } from '../fixtures.js'
import { addWishlistItem, createExchange, freshAccount, joinExchange, login, logout, signup } from '../helpers.js'

test.describe('Privacy and account isolation', () => {
  test('two accounts have isolated profiles, wishlist permissions and exchange membership', async ({ page }) => {
    const alice = freshAccount('QA Privacy Alice')
    const bob = freshAccount('QA Privacy Bob')
    await signup(page, alice)
    const exchange = await createExchange(page, { name: 'QA Privacy Exchange', budget: 300 })
    const exchangeUrl = page.url()
    await logout(page)

    await signup(page, bob)
    await joinExchange(page, exchange.inviteCode)
    await addWishlistItem(page, { name: 'Private-to-owner gift idea', price: '75', notes: 'blue, please' })
    await page.getByRole('button', { name: /Add to wishlist/ }).click()
    await expect(page.getByRole('heading', { name: 'Private-to-owner gift idea' })).toBeVisible()
    await logout(page)

    await login(page, alice)
    await page.goto(exchangeUrl)
    const bobCard = page.locator('.wishlist-card').filter({ hasText: bob.name })
    await bobCard.getByRole('button', { name: /View wishlist/ }).click()
    await expect(bobCard.getByRole('heading', { name: 'Private-to-owner gift idea' })).toBeVisible()
    await expect(bobCard.getByRole('button', { name: 'Edit' })).toHaveCount(0)
    await expect(bobCard.getByRole('button', { name: 'Remove' })).toHaveCount(0)
    await expect(page.getByText(bob.email)).toHaveCount(0)
    await expect(page.getByRole('button', { name: /View wishlist/ })).toHaveCount(1)

    // The owner may expand independently while the participant's list remains open.
    const aliceCard = page.locator('.wishlist-card-own')
    await aliceCard.getByRole('button', { name: /View wishlist/ }).click()
    await expect(bobCard.getByRole('button', { name: /Show less/ })).toHaveAttribute('aria-expanded', 'true')
    await expect(aliceCard.getByRole('button', { name: /Show less/ })).toHaveAttribute('aria-expanded', 'true')
    await bobCard.getByRole('button', { name: /Show less/ }).click()
    await expect(bobCard.getByRole('button', { name: /View wishlist/ })).toHaveAttribute('aria-expanded', 'false')
    await expect(aliceCard.getByRole('button', { name: /Show less/ })).toHaveAttribute('aria-expanded', 'true')

    await logout(page)
    await login(page, bob)
    await page.goto(exchangeUrl)
    await page.getByRole('button', { name: 'Leave this exchange' }).click()
    await page.getByRole('button', { name: 'Yes, leave exchange' }).click()
    await expect(page).toHaveURL(/\/dashboard$/)
    await page.goto(exchangeUrl)
    await expect(page).toHaveURL(/\/dashboard$/)

    await joinExchange(page, exchange.inviteCode)
    const freshBobCard = page.locator('.wishlist-card-own')
    await freshBobCard.getByRole('button', { name: /View wishlist/ }).click()
    await expect(freshBobCard.getByText('No gift suggestions yet.')).toBeVisible()
    await expect(freshBobCard.getByRole('heading', { name: 'Private-to-owner gift idea' })).toHaveCount(0)

    await logout(page)
    await login(page, alice)
    await page.goto(exchangeUrl)
    await expect(page.getByRole('heading', { name: exchange.name }).first()).toBeVisible()
    await expect(page.locator('.participant-list').getByText(alice.name)).toBeVisible()
  })
})
