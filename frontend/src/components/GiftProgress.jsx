import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getGiftProgressSummary,
  getOwnGiftProgress,
  GIFT_PROGRESS_STATUSES,
  updateOwnGiftProgress,
} from '../services/giftProgress.js'
import { Notice } from './UI.jsx'
import { DEFAULT_POLL_INTERVAL_MS, useVisiblePolling } from '../hooks/useVisiblePolling.js'
import './GiftProgress.css'

const SUMMARY_UNAVAILABLE = 'Gift progress totals are unavailable until there is an approved draw.'

function updatedAtText(value, status) {
  if (!value) return status === 'not-started' ? 'Not updated yet' : 'Update time unavailable'

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Update time unavailable'

  return date.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

function OrganizerSummary({ summary, loading, error }) {
  const totals = [
    ['totalGifts', 'Total gifts'],
    ['notStarted', 'Not started'],
    ['purchased', 'Purchased'],
    ['packed', 'Packed'],
    ['delivered', 'Delivered'],
  ]

  return (
    <section className="gift-progress-summary" aria-label="Aggregate gift progress">
      <span className="eyebrow">ORGANISER VIEW</span>
      <h3>Gift progress totals</h3>
      {loading ? (
        <p className="muted-copy" role="status">Loading gift progress totals…</p>
      ) : error ? (
        <Notice tone="error">{error}</Notice>
      ) : summary && (
        <div className="gift-progress-counts">
          {totals.map(([key, label]) => (
            <div className="gift-progress-count" key={key}>
              <strong>{summary[key]}</strong>
              <span>{label}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

export default function GiftProgress({
  exchangeId,
  isOrganizer,
  drawStatus,
  drawVersion,
  viewerKey,
}) {
  const requestKey = JSON.stringify([
    exchangeId,
    isOrganizer,
    drawStatus,
    drawVersion,
    viewerKey,
  ])
  const hasActiveDraw = drawStatus === 'drawn' && Boolean(drawVersion)
  const mountedRef = useRef(false)
  const latestRequestKeyRef = useRef(requestKey)
  const refreshRequestRef = useRef(null)
  const requestRevisionRef = useRef(0)
  const [progressResult, setProgressResult] = useState({
    key: null,
    progress: null,
    error: '',
  })
  const [summaryResult, setSummaryResult] = useState({
    key: null,
    summary: null,
    error: '',
  })
  const [saving, setSaving] = useState(false)
  const [refreshingSummary, setRefreshingSummary] = useState(false)

  const currentProgress = progressResult.key === requestKey
    ? progressResult.progress
    : null
  const progressError = progressResult.key === requestKey
    ? progressResult.error
    : ''
  const summary = summaryResult.key === requestKey
    ? summaryResult.summary
    : null
  const summaryError = summaryResult.key === requestKey
    ? summaryResult.error
    : ''
  const progressLoading = hasActiveDraw && progressResult.key !== requestKey
  const summaryLoading = hasActiveDraw
    && isOrganizer
    && summaryResult.key !== requestKey
  const shownSummaryLoading = summaryLoading || refreshingSummary

  useEffect(() => {
    latestRequestKeyRef.current = requestKey
  }, [requestKey])

  const refreshProgressData = useCallback(async () => {
    if (!hasActiveDraw) return
    if (refreshRequestRef.current?.key === requestKey) {
      return refreshRequestRef.current.promise
    }

    const revision = requestRevisionRef.current
    const progressRequest = getOwnGiftProgress(exchangeId)
      .then((progress) => ({ progress, error: '' }))
      .catch((error) => ({
        progress: null,
        error: error?.status === 409
          ? ''
          : error.message || 'Could not load your gift progress.',
      }))
    const summaryRequest = isOrganizer
      ? getGiftProgressSummary(exchangeId)
        .then((summary) => ({ summary, error: '' }))
        .catch((error) => ({
          summary: null,
          error: error?.status === 409
            ? SUMMARY_UNAVAILABLE
            : error.message || 'Could not load gift progress totals.',
        }))
      : Promise.resolve(null)

    const promise = Promise.all([progressRequest, summaryRequest])
      .then(([progressResultValue, summaryResultValue]) => {
        if (
          !mountedRef.current
          || latestRequestKeyRef.current !== requestKey
          || requestRevisionRef.current !== revision
        ) return

        const nextProgressResult = { key: requestKey, ...progressResultValue }
        setProgressResult((current) => (
          JSON.stringify(current) === JSON.stringify(nextProgressResult)
            ? current
            : nextProgressResult
        ))
        if (summaryResultValue) {
          const nextSummaryResult = { key: requestKey, ...summaryResultValue }
          setSummaryResult((current) => (
            JSON.stringify(current) === JSON.stringify(nextSummaryResult)
              ? current
              : nextSummaryResult
          ))
        }
      })
      .finally(() => {
        if (refreshRequestRef.current?.promise === promise) {
          refreshRequestRef.current = null
        }
      })

    refreshRequestRef.current = { key: requestKey, promise }
    return promise
  }, [exchangeId, hasActiveDraw, isOrganizer, requestKey])

  useEffect(() => {
    mountedRef.current = true
    void refreshProgressData()
    return () => {
      mountedRef.current = false
    }
  }, [refreshProgressData])

  useVisiblePolling(
    refreshProgressData,
    (error) => {
      if (mountedRef.current && latestRequestKeyRef.current === requestKey) {
        const nextProgressResult = {
          key: requestKey,
          progress: null,
          error: error.message || 'Could not refresh gift progress.',
        }
        setProgressResult((current) => (
          JSON.stringify(current) === JSON.stringify(nextProgressResult)
            ? current
            : nextProgressResult
        ))
      }
    },
    hasActiveDraw,
    DEFAULT_POLL_INTERVAL_MS,
  )

  async function changeStatus(event) {
    const status = event.currentTarget.value
    if (!currentProgress) return

    setSaving(true)

    try {
      const updated = await updateOwnGiftProgress(
        exchangeId,
        status,
        currentProgress.drawVersion,
      )
      requestRevisionRef.current += 1
      setProgressResult({ key: requestKey, progress: updated, error: '' })

      if (isOrganizer) {
        setRefreshingSummary(true)
        try {
          const updatedSummary = await getGiftProgressSummary(exchangeId)
          if (latestRequestKeyRef.current === requestKey) {
            setSummaryResult({ key: requestKey, summary: updatedSummary, error: '' })
          }
        } catch (error) {
          if (latestRequestKeyRef.current === requestKey) {
            setSummaryResult({
              key: requestKey,
              summary: null,
              error: error?.status === 409
                ? SUMMARY_UNAVAILABLE
                : error.message || 'Could not refresh gift progress totals.',
            })
          }
        } finally {
          setRefreshingSummary(false)
        }
      }
    } catch (error) {
      if (latestRequestKeyRef.current === requestKey) {
        setProgressResult((current) => ({
          ...current,
          key: requestKey,
          error: error.message || 'Could not update your gift progress.',
        }))
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <section className="gift-progress-section" aria-labelledby="gift-progress-heading">
        <span className="eyebrow">YOUR SECRET SANTA GIFT</span>
        <h3 id="gift-progress-heading">Gift progress</h3>
        {progressLoading ? (
          <p className="muted-copy" role="status">Loading your gift progress…</p>
        ) : currentProgress ? (
          <>
            <p className="gift-progress-description">
              Keep track of your gift without revealing your recipient.
            </p>
            <label className="field gift-progress-field">
              <span>Your gift progress</span>
              <select
                aria-label="Your gift progress"
                value={currentProgress.status}
                onChange={changeStatus}
                disabled={saving}
              >
                {GIFT_PROGRESS_STATUSES.map(({ value, label }) => (
                  <option value={value} key={value}>{label}</option>
                ))}
              </select>
            </label>
            <p className="gift-progress-updated">
              <span>Last updated</span>
              <span>{updatedAtText(currentProgress.updatedAt, currentProgress.status)}</span>
            </p>
          </>
        ) : !progressError && (
          <div className="gift-progress-empty" role="status">
            <strong>Progress is not available yet</strong>
            <p>A valid active draw is needed before you can track your gift.</p>
          </div>
        )}
        {progressError && <Notice tone="error">{progressError}</Notice>}
      </section>
      {isOrganizer && drawStatus === 'drawn' && (
        <OrganizerSummary
          summary={summary}
          loading={shownSummaryLoading}
          error={summaryError}
        />
      )}
    </>
  )
}
