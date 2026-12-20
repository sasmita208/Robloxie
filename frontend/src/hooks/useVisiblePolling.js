import { useEffect, useRef } from 'react'

export const DEFAULT_POLL_INTERVAL_MS = 30_000

export function startVisiblePolling({
  callback,
  onError,
  intervalMs = DEFAULT_POLL_INTERVAL_MS,
  documentRef = globalThis.document,
  timers = globalThis,
}) {
  if (typeof callback !== 'function' || typeof onError !== 'function') {
    throw new TypeError('Polling callbacks must be functions.')
  }
  if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0) {
    throw new TypeError('The polling interval must be a positive integer.')
  }

  let active = true
  let running = false
  let timeoutId = null

  function clearScheduledPoll() {
    if (timeoutId !== null) {
      timers.clearTimeout(timeoutId)
      timeoutId = null
    }
  }

  function schedulePoll() {
    if (!active || documentRef.visibilityState !== 'visible') return
    clearScheduledPoll()
    timeoutId = timers.setTimeout(() => {
      timeoutId = null
      void poll()
    }, intervalMs)
  }

  async function poll() {
    if (!active || running || documentRef.visibilityState !== 'visible') return

    clearScheduledPoll()
    running = true
    try {
      await callback()
    } catch (error) {
      onError(error)
    } finally {
      running = false
      schedulePoll()
    }
  }

  function handleVisibilityChange() {
    if (documentRef.visibilityState === 'visible') {
      clearScheduledPoll()
      void poll()
    } else {
      clearScheduledPoll()
    }
  }

  documentRef.addEventListener('visibilitychange', handleVisibilityChange)
  schedulePoll()

  return () => {
    active = false
    clearScheduledPoll()
    documentRef.removeEventListener('visibilitychange', handleVisibilityChange)
  }
}

export function useVisiblePolling(
  callback,
  onError,
  enabled = true,
  intervalMs = DEFAULT_POLL_INTERVAL_MS,
) {
  const callbackRef = useRef(callback)
  const errorCallbackRef = useRef(onError)

  useEffect(() => {
    callbackRef.current = callback
    errorCallbackRef.current = onError
  }, [callback, onError])

  useEffect(() => {
    if (!enabled) return undefined

    return startVisiblePolling({
      callback: () => callbackRef.current(),
      onError: (error) => errorCallbackRef.current(error),
      intervalMs,
    })
  }, [enabled, intervalMs])
}
