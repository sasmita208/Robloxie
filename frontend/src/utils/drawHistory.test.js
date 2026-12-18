import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { getDrawHistoryEvents } from './drawHistory.js'

describe('draw history timeline', () => {
  it('returns an empty timeline when there are no draw-related events', () => {
    assert.deepEqual(getDrawHistoryEvents([], [
      { id: 'left', type: 'member-left', createdAt: '2026-12-01T10:00:00.000Z', name: 'Member' },
    ]), [])
  })

  it('excludes departure activity, merges legacy draw records and sorts draw events newest first', () => {
    const records = [
      { version: 1, createdAt: '2026-12-01T10:00:00.000Z', initiatedByName: 'Owner', reason: 'initial-draw' },
      { version: 2, createdAt: '2026-12-02T10:00:00.000Z', initiatedByName: 'Owner', reason: 'general-redraw' },
    ]
    const activity = [
      { id: 'initial', type: 'draw-completed', drawVersion: 1, createdAt: records[0].createdAt, name: 'Owner' },
      { id: 'left', type: 'member-left', createdAt: '2026-12-03T10:00:00.000Z', name: 'Member' },
      { id: 'invalidated', type: 'draw-invalidated', reason: 'participant-left-after-draw', drawVersion: 2, createdAt: '2026-12-04T10:00:00.000Z', name: 'Member' },
    ]

    const timeline = getDrawHistoryEvents(records, activity)
    assert.deepEqual(timeline.map((event) => event.kind), ['draw-invalidated', 'general-redraw', 'initial-draw'])
    assert.equal(timeline[0].actorName, null)
    assert.equal(timeline.filter((event) => event.kind === 'initial-draw').length, 1)
    assert.deepEqual(timeline.map((event) => event.status), ['invalidated', 'completed', 'completed'])
  })

  it('derives pending, discarded, invalidated and completed candidate statuses', () => {
    const activity = [
      { id: 'prepared-a', type: 'recovery-candidate-prepared', candidateId: 'candidate-a', drawVersion: 2, createdAt: '2026-12-01T10:00:00.000Z' },
      { id: 'discarded-a', type: 'recovery-candidate-discarded', candidateId: 'candidate-a', drawVersion: 2, createdAt: '2026-12-02T10:00:00.000Z' },
      { id: 'prepared-b', type: 'recovery-candidate-prepared', candidateId: 'candidate-b', drawVersion: 2, createdAt: '2026-12-03T10:00:00.000Z' },
      { id: 'invalidated-b', type: 'recovery-candidate-invalidated', candidateId: 'candidate-b', drawVersion: 2, createdAt: '2026-12-04T10:00:00.000Z' },
      { id: 'prepared-c', type: 'recovery-candidate-prepared', candidateId: 'candidate-c', drawVersion: 2, createdAt: '2026-12-05T10:00:00.000Z' },
      { id: 'approved-c', type: 'recovery-draw-approved', candidateId: 'candidate-c', drawVersion: 2, createdAt: '2026-12-06T10:00:00.000Z' },
      { id: 'prepared-d', type: 'recovery-candidate-prepared', candidateId: 'candidate-d', drawVersion: 3, createdAt: '2026-12-07T10:00:00.000Z' },
    ]

    const preparedStatuses = getDrawHistoryEvents([], activity)
      .filter((event) => event.kind === 'recovery-candidate-prepared')
      .sort((left, right) => left.candidateId.localeCompare(right.candidateId))
      .map((event) => event.status)

    assert.deepEqual(preparedStatuses, ['discarded', 'invalidated', 'completed', 'pending'])
  })

  it('excludes unrelated private request details and assignment mappings', () => {
    const activity = [
      { id: 'draw', type: 'draw-completed', drawVersion: 1, createdAt: '2026-12-01T10:00:00.000Z', name: 'Owner' },
      { id: 'private', type: 'restriction-request', reason: 'SECRET-PRIVATE-REASON', createdAt: '2026-12-01T11:00:00.000Z' },
    ]

    const serialized = JSON.stringify(getDrawHistoryEvents([], activity))
    assert.equal(serialized.includes('SECRET-PRIVATE-REASON'), false)
    assert.equal(serialized.includes('giverId'), false)
    assert.equal(serialized.includes('recipientId'), false)
  })
})
