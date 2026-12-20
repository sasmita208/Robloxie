import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { startVisiblePolling } from './useVisiblePolling.js'

function pollingEnvironment() {
  const listeners = new Set()
  const scheduled = new Map()
  let nextTimerId = 0

  return {
    documentRef: {
      visibilityState: 'visible',
      addEventListener(type, listener) {
        if (type === 'visibilitychange') listeners.add(listener)
      },
      removeEventListener(type, listener) {
        if (type === 'visibilitychange') listeners.delete(listener)
      },
      dispatchVisibilityChange() {
        for (const listener of listeners) listener()
      },
      get listenerCount() {
        return listeners.size
      },
    },
    timers: {
      setTimeout(callback, delay) {
        const id = ++nextTimerId
        scheduled.set(id, { callback, delay })
        return id
      },
      clearTimeout(id) {
        scheduled.delete(id)
      },
      fireNext() {
        const [id, timer] = scheduled.entries().next().value || []
        if (!timer) return false
        scheduled.delete(id)
        timer.callback()
        return true
      },
      get pendingCount() {
        return scheduled.size
      },
      get nextDelay() {
        return scheduled.values().next().value?.delay
      },
    },
  }
}

describe('visible polling', () => {
  it('schedules lightweight polling without an immediate duplicate request', () => {
    const { documentRef, timers } = pollingEnvironment()
    let calls = 0
    const stop = startVisiblePolling({
      callback: () => { calls += 1 },
      onError: (error) => { throw error },
      intervalMs: 30_000,
      documentRef,
      timers,
    })

    assert.equal(calls, 0)
    assert.equal(timers.pendingCount, 1)
    assert.equal(timers.nextDelay, 30_000)
    timers.fireNext()
    assert.equal(calls, 1)
    stop()
    assert.equal(timers.pendingCount, 0)
    assert.equal(documentRef.listenerCount, 0)
  })

  it('does not overlap requests and refreshes immediately when the tab becomes visible', async () => {
    const { documentRef, timers } = pollingEnvironment()
    let finishRequest
    let calls = 0
    const stop = startVisiblePolling({
      callback: () => {
        calls += 1
        return new Promise((resolve) => { finishRequest = resolve })
      },
      onError: (error) => { throw error },
      intervalMs: 30_000,
      documentRef,
      timers,
    })

    timers.fireNext()
    documentRef.dispatchVisibilityChange()
    assert.equal(calls, 1)
    assert.equal(timers.pendingCount, 0)

    finishRequest()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(timers.pendingCount, 1)

    timers.fireNext()
    assert.equal(calls, 2)
    stop()
    finishRequest()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(timers.pendingCount, 0)
  })

  it('pauses while hidden and removes timers and listeners on cleanup', async () => {
    const { documentRef, timers } = pollingEnvironment()
    let calls = 0
    const stop = startVisiblePolling({
      callback: () => { calls += 1 },
      onError: (error) => { throw error },
      intervalMs: 30_000,
      documentRef,
      timers,
    })

    documentRef.visibilityState = 'hidden'
    documentRef.dispatchVisibilityChange()
    assert.equal(timers.pendingCount, 0)
    assert.equal(calls, 0)

    documentRef.visibilityState = 'visible'
    documentRef.dispatchVisibilityChange()
    assert.equal(calls, 1)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(timers.pendingCount, 1)

    stop()
    assert.equal(timers.pendingCount, 0)
    assert.equal(documentRef.listenerCount, 0)
    documentRef.dispatchVisibilityChange()
    assert.equal(calls, 1)
  })
})
