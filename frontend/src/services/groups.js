
import { apiClient } from './api.js'

function mapGroup(group) {
  return {
    ...group,
    id: String(group.id),
    date: group.exchange_date,
    wishlistDeadline: group.wishlist_deadline || '',
    giftPreparationDeadline: group.gift_preparation_deadline || '',
    restrictionsDeadline: group.restrictions_deadline || '',
    drawDeadline: group.draw_deadline || '',
    inviteCode: group.invitation_code || '',
    organizerId: group.organiser_id,
    isOrganizer: group.is_organiser,
    currentParticipantId: String(group.participant_id),
    participantCount: group.participant_count ?? 0,
    drawVersion: group.active_draw_version_id,
    drawStatus: group.status === 'drawn'
      ? 'drawn'
      : group.status === 'pending_approval'
        ? 'pending-approval'
        : group.status === 'needs_repair'
          ? 'redraw-required'
          : group.status === 'disbanded'
            ? 'invalidated'
            : 'not-drawn',
    restrictionsFinalized: Boolean(group.restrictions_finalised),
    participants: (group.participants || []).map((person) => ({
      id: String(person.id),
      userId: person.user_id,
      name: person.name,
      avatar: person.avatar,
      avatarUrl: person.avatar_url,
      avatarFallback: person.avatar_fallback,
    })),
    activity: [],
    drawHistory: [],
  }
}

function numericGroupId(id) {
  const value = Number(id)

  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error('Invalid exchange ID.')
  }

  return value
}

export async function listBackendGroups() {
  const groups = await apiClient.get('/groups')
  return groups.map(mapGroup)
}

export async function getBackendGroup(id) {
  const group = await apiClient.get(`/groups/${numericGroupId(id)}`)
  return mapGroup(group)
}

export async function createBackendGroup(values) {
  const created = await apiClient.post('/groups', values)
  return getBackendGroup(created.id)
}

export async function joinBackendGroup(invitationCode) {
  const joined = await apiClient.post('/groups/join', {
    invitation_code: invitationCode.trim(),
  })

  return getBackendGroup(joined.id)
}
export async function withdrawFromBackendGroup(id) {
  return apiClient.post(`/groups/${numericGroupId(id)}/dropout`, {})
}
export async function disbandBackendGroup(id) {
  return apiClient.post(`/groups/${numericGroupId(id)}/disband`, {})
}

export async function runBackendDraw(id) {
  return apiClient.post(`/groups/${numericGroupId(id)}/draw`, {})
}

export async function getMyAssignment(id) {
  return apiClient.get(`/groups/${numericGroupId(id)}/assignment`)
}

export async function getPendingDraw(id) {
  return apiClient.get(`/groups/${numericGroupId(id)}/draws/pending`)
}

export async function decidePendingDraw(id, drawVersionId, decision) {
  if (!['approve', 'reject'].includes(decision)) {
    throw new Error('Invalid draw decision.')
  }

  return apiClient.post(
    `/groups/${numericGroupId(id)}/draws/${numericGroupId(drawVersionId)}/${decision}`,
    {},
  )
}
