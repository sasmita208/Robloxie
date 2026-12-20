import { mockedUserForToken, test, expect } from '../fixtures.js'
import { createExchange, freshAccount, joinExchange, login, logout, signup } from '../helpers.js'

test.describe('Restriction requests and organiser review', () => {
  test('clears exchange-specific restriction requests when navigating between exchanges', async ({ page }) => {
    const organiser = freshAccount('QA Scoped Restriction Organiser')
    const otherOrganiser = freshAccount('QA Other Exchange Organiser')
    const requester = freshAccount('QA Scoped Restriction Requester')
    const privateReason = 'EXCHANGE-A-PRIVATE-REASON'

    await signup(page, organiser)
    const firstExchange = await createExchange(page, { name: 'QA Scoped Restrictions A' })
    const firstExchangeUrl = page.url()
    await logout(page)

    await signup(page, otherOrganiser)
    const secondExchange = await createExchange(page, { name: 'QA Scoped Restrictions B' })
    const secondExchangeUrl = page.url()
    await logout(page)

    await signup(page, requester)
    await joinExchange(page, firstExchange.inviteCode)
    const requesterRestrictions = page.locator('#restrictions')
    await requesterRestrictions.getByLabel('Participant').selectOption({ label: organiser.name })
    await requesterRestrictions.getByLabel('Optional reason').fill(privateReason)
    await requesterRestrictions.getByRole('button', { name: 'Send private request' }).click()
    await logout(page)

    await login(page, organiser)
    await joinExchange(page, secondExchange.inviteCode)
    await page.goto(firstExchangeUrl)
    const firstRestrictions = page.locator('#restrictions')
    await expect(firstRestrictions.getByText(privateReason)).toBeVisible()

    await page.evaluate((url) => {
      window.history.pushState({}, '', url)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, secondExchangeUrl)

    await expect(page.getByRole('heading', { name: 'QA Scoped Restrictions B' })).toBeVisible()
    const secondRestrictions = page.locator('#restrictions')
    await expect(secondRestrictions.getByRole('heading', { name: 'Your requests' })).toBeVisible()
    await expect(secondRestrictions.getByText(privateReason)).toHaveCount(0)
    await expect(secondRestrictions.getByRole('heading', { name: 'Participant requests' })).toHaveCount(0)
  })

  test('participants can submit, cancel and privately view requests; organiser approves and finalises', async ({ page }) => {
    const owner = freshAccount('QA Restriction Organiser')
    const requester = freshAccount('QA Restriction Requester')
    const target = freshAccount('QA Restriction Target')
    await signup(page, owner)
    const exchange = await createExchange(page, { name: 'QA Restriction Privacy' })
    const exchangeUrl = page.url()
    await logout(page)

    await signup(page, requester)
    await joinExchange(page, exchange.inviteCode)
    await logout(page)
    await signup(page, target)
    await joinExchange(page, exchange.inviteCode)
    await logout(page)

    await login(page, requester)
    await page.goto(exchangeUrl)
    const restrictionPanel = page.locator('#restrictions')
    await assertRestrictionLayout(page)
    await restrictionPanel.getByLabel('Participant').selectOption({ label: target.name })
    await restrictionPanel.getByLabel('Optional reason').fill('We share a household.')
    await restrictionPanel.getByRole('button', { name: 'Send private request' }).click()
    await expect(restrictionPanel.locator('.restriction-status-pending')).toBeVisible()
    await expect(restrictionPanel.getByText('We share a household.')).toBeVisible()

    await restrictionPanel.getByLabel('Participant').selectOption({ label: target.name })
    await restrictionPanel.getByRole('button', { name: 'Send private request' }).click()
    await expect(restrictionPanel.getByText(/already have a pending request/)).toBeVisible()
    await restrictionPanel.getByRole('button', { name: 'Cancel request' }).click()
    await expect(restrictionPanel.locator('.restriction-status-cancelled')).toBeVisible()

    await restrictionPanel.getByLabel('Participant').selectOption({ label: target.name })
    await restrictionPanel.getByLabel('Optional reason').fill('Please keep this pair separate.')
    await restrictionPanel.getByRole('button', { name: 'Send private request' }).click()
    await expect(restrictionPanel.locator('.restriction-status-pending')).toBeVisible()
    await logout(page)

    await login(page, target)
    await page.goto(exchangeUrl)
    const targetRestrictions = page.locator('#restrictions')
    await expect(targetRestrictions.getByText('You haven’t made any restriction requests for this exchange.')).toBeVisible()
    await expect(targetRestrictions.getByText('Please keep this pair separate.')).toHaveCount(0)
    await expect(targetRestrictions.getByRole('heading', { name: 'Participant requests' })).toHaveCount(0)
    await logout(page)

    await login(page, owner)
    await page.goto(exchangeUrl)
    const organizerRestrictions = page.locator('#restrictions')
    const pendingCard = organizerRestrictions.locator('.restriction-request-card').filter({ hasText: 'Please keep this pair separate.' })
    await expect(pendingCard.getByText(requester.name, { exact: true })).toBeVisible()
    await expect(pendingCard.getByText(target.name, { exact: true })).toBeVisible()
    await pendingCard.getByLabel(`Approval type for ${requester.name}'s request`).selectOption('bidirectional')
    await pendingCard.getByRole('button', { name: 'Approve request' }).click()
    await expect(organizerRestrictions.getByRole('heading', { name: 'Active restrictions' })).toBeVisible()
    await expect(organizerRestrictions.locator('.restriction-direction')).toHaveText('Neither person can be assigned to the other')
    await expect(organizerRestrictions.locator('.restriction-final-state.needs-review')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Run the draw' })).toBeDisabled()
    await organizerRestrictions.getByRole('button', { name: 'Finalise restrictions' }).click()
    await expect(organizerRestrictions.locator('.restriction-final-state.is-finalized')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Run the draw' })).toBeEnabled()
    await assertRestrictionLayout(page)

    await logout(page)
    await login(page, requester)
    await page.goto(exchangeUrl)
    const requesterRestrictions = page.locator('#restrictions')
    await expect(requesterRestrictions.locator('.restriction-status-approved')).toBeVisible()
    const approvedRequest = requesterRestrictions.locator('.my-restriction-list li').filter({ hasText: 'Please keep this pair separate.' })
    await expect(approvedRequest.locator('small').last()).toHaveText('Neither person can be assigned to the other')
    await expect(requesterRestrictions.getByText('Please keep this pair separate.')).toBeVisible()
    await expect(requesterRestrictions.getByText('No active restrictions.')).toHaveCount(0)
  })

  test('organisers can reject requests and manually add, remove and finalise restrictions', async ({ page }) => {
    const owner = freshAccount('QA Restriction Manager')
    const member = freshAccount('QA Restriction Member')
    await signup(page, owner)
    const exchange = await createExchange(page, { name: 'QA Restriction Management' })
    const exchangeUrl = page.url()
    await logout(page)
    await signup(page, member)
    await joinExchange(page, exchange.inviteCode)

    const memberPanel = page.locator('#restrictions')
    await expect(memberPanel.getByRole('heading', { name: 'Add a restriction' })).toHaveCount(0)
    await expect(memberPanel.getByRole('button', { name: 'Finalise restrictions' })).toHaveCount(0)
    await assertRestrictionLayout(page)
    await memberPanel.getByLabel('Participant').selectOption({ label: owner.name })
    await memberPanel.getByLabel('Optional reason').fill('A private request.')
    await memberPanel.getByRole('button', { name: 'Send private request' }).click()
    await expect(memberPanel.locator('.restriction-status-pending')).toBeVisible()
    await logout(page)

    await login(page, owner)
    await page.goto(exchangeUrl)
    const organizerPanel = page.locator('#restrictions')
    await expect(organizerPanel.getByText('A private request.')).toBeVisible()
    await organizerPanel.getByRole('button', { name: 'Reject' }).click()
    await expect(organizerPanel.locator('.restriction-status-rejected')).toBeVisible()

    const personA = organizerPanel.getByLabel('Person A')
    const personB = organizerPanel.getByLabel('Person B')
    await personA.selectOption({ label: `${owner.name} (you)` })
    await personB.selectOption({ label: `${owner.name} (you)` })
    await organizerPanel.getByRole('button', { name: 'Add restriction' }).click()
    await expect(organizerPanel.getByText(/cannot restrict a participant from themselves/)).toBeVisible()

    await personA.selectOption({ label: `${owner.name} (you)` })
    await personB.selectOption({ label: member.name })
    await organizerPanel.getByRole('button', { name: 'Add restriction' }).click()
    await expect(organizerPanel.getByRole('heading', { name: 'Active restrictions' })).toBeVisible()
    await expect(organizerPanel.getByText('The requester cannot be assigned to the selected person')).toBeVisible()
    await personA.selectOption({ label: `${owner.name} (you)` })
    await personB.selectOption({ label: member.name })
    await organizerPanel.getByRole('button', { name: 'Add restriction' }).click()
    await expect(organizerPanel.getByText(/already covers this assignment direction/)).toBeVisible()
    await organizerPanel.getByRole('button', { name: `Remove restriction from ${owner.name} to ${member.name}` }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: 'Remove restriction' }).click()
    await expect(organizerPanel.getByText('No active restrictions.')).toBeVisible()
    await expect(organizerPanel.locator('.restriction-final-state.needs-review')).toBeVisible()
    await organizerPanel.getByRole('button', { name: 'Finalise restrictions' }).click()
    await expect(organizerPanel.locator('.restriction-final-state.is-finalized')).toBeVisible()

    await logout(page)
    await login(page, member)
    await page.goto(exchangeUrl)
    await expect(page.locator('#restrictions .restriction-status-rejected')).toBeVisible()
    await expect(page.locator('#restrictions').getByText('A private request.')).toBeVisible()
  })

  test('removing an overlapping organiser restriction explains the approved request remains active', async ({ page }) => {
    const owner = freshAccount('QA Overlap Restriction Organiser')
    const member = freshAccount('QA Overlap Restriction Member')
    await mockOverlapRestrictionApi(page)
    await signup(page, owner)
    const exchange = await createExchange(page, { name: 'QA Overlapping Restriction Sources' })
    const exchangeUrl = page.url()
    await logout(page)

    await signup(page, member)
    await page.goto('/exchange/join')
    await page.getByLabel('Invite code').fill(exchange.inviteCode)
    await page.getByRole('button', { name: /Find my exchange/ }).click()
    await expect(page).toHaveURL(/\/exchange\/42$/)
    const memberRestrictions = page.locator('#restrictions')
    await memberRestrictions.getByLabel('Participant').selectOption({ label: owner.name })
    await memberRestrictions.getByLabel('Optional reason').fill('Please keep this pair separate.')
    await memberRestrictions.getByRole('button', { name: 'Send private request' }).click()
    await expect(memberRestrictions.locator('.restriction-status-pending')).toBeVisible()
    await logout(page)

    await login(page, owner)
    await page.goto(exchangeUrl)
    const organizerRestrictions = page.locator('#restrictions')
    const requestCard = organizerRestrictions
      .locator('.restriction-request-card')
      .filter({ hasText: 'Please keep this pair separate.' })
    await requestCard.getByLabel(`Approval type for ${member.name}'s request`).selectOption('bidirectional')
    await requestCard.getByRole('button', { name: 'Approve request' }).click()
    await expect(requestCard).toContainText('Source: approved participant request')

    await organizerRestrictions.getByLabel('Person A').selectOption({ label: owner.name })
    await organizerRestrictions.getByLabel('Person B').selectOption({ label: member.name })
    await organizerRestrictions.getByRole('button', { name: 'Add restriction' }).click()

    const manualRestriction = organizerRestrictions
      .locator('.active-restriction-list li')
      .filter({ hasText: owner.name })
      .filter({ hasText: member.name })
    await expect(manualRestriction).toContainText('Source: organiser-defined restriction')
    await expect(manualRestriction).toContainText(
      'Also covered by an approved bidirectional participant request',
    )
    await manualRestriction.getByRole('button', {
      name: `Remove restriction from ${owner.name} to ${member.name}`,
    }).click()

    const confirmation = page.getByRole('dialog')
    await expect(confirmation).toContainText(
      'The approved bidirectional participant request will remain active',
    )
    await confirmation.getByRole('button', { name: 'Remove restriction' }).click()

    await expect(organizerRestrictions.locator('.active-restriction-list li')).toHaveCount(0)
    await expect(requestCard).toContainText('Source: approved participant request')
    await expect(organizerRestrictions).toContainText(
      'The approved bidirectional participant request still applies',
    )
    await expect(organizerRestrictions.locator('.restriction-final-state.needs-review')).toBeVisible()
  })
})

async function assertRestrictionLayout(page) {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport)
    const layout = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      panelRight: document.querySelector('#restrictions').getBoundingClientRect().right,
    }))
    expect(layout.document, `Restriction layout overflows at ${viewport.width}px: ${JSON.stringify(layout)}`).toBeLessThanOrEqual(layout.viewport)
    expect(layout.panelRight, `Restriction panel exceeds the viewport at ${viewport.width}px: ${JSON.stringify(layout)}`).toBeLessThanOrEqual(layout.viewport + 1)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
}

