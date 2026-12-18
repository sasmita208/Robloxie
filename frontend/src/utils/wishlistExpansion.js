export function toggleExpandedParticipant(expandedParticipantIds, participantId) {
  const next = new Set(expandedParticipantIds)
  if (next.has(participantId)) next.delete(participantId)
  else next.add(participantId)
  return next
}
