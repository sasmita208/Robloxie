const historyActivityTypes = new Set([
  'draw-completed',
  'draw-redone',
  'recovery-draw-approved',
  'draw-invalidated',
  'recovery-candidate-prepared',
  'recovery-candidate-discarded',
  'recovery-candidate-invalidated',
])

function drawReason(event) {
  if (event.type === 'draw-completed') return 'initial-draw'
  if (event.type === 'recovery-draw-approved' || event.reason === 'departure-recovery-approved') return 'departure-recovery'
  return event.reason || 'general-redraw'
}

function drawKey(version, reason) {
  return `${version ?? ''}:${reason}`
}

function historyRecordKind(reason) {
  if (reason === 'initial-draw') return 'initial-draw'
  if (reason === 'departure-recovery') return 'recovery-draw-approved'
  if (reason === 'general-redraw') return 'general-redraw'
  return 'draw-recorded'
}

function eventKind(event) {
  if (event.type === 'draw-completed') return 'initial-draw'
  if (event.type === 'draw-redone') {
    return event.reason === 'departure-recovery-approved' ? 'recovery-draw-approved' : 'general-redraw'
  }
  if (event.type === 'recovery-draw-approved') return 'recovery-draw-approved'
  if (event.type === 'draw-invalidated') return 'draw-invalidated'
  if (event.type === 'recovery-candidate-prepared') return 'recovery-candidate-prepared'
  if (event.type === 'recovery-candidate-discarded') return 'recovery-candidate-discarded'
  if (event.type === 'recovery-candidate-invalidated') return 'recovery-candidate-invalidated'
  return null
}

function statusFor(kind) {
  if (kind === 'initial-draw' || kind === 'general-redraw' || kind === 'recovery-draw-approved') return 'completed'
  if (kind === 'draw-invalidated' || kind === 'recovery-candidate-invalidated') return 'invalidated'
  if (kind === 'recovery-candidate-discarded') return 'discarded'
  if (kind === 'recovery-candidate-prepared') return 'pending'
  return 'recorded'
}

export function getDrawHistoryEvents(drawHistory = [], activity = []) {
  const relevantActivity = activity.filter((event) => historyActivityTypes.has(event.type))
  const activityDrawKeys = new Set(
    relevantActivity
      .filter((event) => ['draw-completed', 'draw-redone', 'recovery-draw-approved'].includes(event.type))
      .map((event) => drawKey(event.drawVersion, drawReason(event))),
  )

  const fallbackDraws = drawHistory
    .filter((record) => !activityDrawKeys.has(drawKey(record.version, record.reason)))
    .map((record, index) => ({
      id: `legacy-draw-${record.version}-${index}`,
      type: 'draw-history-record',
      drawVersion: record.version,
      createdAt: record.createdAt,
      initiatedById: record.initiatedById,
      initiatedByName: record.initiatedByName,
      reason: record.reason,
    }))

  const events = [...relevantActivity, ...fallbackDraws].map((event, index) => {
    const kind = eventKind(event) || historyRecordKind(event.reason)
    return {
      id: event.id || `draw-history-${index}`,
      kind,
      createdAt: event.createdAt,
      drawVersion: event.drawVersion ?? event.version ?? null,
      actorName: kind === 'draw-invalidated' && event.reason !== 'exchange-disbanded'
        ? null
        : event.name || event.initiatedByName || null,
      reason: event.reason || null,
      candidateId: event.candidateId || null,
      order: index,
    }
  })

  const candidateStatuses = new Map()
  for (const event of events) {
    if (event.kind === 'recovery-candidate-discarded') {
      candidateStatuses.set(event.candidateId || `version:${event.drawVersion}`, 'discarded')
    } else if (event.kind === 'recovery-candidate-invalidated') {
      candidateStatuses.set(event.candidateId || `version:${event.drawVersion}`, 'invalidated')
    } else if (event.kind === 'recovery-draw-approved') {
      candidateStatuses.set(event.candidateId || `version:${event.drawVersion}`, 'completed')
    }
  }

  return events
    .map((event) => ({
      ...event,
      status: event.kind === 'recovery-candidate-prepared'
        ? candidateStatuses.get(event.candidateId || `version:${event.drawVersion}`) || 'pending'
        : statusFor(event.kind),
    }))
    .sort((left, right) => {
      const leftTime = Date.parse(left.createdAt)
      const rightTime = Date.parse(right.createdAt)
      if (!Number.isFinite(leftTime)) return Number.isFinite(rightTime) ? 1 : right.order - left.order
      if (!Number.isFinite(rightTime)) return -1
      return rightTime - leftTime || right.order - left.order
    })
}
