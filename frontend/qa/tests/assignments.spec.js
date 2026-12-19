import { mockedUserForToken, test, expect } from '../fixtures.js'
import {
  addWishlistItem,
  createExchange,
  freshAccount,
  login,
  logout,
  signup,
} from '../helpers.js'

test.describe('Private Secret Santa assignments', () => {
  test('each participant reveals only their own recipient and invalidation hides previous matches', async ({ page }) => {
    const owner = freshAccount('QA Assignment Organiser')
    const participant = freshAccount('QA Assignment Participant')
    const mockApi = await mockAssignmentApi(page)
    await signup(page, owner)
    const exchange = await createExchange(page, { name: 'QA Private Assignment' })
    const exchangeUrl = page.url()
    const exchangeId = exchangeUrl.split('/').at(-1)
    await addWishlistItem(page, { name: 'Owner winter storybook', price: '25' })
    await page.getByRole('button', { name: /Add to wishlist/ }).click()
    await expect(page.getByRole('heading', { name: 'Owner winter storybook' })).toBeVisible()
    await logout(page)

    await signup(page, participant)
    await page.goto('/exchange/join')
    await page.getByLabel('Invite code').fill(exchange.inviteCode)
    await page.getByRole('button', { name: /Find my exchange/ }).click()
    await expect(page).toHaveURL(new RegExp(`/exchange/${exchangeId}$`))
    await page.goto(exchangeUrl)
    await addWishlistItem(page, { name: 'Participant knitted mittens', price: '18' })
    await page.getByRole('button', { name: /Add to wishlist/ }).click()
    await expect(page.getByRole('heading', { name: 'Participant knitted mittens' })).toBeVisible()
    await logout(page)

    await login(page, owner)
    await page.goto(exchangeUrl)
    const drawPanel = page.locator('#draw')
    const assignmentCard = drawPanel.locator('.assignment-reveal')
    await expect(drawPanel.locator('.draw-status-not-drawn')).toBeVisible()
    await expect(drawPanel).toContainText('Finalise participant restrictions before starting the draw.')
    await page.locator('#restrictions').getByRole('button', { name: 'Finalise restrictions' }).click()
    const drawButton = page.getByRole('button', { name: 'Draw Secret Santa names' })
    await expect(drawButton).toBeEnabled()
    let usedNativeConfirmation = false
    page.on('dialog', async (dialog) => {
      usedNativeConfirmation = true
      await dialog.dismiss()
    })
    await drawButton.click()
    const drawConfirmation = page.getByRole('dialog')
    await expect(drawConfirmation).toContainText('private Secret Santa recipient')
    await drawConfirmation.getByRole('button', { name: 'Start the draw' }).click()
    await expect(drawPanel.locator('.draw-status-drawn')).toBeVisible()
    await expect(assignmentCard.getByRole('button', { name: 'Reveal my recipient' })).toBeVisible()
    await expect(assignmentCard).not.toContainText(participant.name)
    await expect(assignmentCard).not.toContainText('Participant knitted mittens')
    mockApi.rejectNextAssignment()
    await assignmentCard.getByRole('button', { name: 'Reveal my recipient' }).click()
    await expect(drawPanel).toContainText('Assignments are unavailable.')
    await expect(assignmentCard).not.toContainText(participant.name)
    await expect(assignmentCard).not.toContainText('Participant knitted mittens')
    await assignmentCard.getByRole('button', { name: 'Reveal my recipient' }).click()
    await expect(assignmentCard.locator('.assignment-recipient h3')).toHaveText(participant.name)
    await expect(assignmentCard.locator('.assignment-avatar')).toHaveClass(/avatar-tree/)
    await expect(assignmentCard.locator('.assignment-recipient')).toContainText('Your Secret Santa recipient is')
    await expect(assignmentCard.locator('.recipient-wishlist-list')).toContainText('Participant knitted mittens')
    await expect(assignmentCard).not.toContainText('giverId')
    await expect(assignmentCard).not.toContainText('recipientId')
    expect(usedNativeConfirmation).toBe(false)

    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1280, height: 800 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
      { width: 360, height: 800 },
    ]) {
      await page.setViewportSize(viewport)
      const bounds = await assignmentCard.boundingBox()
      expect(bounds).not.toBeNull()
      expect(bounds.x).toBeGreaterThanOrEqual(0)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width + 1)
    }
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(assignmentCard.locator('.assignment-recipient')).toHaveCSS('animation-name', 'none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })

    await logout(page)
    await login(page, participant)
    await page.goto(exchangeUrl)
    const participantAssignment = page.locator('#draw .assignment-reveal')
    await expect(participantAssignment.getByRole('button', { name: 'Reveal my recipient' })).toBeVisible()
    await expect(participantAssignment).not.toContainText(owner.name)
    await expect(participantAssignment).not.toContainText('Owner winter storybook')
    await participantAssignment.getByRole('button', { name: 'Reveal my recipient' }).click()
    await expect(participantAssignment.locator('.assignment-recipient h3')).toHaveText(owner.name)
    await expect(participantAssignment.locator('.assignment-avatar')).toHaveClass(/avatar-tree/)
    await expect(participantAssignment.locator('.recipient-wishlist-list')).toContainText('Owner winter storybook')

    mockApi.invalidateDraw()
    await page.reload()
    const invalidatedDraw = page.locator('#draw')
    await expect(invalidatedDraw.locator('.draw-status-redraw-required')).toBeVisible()
    await expect(invalidatedDraw).not.toContainText(owner.name)
    await expect(invalidatedDraw).not.toContainText('Participant knitted mittens')
  })
})

