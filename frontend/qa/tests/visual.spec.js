import { mockedCurrentUser, test, expect } from '../fixtures.js'
import { addWishlistItem, createExchange, freshAccount, joinExchange, login, logout, signup } from '../helpers.js'

const viewports = [
  { label: 'desktop-1440x900', width: 1440, height: 900 },
  { label: 'laptop-1280x800', width: 1280, height: 800 },
  { label: 'tablet-768x1024', width: 768, height: 1024 },
  { label: 'mobile-390x844', width: 390, height: 844 },
  { label: 'small-mobile-360x800', width: 360, height: 800 },
]

test.describe('Responsive visual smoke checks', () => {
  for (const viewport of viewports) {
    test(`${viewport.label}: routed layout, overflow and touch targets`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const owner = freshAccount(`QA ${viewport.label}`)
      const participant = freshAccount(`QA ${viewport.label} Participant`)
      await page.goto('/')
      await capturePage(page, testInfo, `${viewport.label}-landing`)
      await assertResponsiveLayout(page)

      await page.goto('/signup')
      await capturePage(page, testInfo, `${viewport.label}-signup`)
      await assertResponsiveLayout(page)

      await signup(page, owner)
      await expect(page.getByRole('heading', { name: 'Your first exchange starts here' })).toBeVisible()
      await capturePage(page, testInfo, `${viewport.label}-dashboard-empty`)
      await assertResponsiveLayout(page)

      await logout(page)
      await page.goto('/login')
      await capturePage(page, testInfo, `${viewport.label}-login`)
      await assertResponsiveLayout(page)
      await login(page, owner)

      for (const [path, name] of [
        ['/exchange/create', 'create-exchange'],
        ['/exchange/join', 'join-exchange'],
        ['/profile', 'profile'],
        ['/notifications', 'notifications'],
        ['/reminders', 'reminders'],
      ]) {
        await page.goto(path)
        await capturePage(page, testInfo, `${viewport.label}-${name}`)
        await assertResponsiveLayout(page)
      }

      await createExchange(page, { name: `QA Visual ${viewport.label}` })
      const exchangeUrl = page.url()
      await capturePage(page, testInfo, `${viewport.label}-exchange-empty`)
      await assertResponsiveLayout(page)
      await expect(page.getByRole('heading', { name: `QA Visual ${viewport.label}` }).first()).toBeVisible()

      await addWishlistItem(page, { name: `Holiday idea ${viewport.label}`, price: '25' })
      await capturePage(page, testInfo, `${viewport.label}-wishlist-editor`)
      await assertResponsiveLayout(page)
      await page.getByRole('button', { name: /Add to wishlist/ }).click()

      await logout(page)
      await signup(page, participant)
      const inviteCode = (await page.evaluate(() => {
        const exchanges = JSON.parse(localStorage.getItem('robloxie.exchanges') || '[]')
        return exchanges[exchanges.length - 1]?.inviteCode
      }))
      await joinExchange(page, inviteCode)
      await addWishlistItem(page, { name: `Participant idea ${viewport.label}`, price: '20' })
      await page.getByRole('button', { name: /Add to wishlist/ }).click()
      await capturePage(page, testInfo, `${viewport.label}-participant-exchange`)
      await assertResponsiveLayout(page)
      await logout(page)

      await login(page, owner)
      await page.goto(exchangeUrl)
      await page.locator('#restrictions').getByRole('button', { name: 'Finalise restrictions' }).click()
      await page.getByRole('button', { name: 'Run the draw' }).click()
      await page.getByRole('button', { name: 'Reveal my recipient' }).click()
      await capturePage(page, testInfo, `${viewport.label}-drawn-exchange`)
      await assertResponsiveLayout(page)

      await page.getByRole('button', { name: 'Disband exchange' }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      const dialogBounds = await dialog.boundingBox()
      expect(dialogBounds.x).toBeGreaterThanOrEqual(0)
      expect(dialogBounds.x + dialogBounds.width).toBeLessThanOrEqual(viewport.width)
      await capturePage(page, testInfo, `${viewport.label}-confirmation-modal`)
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)

      await logout(page)
      await login(page, participant)
      await page.goto(exchangeUrl)
      await capturePage(page, testInfo, `${viewport.label}-participant-drawn-exchange`)
      await assertResponsiveLayout(page)
      const exchangeId = new URL(exchangeUrl).pathname.split('/').pop()
      const participantProfile = await mockedCurrentUser(page)
      await page.evaluate(({ exchangeId, userId }) => {
        const notifications = JSON.parse(localStorage.getItem('robloxie.notifications') || '[]')
        notifications.push({
          id: 'responsive-audit-notification',
          userId,
          exchangeId,
          type: 'exchange-update',
          title: 'Exchange update',
          message: 'A new exchange detail is ready to view.',
          href: `/exchange/${exchangeId}`,
          createdAt: new Date().toISOString(),
          read: false,
        })
        localStorage.setItem('robloxie.notifications', JSON.stringify(notifications))
        window.dispatchEvent(new Event('robloxie:notifications-updated'))
      }, { exchangeId, userId: participantProfile.id })
      await page.goto('/notifications')
      await expect(page.locator('.notification-card').first()).toBeVisible()
      await capturePage(page, testInfo, `${viewport.label}-notifications-populated`)
      await assertResponsiveLayout(page)
      await page.goto('/reminders')
      await capturePage(page, testInfo, `${viewport.label}-reminders-populated`)
      await assertResponsiveLayout(page)
    })
  }
})

