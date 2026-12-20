import { test, expect } from '../fixtures.js'
import { addWishlistItem, createExchange, freshAccount, signup } from '../helpers.js'

test.describe('Wishlists', () => {
  test('add, edit and delete items; budget alert is below price controls and notes', async ({ page }) => {
    const account = freshAccount('QA Wishlist Owner')
    await signup(page, account)
    await createExchange(page, { name: 'QA Wishlist Budget', budget: 300 })
    await addWishlistItem(page, { name: 'Wool scarf', price: '100.50', description: 'Soft green wool', notes: 'No fringe' })

    const price = page.locator('input[name="estimatedPrice"]')
    await expect(price).toHaveValue('100.50')
    await page.getByRole('button', { name: 'Increase estimated price by one' }).click()
    await expect(price).toHaveValue('101.50')
    await page.getByRole('button', { name: 'Decrease estimated price by one' }).click()
    await expect(price).toHaveValue('100.50')

    await price.fill('300')
    await page.getByRole('button', { name: 'Increase estimated price by one' }).click()
    await expect(price).toHaveValue('301.00')
    const alert = page.getByRole('alert')
    await expect(alert).toContainText('Price exceeds the exchange budget')
    await expect(alert).toContainText('Maximum allowed: ₹300.00')

    const createGeometry = await readWishlistFormGeometry(page)
    expectBudgetAlertGeometry(createGeometry)

    await page.getByRole('button', { name: /Add to wishlist/ }).click()
    await expect(alert).toBeVisible()
    await price.fill('300')
    await expect(alert).toHaveCount(0)
    await page.getByRole('button', { name: /Add to wishlist/ }).click()
    await expect(page.getByRole('heading', { name: 'Wool scarf' })).toBeVisible()

    const editButton = page.getByRole('button', { name: 'Edit Wool scarf' })
    await expect(editButton).toBeVisible()
    const editBounds = await editButton.boundingBox()
    expect(editBounds.height).toBeGreaterThanOrEqual(44)
    expect(editBounds.width).toBeGreaterThanOrEqual(44)
    await editButton.click()
    await expect(page.locator('input[name="name"]')).toHaveValue('Wool scarf')
    await expect(page.locator('input[name="name"]')).toBeFocused()
    await expect(page.locator('input[name="name"]')).toBeInViewport()
    await price.fill('301')
    await expect(alert).toBeVisible()
    for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport)
      expectBudgetAlertGeometry(await readWishlistFormGeometry(page))
    }
    await price.fill('255.75')
    await expect(alert).toHaveCount(0)
    await page.locator('input[name="name"]').fill('Soft green scarf')
    await page.getByRole('button', { name: /Save changes/ }).click()
    await expect(page.getByRole('heading', { name: 'Soft green scarf' })).toBeVisible()

    await page.getByRole('button', { name: 'Remove Soft green scarf' }).click()
    await page.getByRole('button', { name: 'Remove item' }).click()
    await expect(page.getByText('No gift suggestions yet.')).toBeVisible()
  })

  test('completion can be set on an empty wishlist and remains visible when collapsed', async ({ page }) => {
    const account = freshAccount('QA Completion')
    await signup(page, account)
    await createExchange(page, { name: 'QA Empty Wishlist' })
    const card = page.locator('.wishlist-card-own')
    await card.getByRole('button', { name: /View wishlist/ }).click()
    await expect(card.getByText('No gift suggestions yet.')).toBeVisible()
    await card.getByRole('button', { name: 'Mark complete' }).click()
    await expect(card.locator('.wishlist-status-complete')).toBeVisible()
    await card.getByRole('button', { name: /Show less/ }).click()
    await expect(card.locator('.wishlist-status-complete')).toBeVisible()
    await expect(card.getByText('No gift suggestions yet.')).toHaveCount(0)
  })

  test('description and notes textareas grow for longer text on mobile', async ({ page }) => {
    const account = freshAccount('QA Textarea')
    await signup(page, account)
    await createExchange(page, { name: 'QA Textarea Exchange' })
    await page.setViewportSize({ width: 390, height: 844 })
    const card = page.locator('.wishlist-card-own')
    await card.getByRole('button', { name: /View wishlist/ }).click()
    await card.getByRole('button', { name: /Add an item/ }).click()

    for (const selector of ['textarea[name="description"]', 'textarea[name="notes"]']) {
      const field = page.locator(selector)
      await field.fill('Short text')
      const shortHeight = await field.evaluate((element) => Number.parseFloat(getComputedStyle(element).height))
      await field.fill('A longer wishlist note that wraps across several lines on a narrow mobile screen. '.repeat(7))
      const longHeight = await field.evaluate((element) => Number.parseFloat(getComputedStyle(element).height))
      expect(longHeight).toBeGreaterThan(shortHeight)
      await expect(field).toBeVisible()
    }
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', 390)
  })

  test('wishlist items persist after refreshing the active exchange page', async ({ page }) => {
    const account = freshAccount('QA Wishlist Persistence')
    await signup(page, account)
    await createExchange(page, { name: 'QA Wishlist Persistence Exchange' })
    await addWishlistItem(page, { name: 'Holiday book', price: '34.25' })
    await page.getByRole('button', { name: /Add to wishlist/ }).click()
    await expect(page.getByRole('heading', { name: 'Holiday book' })).toBeVisible()
    await page.reload()
    const ownCard = page.locator('.wishlist-card-own')
    await ownCard.getByRole('button', { name: /View wishlist/ }).click()
    await expect(ownCard.getByRole('heading', { name: 'Holiday book' })).toBeVisible()
  })
})

async function readWishlistFormGeometry(page) {
  return page.evaluate(() => {
    const bounds = (selector) => {
      const element = document.querySelector(selector)
      const { x, y, width, height } = element.getBoundingClientRect()
      return { x, y, width, height }
    }
    return {
      productUrl: bounds('label.field:has(input[name="productUrl"])'),
      price: bounds('.wishlist-price-field'),
      priority: bounds('.wishlist-form-row > label.field:nth-child(2)'),
      alert: bounds('.wishlist-price-error'),
      notes: bounds('textarea[name="notes"]'),
      notesField: bounds('.wishlist-item-form > label.field:last-of-type'),
    }
  })
}

function expectBudgetAlertGeometry(geometry) {
  const diagnostic = JSON.stringify(geometry)
  expect(Math.abs(geometry.alert.x - geometry.price.x), diagnostic).toBeLessThan(2)
  expect(intersects(geometry.alert, geometry.price), diagnostic).toBe(false)
  expect(intersects(geometry.alert, geometry.priority), diagnostic).toBe(false)
  expect(intersects(geometry.alert, geometry.productUrl), diagnostic).toBe(false)
  expect(intersects(geometry.alert, geometry.notes), diagnostic).toBe(false)
  expect(intersects(geometry.alert, geometry.notesField), diagnostic).toBe(false)
  expect(geometry.alert.y).toBeGreaterThanOrEqual(geometry.priority.y + geometry.priority.height - 1)
  expect(geometry.notesField.y).toBeGreaterThanOrEqual(geometry.alert.y + geometry.alert.height - 1)
}

function intersects(first, second) {
  return first.x < second.x + second.width
    && first.x + first.width > second.x
    && first.y < second.y + second.height
    && first.y + first.height > second.y
}