async function mockAssignmentApi(page) {
  const groupId = 42
  const inviteCode = '0123456789abcdef'
  const participants = []
  const participantIds = new Map()
  const wishlists = new Map()
  let nextParticipantId = 1
  let nextWishlistItemId = 1
  let group = null
  let rejectNextAssignment = false

  function groupResponse(user) {
    const participantId = participantIds.get(user.id)
    return {
      id: groupId,
      name: group.name,
      description: group.description,
      budget: group.budget,
      currency: group.currency,
      exchange_date: group.exchangeDate,
      time_zone: 'Asia/Kolkata',
      wishlist_deadline: null,
      invitation_code: inviteCode,
      organiser_id: group.organizerId,
      is_organiser: user.id === group.organizerId,
      participant_id: participantId,
      participant_count: participants.length,
      active_draw_version_id: group.drawVersion,
      status: group.status,
      restrictions_finalised: group.restrictionsFinalized,
      participants: participants.map((participant) => ({
        id: participant.id,
        user_id: participant.user.id,
        name: participant.user.name,
        avatar: 'tree',
        avatar_url: null,
        avatar_fallback: 'tree',
      })),
    }
  }

  function wishlistResponse(participantId) {
    return {
      participant_id: participantId,
      completed_at: null,
      legacy_details: '',
      items: wishlists.get(participantId) || [],
    }
  }

  const reply = (route, status, data) => route.fulfill({
    status,
    contentType: 'application/json',
    body: data === null ? '' : JSON.stringify(data),
  })

  await page.route('http://127.0.0.1:8000/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (!path.startsWith('/groups')) {
      await route.fallback()
      return
    }

    const token = route.request().headers().authorization?.replace(/^Bearer /, '')
    const user = mockedUserForToken(page, token)
    if (!user) return reply(route, 401, { detail: 'Not authenticated.' })
    const method = route.request().method()
    const body = method === 'POST' ? route.request().postDataJSON() : null
    const segments = path.split('/').filter(Boolean)

    if (path === '/groups' && method === 'POST') {
      group = {
        name: body.name,
        description: body.description,
        budget: Number(body.budget),
        currency: body.currency,
        exchangeDate: body.exchange_date,
        organizerId: user.id,
        drawVersion: null,
        status: 'open',
        restrictionsFinalized: false,
      }
      const ownerParticipant = { id: nextParticipantId++, user }
      participants.push(ownerParticipant)
      participantIds.set(user.id, ownerParticipant.id)
      wishlists.set(ownerParticipant.id, [])
      return reply(route, 201, { id: groupId })
    }

    if (path === '/groups' && method === 'GET') {
      return reply(
        route,
        200,
        group && participantIds.has(user.id) ? [groupResponse(user)] : [],
      )
    }

    if (path === '/groups/join' && method === 'POST') {
      if (!group || body.invitation_code !== inviteCode) {
        return reply(route, 404, { detail: 'Exchange not found.' })
      }
      if (!participantIds.has(user.id)) {
        const participant = { id: nextParticipantId++, user }
        participants.push(participant)
        participantIds.set(user.id, participant.id)
        wishlists.set(participant.id, [])
      }
      return reply(route, 200, { id: groupId })
    }

    if (!group || Number(segments[1]) !== groupId || !participantIds.has(user.id)) {
      return reply(route, 404, { detail: 'Exchange not found.' })
    }

    if (segments.length === 2 && method === 'GET') {
      return reply(route, 200, groupResponse(user))
    }

    if (segments[2] === 'wishlist' && segments[3] === 'items') {
      const participantId = participantIds.get(user.id)
      if (method === 'GET') return reply(route, 200, wishlistResponse(participantId))
      if (method === 'POST') {
        const item = { id: nextWishlistItemId++, ...body }
        wishlists.get(participantId).push(item)
        return reply(route, 201, item)
      }
    }

    if (
      segments[2] === 'participants'
      && segments[4] === 'wishlist'
      && method === 'GET'
    ) {
      return reply(route, 200, wishlistResponse(Number(segments[3])))
    }

    if (segments[2] === 'restriction-requests' && method === 'GET') {
      return reply(route, 200, { requests: [] })
    }
    if (segments[2] === 'restrictions' && segments.length === 3 && method === 'GET') {
      return reply(route, 200, { pairs: [] })
    }
    if (segments[2] === 'restrictions' && segments[3] === 'finalise' && method === 'POST') {
      group.restrictionsFinalized = true
      return reply(route, 200, { restrictions_finalised: true })
    }
    if (segments[2] === 'draw' && method === 'POST') {
      group.status = 'drawn'
      group.drawVersion = 1
      return reply(route, 200, { draw_version_id: group.drawVersion })
    }
    if (segments[2] === 'assignment' && method === 'GET') {
      if (rejectNextAssignment) {
        rejectNextAssignment = false
        return reply(route, 409, { detail: 'Assignments are unavailable.' })
      }
      const recipient = participants.find(
        (participant) => participant.id !== participantIds.get(user.id),
      )
      if (group.status !== 'drawn' || !recipient) {
        return reply(route, 409, { detail: 'Assignments are unavailable.' })
      }
      return reply(route, 200, {
        draw_version_id: group.drawVersion,
        recipient: { id: recipient.id, name: recipient.user.name },
        budget: group.budget,
        exchange_date: group.exchangeDate,
      })
    }

    return reply(route, 404, { detail: 'Not found.' })
  })

  return {
    rejectNextAssignment() {
      rejectNextAssignment = true
    },
    invalidateDraw() {
      group.status = 'needs_repair'
      group.drawVersion = null
    },
  }
}
