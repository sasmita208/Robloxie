
import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { SeasonalIllustration, SeasonalNote } from '../components/SeasonalIllustrations.jsx'
import WishlistSection from '../components/WishlistSection.jsx'
import RestrictionSection from '../components/RestrictionSection.jsx'
import DrawSection from '../components/DrawSection.jsx'
import { useAuth } from '../context/useAuth.js'
import { getBackendGroup } from '../services/groups.js'
import { money } from '../utils/format.js'

export default function ExchangeOverview() {
  const { id } = useParams()
  const { user } = useAuth()

  const [exchange, setExchange] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const refreshExchange = useCallback(async () => {
    const result = await getBackendGroup(id)
    setExchange(result)
    return result
  }, [id])

  useEffect(() => {
    let active = true

    async function loadExchange() {
      setLoading(true)
      setError('')

      try {
        const result = await getBackendGroup(id)
        if (active) setExchange(result)
      } catch (err) {
        if (active) setError(err.message || 'Could not load this exchange.')
      } finally {
        if (active) setLoading(false)
      }
    }

    loadExchange()

    return () => {
      active = false
    }
  }, [id])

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

        {isOrganizer && (
          <span className="organizer-badge">✦ You’re organising</span>
        )}
      </div>

      <SeasonalNote motif="holly" className="overview-seasonal-note">
        A thoughtful wishlist and a little discretion make the surprise lovely.
      </SeasonalNote>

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

      <div className="overview-grid lower-overview">
        <WishlistSection
          exchangeId={exchange.id}
          participants={participants}
          currentUserId={exchange.currentParticipantId}
          currency={exchange.currency}
          budget={exchange.budget}
        />

        <RestrictionSection
          exchange={exchange}
          user={user}
          onChange={refreshExchange}
        />
      </div>
    </>
  )
}