async function capturePage(page, testInfo, name) {
  const screenshot = testInfo.outputPath(`${name}.png`)
  await page.screenshot({ path: screenshot, fullPage: true })
  await testInfo.attach(name, { path: screenshot, contentType: 'image/png' })
}

async function assertResponsiveLayout(page) {
  const layout = await page.evaluate(() => ({
    path: location.pathname,
    viewportWidth: document.documentElement.clientWidth,
    documentWidth: document.documentElement.scrollWidth,
    missingSeasonalDetails: (() => {
      const path = location.pathname
      const required = path === '/' ? ['.gift-illustration', '.home-features', '.home-notes', '.home-cta', '.home-footer-nav']
        : path === '/dashboard' ? ['.dashboard-seasonal-note', '.seasonal-empty-illustration']
          : path === '/exchange/create' ? ['.form-seasonal-note']
            : path === '/exchange/join' ? ['.form-seasonal-note', '.form-icon-illustration']
              : path === '/profile' ? ['.profile-seasonal-note']
                : path === '/notifications' ? ['.notifications-seasonal-note']
                  : path === '/reminders' ? ['.reminders-seasonal-note']
                    : path.startsWith('/exchange/') ? ['.overview-seasonal-note', '.exchange-section-art', '.wishlist-seasonal-note']
                      : []
      return required.filter((selector) => !document.querySelector(selector))
    })(),
    missingHomeSections: location.pathname === '/' ? ['#how-it-works', '#features', '.home-notes', '.home-cta', '.home-footer-nav']
      .filter((selector) => !document.querySelector(selector)) : [],
    undersizedNavigationTargets: [...document.querySelectorAll('.app-shell .topbar nav > a, .app-shell .topbar nav > button.button')]
      .filter((element) => element.getBoundingClientRect().height < 44)
      .map((element) => ({ label: element.innerText.trim(), height: Math.round(element.getBoundingClientRect().height) })),
    undersizedTouchTargets: [...document.querySelectorAll([
      '.home-nav .nav-actions > a', '.guest-shell .topbar > .text-link', '.exchange-tabs a',
      '.invite-actions .button', '.upload-button', '.wishlist-own-actions .button',
      '.wishlist-form-actions .button', '.wishlist-price-stepper button',
      '.notification-mark-read', '.reminder-link', '.restriction-panel .button',
      '.redraw-requests .button', '.recovery-review .button', '.confirm-actions .button',
      '.logout-card .button',
    ].join(','))]
      .filter((element) => element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().height < 44)
      .map((element) => ({ label: element.innerText.trim(), height: Math.round(element.getBoundingClientRect().height) })),
    wrappedHomeActions: [...document.querySelectorAll('.home-nav .nav-actions > a')]
      .filter((element) => getComputedStyle(element).whiteSpace !== 'nowrap')
      .map((element) => element.innerText.trim()),
    undersizedHomeFooterLinks: [...document.querySelectorAll('.home-footer-nav a')]
      .filter((element) => element.getBoundingClientRect().height < 44)
      .map((element) => ({ label: element.innerText.trim(), height: Math.round(element.getBoundingClientRect().height) })),
    artworkOverlapsGifts: (() => {
      const caption = document.querySelector('.art-caption')?.getBoundingClientRect()
      if (!caption) return false
      return [...document.querySelectorAll('.gift-art-box')].some((gift) => {
        const box = gift.getBoundingClientRect()
        return caption.left < box.right && caption.right > box.left && caption.top < box.bottom && caption.bottom > box.top
      })
    })(),
    clippedExchangeTabs: (() => {
      const container = document.querySelector('.exchange-tabs')
      if (!container) return []
      const bounds = container.getBoundingClientRect()
      return [...container.querySelectorAll('a')]
        .filter((element) => {
          const item = element.getBoundingClientRect()
          return item.left < bounds.left || item.right > bounds.right
        })
        .map((element) => element.innerText.trim())
    })(),
    overviewColumns: document.querySelector('.overview-grid')
      ? getComputedStyle(document.querySelector('.overview-grid')).gridTemplateColumns.split(' ').length
      : null,
    profileColumns: document.querySelector('.profile-layout')
      ? getComputedStyle(document.querySelector('.profile-layout')).gridTemplateColumns.split(' ').length
      : null,
    oversizedInviteButtons: [...document.querySelectorAll('.invite-actions button')]
      .map((button) => ({ label: button.innerText.trim(), height: Math.round(button.getBoundingClientRect().height) }))
      .filter((button) => button.height > 64),
  }))
  expect(layout.documentWidth, `Horizontal overflow: ${JSON.stringify(layout)}`).toBeLessThanOrEqual(layout.viewportWidth)
  expect(layout.missingSeasonalDetails, `Seasonal details should render for ${layout.path}: ${JSON.stringify(layout.missingSeasonalDetails)}`).toEqual([])
  if (layout.path === '/') {
    expect(layout.missingHomeSections).toEqual([])
    if (layout.viewportWidth <= 800) expect(layout.undersizedHomeFooterLinks).toEqual([])
  }
  if (layout.viewportWidth <= 800) {
    expect(layout.undersizedNavigationTargets, `Navigation controls should be at least 44px tall: ${JSON.stringify(layout.undersizedNavigationTargets)}`).toEqual([])
    expect(layout.undersizedTouchTargets, `Touch controls should be at least 44px tall: ${JSON.stringify(layout.undersizedTouchTargets)}`).toEqual([])
  }
  if (layout.viewportWidth <= 520) {
    expect(layout.wrappedHomeActions).toEqual([])
    expect(layout.clippedExchangeTabs, `Exchange section tabs should wrap instead of clipping: ${JSON.stringify(layout.clippedExchangeTabs)}`).toEqual([])
  }
  if (layout.viewportWidth <= 800 && layout.path === '/') expect(layout.artworkOverlapsGifts).toBe(false)
  if (layout.viewportWidth <= 800 && layout.path.startsWith('/exchange/') && !['/exchange/create', '/exchange/join'].includes(layout.path)) {
    expect(layout.overviewColumns).toBe(1)
  }
  if (layout.viewportWidth <= 800 && layout.path === '/profile') expect(layout.profileColumns).toBe(1)
  expect(layout.oversizedInviteButtons, `Invite controls exceed the compact responsive height of 64px: ${JSON.stringify(layout.oversizedInviteButtons)}`).toEqual([])
}
