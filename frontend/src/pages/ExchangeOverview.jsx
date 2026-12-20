
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { SeasonalIllustration, SeasonalNote } from '../components/SeasonalIllustrations.jsx'
import WishlistSection from '../components/WishlistSection.jsx'
import RestrictionSection from '../components/RestrictionSection.jsx'
import DrawSection from '../components/DrawSection.jsx'
import GiftProgress from '../components/GiftProgress.jsx'
import { useAuth } from '../context/useAuth.js'
import { Notice } from '../components/UI.jsx'
import ConfirmModal from '../components/ConfirmModal.jsx'
import {
  getBackendGroup,
  withdrawFromBackendGroup,
} from '../services/groups.js'
import {
  DEFAULT_POLL_INTERVAL_MS,
  useVisiblePolling,
} from '../hooks/useVisiblePolling.js'
import { money } from '../utils/format.js'

export default function ExchangeOverview() {
  const { id } = useParams()
  const { user } = useAuth()
  const navigate = useNavigate()

  const [leaveModal, setLeaveModal] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [leaveError, setLeaveError] = useState('')

  const [exchange, setExchange] = useState(null)
  const [loadResult, setLoadResult] = useState({ id: null, error: '' })
  const [syncError, setSyncError] = useState('')
  const exchangeRequestRef = useRef(null)
  const exchangeRequestGenerationRef = useRef(0)
  const latestExchangeIdRef = useRef(id)
  const mountedRef = useRef(false)
  const loading = loadResult.id !== id
  const error = loadResult.id === id ? loadResult.error : ''

  useEffect(() => {
    latestExchangeIdRef.current = id
  }, [id])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const refreshExchange = useCallback(async (force = false) => {
    if (!force && exchangeRequestRef.current?.id === id) {
      return exchangeRequestRef.current.promise
    }

    const generation = exchangeRequestGenerationRef.current + 1
    exchangeRequestGenerationRef.current = generation
    const request = getBackendGroup(id)
      .then((result) => {
        if (
          mountedRef.current
          && latestExchangeIdRef.current === id
          && exchangeRequestGenerationRef.current === generation
        ) {
          setExchange((current) => (
            JSON.stringify(current) === JSON.stringify(result) ? current : result
          ))
          setSyncError('')
        }
        return result
      })
      .catch((requestError) => {
        if (
          mountedRef.current
          && latestExchangeIdRef.current === id
          && exchangeRequestGenerationRef.current === generation
        ) {
          setSyncError(requestError.message || 'Could not refresh exchange details.')
        }
        throw requestError
      })
      .finally(() => {
        if (exchangeRequestRef.current?.promise === request) {
          exchangeRequestRef.current = null
        }
      })

    exchangeRequestRef.current = { id, promise: request }
    return request
  }, [id])

  const refreshExchangeAfterRestrictionChange = useCallback(
    () => refreshExchange(true),
    [refreshExchange],
  )

  useEffect(() => {
    let active = true
    refreshExchange()
      .then(() => {
        if (active) setLoadResult({ id, error: '' })
      })
      .catch((requestError) => {
        if (active) {
          setLoadResult({
            id,
            error: requestError.message || 'Could not load this exchange.',
          })
        }
      })

    return () => {
      active = false
    }
  }, [id, refreshExchange])

  useVisiblePolling(
    refreshExchange,
    (pollError) => setSyncError(pollError.message || 'Could not refresh exchange details.'),
    Boolean(exchange) && !loading,
    DEFAULT_POLL_INTERVAL_MS,
  )

  async function confirmLeaveExchange() {
    setLeaving(true)
    setLeaveError('')

    try {
      await withdrawFromBackendGroup(id)
      navigate('/dashboard')
    } catch (err) {
      setLeaveError(err.message || 'Could not leave this exchange.')
      setLeaveModal(false)
    } finally {
      setLeaving(false)
    }
  }

  if (loading) {
    return (
      <div className="empty-state seasonal-empty-state">
        <SeasonalIllustration motif="pine" className="exchange-empty-illustration" />
        <h3>Opening your gift circle…</h3>
        <p>Just a moment while we fetch your exchange.</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="empty-state seasonal-empty-state">
        <SeasonalIllustration motif="bell" className="exchange-empty-illustration" />
        <h3>Couldn't load this exchange</h3>
        <p>{error}</p>
        <Link className="button button-primary" to="/dashboard">
          Back to Dashboard
        </Link>
      </div>
    )
  }

  if (!exchange) return null

  const isOrganizer = exchange.organizerId === user.id
  const participants = exchange.participants || []

  const exchangeDate = exchange.date
    ? new Date(`${exchange.date}T12:00:00`).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : 'Not set'

  function updateExchange(updated) {
    setExchange(updated)
  }

  return (
    <>
      <Link className="back-link" to="/dashboard">
        ← All my exchanges
      </Link>

      <div className="overview-head">
        <div>
          <span className="eyebrow">
            {isOrganizer ? 'YOUR EXCHANGE · ORGANISER' : 'YOUR EXCHANGE'}
          </span>
          <h1>{exchange.name}</h1>
          <p>
            {exchange.description || 'A little seasonal surprise is in the making.'}
          </p>
        </div>

        <div className="overview-head-actions">
          {isOrganizer && (
            <span className="organizer-badge">✦ You’re organising</span>
          )}

          <button
            type="button"
            className="button button-secondary"
            onClick={() => setLeaveModal(true)}
            disabled={leaving}
          >
            Leave exchange
          </button>
        </div>
      </div>

      {leaveError && (
        <Notice tone="error">{leaveError}</Notice>
      )}

      <SeasonalNote motif="holly" className="overview-seasonal-note">
        A thoughtful wishlist and a little discretion make the surprise lovely.
      </SeasonalNote>

      {syncError && (
        <Notice tone="error">
          Some exchange updates may be delayed. {syncError}
        </Notice>
      )}

      <div className="overview-stats">
        <div>
          <span>GIFT BUDGET</span>
          <strong>{money(exchange.budget, exchange.currency)}</strong>
        </div>

        <div>
          <span>EXCHANGE DATE</span>
          <strong>{exchangeDate}</strong>
        </div>

        <div>
          <span>INVITE CODE</span>
          <strong className="overview-code">
            {isOrganizer ? exchange.inviteCode || 'Unavailable' : 'Organiser only'}
          </strong>
        </div>
      </div>

      <div className="overview-grid">
        <section className="content-panel" id="participants">
          <div className="section-heading">
            <div>
              <span className="eyebrow">YOUR GIVING CIRCLE</span>
              <h2>
                Participants <span className="count-pill">{participants.length}</span>
              </h2>
            </div>
            <SeasonalIllustration motif="pine" className="exchange-section-art" />
          </div>

          <div className="participant-list">
            {participants.map((person) => {
              const isCurrentUser = person.userId === user.id
              const isOwner = person.userId === exchange.organizerId

              return (
                <div className="participant" key={person.id}>
                  <span className="avatar">
                    {(person.name || '?').charAt(0).toUpperCase()}
                  </span>

                  <span>
                    <b>{person.name}</b>
                    <small>
                      {isOwner ? 'Organiser' : 'Participant'}
                      {isCurrentUser ? ' · You' : ''}
                    </small>
                  </span>

                  {isOwner && <span className="participant-star">✦</span>}
                </div>
              )
            })}

            {participants.length === 0 && (
              <p className="muted-copy">No participants yet.</p>
            )}
          </div>
        </section>

        <DrawSection
          exchange={exchange}
          user={user}
          isOrganizer={isOrganizer}
          onExchangeUpdate={updateExchange}
        />
      </div>

      <section className="content-panel activity-panel">
        <div className="section-heading">
          <div>
            <span className="eyebrow">THE GROUP STORY</span>
            <h2>Exchange details</h2>
          </div>
        </div>

        <p className="muted-copy">
          {exchange.description || 'Make this gift exchange a little more special!'}
        </p>

        <p><b>Currency:</b> {exchange.currency}</p>
        <p><b>Time zone:</b> {exchange.time_zone}</p>
        <p><b>Participants:</b> {exchange.participantCount}</p>
      </section>

      <section className="content-panel">
        <GiftProgress
          exchangeId={exchange.id}
          isOrganizer={isOrganizer}
          drawStatus={exchange.drawStatus}
          drawVersion={exchange.drawVersion}
          viewerKey={user.id}
        />
      </section>

      <div className="overview-grid lower-overview">
        <WishlistSection
          key={`wishlist-${exchange.id}:${user.id}`}
          exchangeId={exchange.id}
          participants={participants}
          currentUserId={exchange.currentParticipantId}
          currency={exchange.currency}
          budget={exchange.budget}
        />

        <RestrictionSection
          key={`restrictions-${exchange.id}:${user.id}`}
          exchange={exchange}
          user={user}
          onChange={refreshExchangeAfterRestrictionChange}
        />
      </div>

      <ConfirmModal
        open={leaveModal}
        title="Leave this exchange?"
        description="You'll be removed from this gift circle. If you're the organiser, ownership will automatically transfer to the eligible active participant with the lowest participant ID. If no eligible successor exists, you'll need to transfer ownership manually or disband the exchange. If a draw has already happened, it will be invalidated and a fresh draw may need approval."
        confirmLabel={leaving ? 'Leaving…' : 'Leave exchange'}
        cancelLabel="Stay in exchange"
        onClose={() => {
          if (!leaving) setLeaveModal(false)
        }}
        onConfirm={confirmLeaveExchange}
      />
    </>
  )
}
