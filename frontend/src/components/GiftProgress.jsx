import { useEffect, useState } from 'react'
import { getGiftProgressSummary, getOwnGiftProgress, GIFT_PROGRESS_STATUSES, GIFT_PROGRESS_UPDATED_EVENT, updateOwnGiftProgress } from '../services/giftProgress.js'
import { Notice } from './UI.jsx'
import './GiftProgress.css'

function updatedAtText(value) {
  if (!value) return 'Not updated yet'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Not updated yet' : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
}

function OrganizerSummary({ summary }) {
  const totals = [
    ['totalGifts', 'Total gifts'],
    ['notStarted', 'Not started'],
    ['purchased', 'Purchased'],
    ['packed', 'Packed'],
    ['delivered', 'Delivered'],
  ]

  return <section className="gift-progress-summary" aria-label="Aggregate gift progress">
    <span className="eyebrow">ORGANISER VIEW</span>
    <h3>Gift progress totals</h3>
    <div className="gift-progress-counts">{totals.map(([key, label]) => <div className="gift-progress-count" key={key}>
      <strong>{summary[key]}</strong><span>{label}</span>
    </div>)}</div>
  </section>
}

export default function GiftProgress({ exchangeId, isOrganizer }) {
  const [progress, setProgress] = useState(() => getOwnGiftProgress(exchangeId))
  const [summary, setSummary] = useState(() => isOrganizer ? getGiftProgressSummary(exchangeId) : null)
  const [error, setError] = useState('')

  useEffect(() => {
    function refreshProgress() {
      try {
        setProgress(getOwnGiftProgress(exchangeId))
        if (isOrganizer) setSummary(getGiftProgressSummary(exchangeId))
        setError('')
      } catch (refreshError) {
        setError(refreshError.message)
      }
    }

    function handleStorage(event) {
      if (event.key === 'robloxie.giftProgress' || event.key === null) refreshProgress()
    }

    window.addEventListener('storage', handleStorage)
    window.addEventListener(GIFT_PROGRESS_UPDATED_EVENT, refreshProgress)
    return () => {
      window.removeEventListener('storage', handleStorage)
      window.removeEventListener(GIFT_PROGRESS_UPDATED_EVENT, refreshProgress)
    }
  }, [exchangeId, isOrganizer])

  function changeStatus(event) {
    try {
      const updated = updateOwnGiftProgress(exchangeId, event.currentTarget.value)
      setProgress(updated)
      if (isOrganizer) setSummary(getGiftProgressSummary(exchangeId))
      setError('')
    } catch (updateError) {
      setError(updateError.message)
      setProgress(getOwnGiftProgress(exchangeId))
    }
  }

  return <>
    <section className="gift-progress-section" aria-labelledby="gift-progress-heading">
      <span className="eyebrow">YOUR SECRET SANTA GIFT</span>
      <h3 id="gift-progress-heading">Gift progress</h3>
      {progress ? <>
        <p className="gift-progress-description">Keep track of your gift without revealing your recipient.</p>
        <label className="field gift-progress-field"><span>Your gift progress</span>
          <select aria-label="Your gift progress" value={progress.status} onChange={changeStatus}>
            {GIFT_PROGRESS_STATUSES.map(({ value, label }) => <option value={value} key={value}>{label}</option>)}
          </select>
        </label>
        <p className="gift-progress-updated"><span>Last updated</span>{progress.updatedAt ? <time dateTime={progress.updatedAt}>{updatedAtText(progress.updatedAt)}</time> : <span>{updatedAtText(progress.updatedAt)}</span>}</p>
      </> : <div className="gift-progress-empty" role="status">
        <strong>Progress is not available yet</strong>
        <p>A valid active draw is needed before you can track your gift.</p>
      </div>}
      {error && <Notice tone="error">{error}</Notice>}
    </section>
    {isOrganizer && summary && <OrganizerSummary summary={summary} />}
  </>
}
