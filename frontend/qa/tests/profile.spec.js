import { test, expect } from '../fixtures.js'
import { freshAccount, login, signup } from '../helpers.js'

const imageFile = {
  name: 'holiday-photo.png',
  mimeType: 'image/png',
  buffer: Buffer.from('test image'),
}
const imageData = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXxkAAAAASUVORK5CYII='

async function installControlledFileReader(page) {
  await page.addInitScript(() => {
    window.__profileReaders = []
    window.FileReader = class {
      constructor() {
        this.readyState = 0
        this.result = null
        window.__profileReaders.push(this)
      }

      readAsDataURL() {
        this.readyState = 1
      }

      abort() {
        this.readyState = 2
      }
    }
    window.__completeProfileRead = (index, result) => {
      const reader = window.__profileReaders[index]
      reader.readyState = 2
      reader.result = result
      reader.onload?.()
    }
    window.__failProfileRead = (index) => {
      const reader = window.__profileReaders[index]
      reader.readyState = 2
      reader.onerror?.()
    }
  })
}

async function openProfile(page) {
  await page.getByRole('link', { name: 'Open your profile' }).click()
  await expect(page.getByRole('heading', { name: 'Your profile' })).toBeVisible()
}

async function logoutFromProfile(page) {
  await page.locator('.topbar').getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL(/\/(?:login)?$/)
}

test.describe('Profile & Settings', () => {
  test('uploads a custom avatar, removes it immediately and allows the same image again', async ({ page }) => {
    await installControlledFileReader(page)
    await signup(page, freshAccount('QA Profile Photo'))
    await openProfile(page)

    const uploadInput = page.getByLabel('Upload a profile picture')
    await uploadInput.setInputFiles(imageFile)
    await expect(page.getByRole('status')).toHaveText('Reading your photo…')
    await page.evaluate((data) => window.__completeProfileRead(0, data), imageData)
    await expect(page.getByRole('status')).toHaveCount(0)
    await page.getByRole('button', { name: /Save profile/ }).click()
    await expect(page.getByText('Your profile has been saved. It will be here next time you sign in.')).toBeVisible()
    await expect(page.locator('.profile-avatar-large img')).toHaveAttribute('src', imageData)

    await page.reload()
    await page.getByRole('button', { name: 'Remove photo' }).click()
    await expect(page.getByText('Your photo was removed and your previous avatar restored immediately.')).toBeVisible()
    await expect(page.locator('.profile-avatar-large img')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Choose Christmas tree' })).toHaveAttribute('aria-pressed', 'true')

    await uploadInput.setInputFiles(imageFile)
    await expect(page.getByRole('status')).toHaveText('Reading your photo…')
    await page.evaluate((data) => window.__completeProfileRead(0, data), imageData)
    await page.getByRole('button', { name: /Save profile/ }).click()
    await expect(page.locator('.profile-avatar-large img')).toHaveAttribute('src', imageData)
  })

  test('reports read failures and permits retrying the same image', async ({ page }) => {
    await installControlledFileReader(page)
    await signup(page, freshAccount('QA Profile Upload Error'))
    await openProfile(page)

    const uploadInput = page.getByLabel('Upload a profile picture')
    await uploadInput.setInputFiles(imageFile)
    await page.evaluate(() => window.__failProfileRead(0))
    await expect(page.getByText('We could not read that image. Please choose another file.')).toBeVisible()
    await expect(page.getByRole('button', { name: /Save profile/ })).toBeEnabled()
    await expect(uploadInput).toHaveValue('')

    await uploadInput.setInputFiles(imageFile)
    await expect(page.getByRole('status')).toHaveText('Reading your photo…')
    await page.evaluate((data) => window.__completeProfileRead(1, data), imageData)
    await expect(page.getByRole('button', { name: /Save profile/ })).toBeEnabled()
    await expect(page.locator('.profile-avatar-large img')).toHaveAttribute('src', imageData)
  })

  test('disables saving during upload and ignores an older read after preset selection', async ({ page }) => {
    await installControlledFileReader(page)
    await signup(page, freshAccount('QA Profile Upload Race'))
    await openProfile(page)
    await page.getByLabel('Display name').fill('Updated Profile Name')
    await page.getByLabel('Upload a profile picture').setInputFiles(imageFile)
    const saveButton = page.getByRole('button', { name: /Save profile/ })
    await expect(saveButton).toBeDisabled()

    const penguin = page.getByRole('button', { name: 'Choose Penguin' })
    await penguin.click()
    await expect(page.getByRole('status')).toHaveCount(0)
    await expect(saveButton).toBeEnabled()
    await page.evaluate((data) => window.__completeProfileRead(0, data), imageData)
    await expect(penguin).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: 'Remove photo' })).toHaveCount(0)

    await saveButton.click()
    await expect(page.getByText('Your profile has been saved. It will be here next time you sign in.')).toBeVisible()
    await expect(page.locator('.profile-avatar-large img')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Updated Profile Name' })).toBeVisible()
  })

  test('reloads avatar and notification preferences when the signed-in account changes in another tab', async ({ page }) => {
    const firstAccount = freshAccount('QA Profile First Account')
    const secondAccount = freshAccount('QA Profile Second Account')
    await signup(page, firstAccount)
    await openProfile(page)
    await page.getByRole('button', { name: 'Choose Penguin' }).click()
    await page.getByRole('switch', { name: 'Wishlist reminders' }).uncheck()

    const otherTab = await page.context().newPage()
    await signup(otherTab, secondAccount)

    const displayName = page.getByLabel('Display name')
    await expect(displayName).toHaveValue(secondAccount.name)
    await expect(page.getByRole('button', { name: 'Choose Christmas tree' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('switch', { name: 'Wishlist reminders' })).toBeChecked()
    await expect(page.getByRole('button', { name: 'Choose Penguin' })).toHaveAttribute('aria-pressed', 'false')
    await page.getByRole('button', { name: /Save profile/ }).click()
    await expect(page.getByText('Your profile has been saved. It will be here next time you sign in.')).toBeVisible()

    await logoutFromProfile(page)
    await login(page, firstAccount)
    await openProfile(page)
    await expect(page.getByRole('switch', { name: 'Wishlist reminders' })).not.toBeChecked()
    await expect(page.getByRole('button', { name: 'Choose Christmas tree' })).toHaveAttribute('aria-pressed', 'true')

    await logoutFromProfile(page)
    await login(page, secondAccount)
    await openProfile(page)
    await expect(page.getByRole('switch', { name: 'Wishlist reminders' })).toBeChecked()
    await expect(page.getByRole('button', { name: 'Choose Christmas tree' })).toHaveAttribute('aria-pressed', 'true')
    await otherTab.close()
  })
})
