import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  createGiftProgressService,
  GIFT_PROGRESS_STATUSES,
} from './giftProgress.js'

function createService(responses = []) {
  const calls = []
  const client = {
    async get(path) {
      calls.push({ method: 'GET', path })
      const response = responses.shift()
      if (response instanceof Error) throw response
      return response
    },
    async put(path, body) {
      calls.push({ method: 'PUT', path, body })
      const response = responses.shift()
      if (response instanceof Error) throw response
      return response
    },
  }
  return { service: createGiftProgressService(client), calls }
}

describe('gift progress API service', () => {
  it("loads the caller's progress and maps backend status values", async () => {
    const backendStatuses = ['planning', 'purchased', 'wrapped', 'ready_to_give']
    const expectedStatuses = ['not-started', 'purchased', 'packed', 'delivered']

    for (let index = 0; index < backendStatuses.length; index += 1) {
      const { service, calls } = createService([{
        draw_version_id: 7,
        status: backendStatuses[index],
      }])

      assert.deepEqual(await service.getOwnGiftProgress(12), {
        drawVersion: 7,
        status: expectedStatuses[index],
        updatedAt: null,
      })
      assert.deepEqual(calls, [{
        method: 'GET',
        path: '/groups/12/assignment/progress',
      }])
    }
  })

  it('sends the active draw version and mapped status when updating progress', async () => {
    const { service, calls } = createService([{
      draw_version_id: 7,
      status: 'wrapped',
    }])

    assert.deepEqual(
      await service.updateOwnGiftProgress(12, 'packed', 7),
      { drawVersion: 7, status: 'packed', updatedAt: null },
    )
    assert.deepEqual(calls, [{
      method: 'PUT',
      path: '/groups/12/assignment/progress',
      body: { draw_version_id: 7, status: 'wrapped' },
    }])
  })

  it('maps aggregate fields without exposing individual progress records', async () => {
    const { service, calls } = createService([{
      draw_version_id: 7,
      total_assignments: 4,
      planning: 1,
      purchased: 1,
      wrapped: 1,
      ready_to_give: 1,
    }])

    assert.deepEqual(await service.getGiftProgressSummary(12), {
      totalGifts: 4,
      notStarted: 1,
      purchased: 1,
      packed: 1,
      delivered: 1,
    })
    assert.deepEqual(calls, [{
      method: 'GET',
      path: '/groups/12/gift-progress/summary',
    }])
  })

  it('rejects invalid IDs, statuses, and malformed API responses', async () => {
    const { service, calls } = createService([{
      draw_version_id: 7,
      status: 'unknown',
    }])

    await assert.rejects(service.getOwnGiftProgress('bad'), /Invalid exchange ID/)
    await assert.rejects(
      service.updateOwnGiftProgress(12, 'shipped', 7),
      /valid gift progress status/,
    )
    await assert.rejects(
      service.updateOwnGiftProgress(12, 'packed', 0),
      /Invalid draw version ID/,
    )
    await assert.rejects(service.getOwnGiftProgress(12), /invalid gift progress/)
    assert.equal(calls.length, 1)

    const malformedSummary = createService([{
      draw_version_id: 7,
      total_assignments: null,
      planning: 0,
      purchased: 0,
      wrapped: 0,
      ready_to_give: 0,
    }])
    await assert.rejects(
      malformedSummary.service.getGiftProgressSummary(12),
      /invalid total gifts count/,
    )
  })

  it('preserves API permission and availability errors', async () => {
    const forbidden = Object.assign(new Error('Organiser only'), { status: 403 })
    const { service } = createService([forbidden])
    await assert.rejects(service.getGiftProgressSummary(12), (error) => {
      assert.equal(error, forbidden)
      assert.equal(error.status, 403)
      return true
    })
  })

  it('keeps the existing frontend status options', () => {
    assert.deepEqual(GIFT_PROGRESS_STATUSES.map(({ value }) => value), [
      'not-started',
      'purchased',
      'packed',
      'delivered',
    ])
  })
})