async function mockOverlapRestrictionApi(page) {
  const groupId = 42
  const invitationCode = '0123456789abcdef'
  const participants = []
  const participantIds = new Map()
  const requests = []
  let nextParticipantId = 1
  let nextRequestId = 1
  let group = null

  function groupResponse(user) {
    return {
      id: groupId,
      name: group.name,
      description: group.description,
      budget: group.budget,
      currency: group.currency,
      exchange_date: group.exchangeDate,
      time_zone: 'Asia/Kolkata',
      wishlist_deadline: null,
      invitation_code: invitationCode,
      organiser_id: group.organizerId,
      is_organiser: user.id === group.organizerId,
      participant_id: participantIds.get(user.id),
      participant_count: participants.length,
      active_draw_version_id: null,
      status: 'open',
      restrictions_finalised: false,
      restrictions_finalised_at: null,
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

  const reply = (route, status, data) => route.fulfill({
    status,
    contentType: 'application/json',
    body: data === null ? '' : JSON.stringify(data),
  })

  await page.route('http://127.0.0.1:8000/groups**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const method = route.request().method()
    const body = ['POST', 'PATCH', 'PUT'].includes(method)
      ? route.request().postDataJSON()
      : null
    const token = route.request().headers().authorization?.replace(/^Bearer /, '')
    const user = mockedUserForToken(page, token)
    if (!user) return reply(route, 401, { detail: 'Not authenticated.' })

    if (path === '/groups' && method === 'POST') {
      group = {
        name: body.name,
        description: body.description,
        budget: Number(body.budget),
        currency: body.currency,
        exchangeDate: body.exchange_date,
        organizerId: user.id,
      }
      const ownerParticipant = { id: nextParticipantId++, user }
      participants.push(ownerParticipant)
      participantIds.set(user.id, ownerParticipant.id)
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
      if (!group || body.invitation_code !== invitationCode) {
        return reply(route, 404, { detail: 'Exchange not found.' })
      }
      if (!participantIds.has(user.id)) {
        const participant = { id: nextParticipantId++, user }
        participants.push(participant)
        participantIds.set(user.id, participant.id)
      }
      return reply(route, 201, { id: groupId })
    }

    const segments = path.split('/').filter(Boolean)
    if (
      !group
      || Number(segments[1]) !== groupId
      || !participantIds.has(user.id)
    ) {
      return reply(route, 404, { detail: 'Exchange not found.' })
    }

    if (segments.length === 2 && method === 'GET') {
      return reply(route, 200, groupResponse(user))
    }

    if (
      segments[2] === 'restriction-requests'
      && segments[3] === 'mine'
      && method === 'GET'
    ) {
      const participantId = participantIds.get(user.id)
      return reply(
        route,
        200,
        { requests: requests.filter((request) => request.requester_participant_id === participantId) },
      )
    }

    if (segments[2] === 'restriction-requests' && segments.length === 3) {
      if (method === 'GET') {
        return reply(route, 200, { requests })
      }
      if (method === 'POST') {
        const requesterId = participantIds.get(user.id)
        const target = participants.find(
          (participant) => participant.id === body.target_participant_id,
        )
        const requester = participants.find((participant) => participant.id === requesterId)
        const request = {
          id: nextRequestId++,
          requester_participant_id: requesterId,
          requester_name: requester.user.name,
          target_participant_id: target.id,
          target_name: target.user.name,
          reason: body.reason,
          status: 'pending',
          behavior: null,
          created_at: new Date().toISOString(),
        }
        requests.push(request)
        return reply(route, 201, request)
      }
    }

    if (segments[2] === 'restriction-requests' && method === 'PATCH') {
      const request = requests.find((entry) => entry.id === Number(segments[3]))
      request.status = body.decision === 'approve' ? 'approved' : 'rejected'
      request.behavior = body.behavior || null
      return reply(route, 200, request)
    }

    if (segments[2] === 'restrictions' && segments.length === 3) {
      if (method === 'GET') return reply(route, 200, { pairs: group.restrictions || [] })
      if (method === 'PUT') {
        group.restrictions = body.pairs
        return reply(route, 200, { pairs: group.restrictions })
      }
    }

    return reply(route, 404, { detail: 'Not found.' })
  })
}
