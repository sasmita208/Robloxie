import { useNavigate } from 'react-router-dom'
import { useCallback, useEffect, useRef, useState } from 'react'
import ConfirmModal from './ConfirmModal.jsx'
import { AvatarArt } from './Avatar.jsx'
import { Notice } from './UI.jsx'
import { SeasonalIllustration } from './SeasonalIllustrations.jsx'
import {
runBackendDraw,
getMyAssignment,
getPendingDraw,
decidePendingDraw,
getBackendGroup,
disbandBackendGroup,
} from '../services/groups.js'
import { getParticipantWishlist } from '../services/wishlistApi.js'
import { DEFAULT_POLL_INTERVAL_MS, useVisiblePolling } from '../hooks/useVisiblePolling.js'

const WISHLIST_PRIORITIES = {
must_have: 'Must have',
would_love: 'Would love',
nice_to_have: 'Nice to have',
}

function formatPrice(price, currency) {
if (price == null || !Number.isFinite(Number(price))) return null
return new Intl.NumberFormat(undefined, {
style: 'currency',
currency: currency || 'INR',
}).format(Number(price))
}

export default function DrawSection(props) {
const { exchange, isOrganizer } = props
const resetKey = [
exchange.id,
exchange.drawVersion ?? 'unversioned',
exchange.drawStatus,
exchange.currentParticipantId ?? 'unknown-participant',
isOrganizer,
].join(':')

return <DrawSectionContent key={resetKey} {...props} />
}

function DrawSectionContent({ exchange, isOrganizer, onExchangeUpdate }) {
const navigate = useNavigate()
const status = exchange.drawStatus
const isDrawn = status === 'drawn'
const isPending = status === 'pending-approval'
const needsRepair = status === 'redraw-required'

const [assignment, setAssignment] = useState(null)
const [recipientWishlist, setRecipientWishlist] = useState(null)
const [revealedDrawKey, setRevealedDrawKey] = useState(null)
const [revealState, setRevealState] = useState('hidden')
const [pendingDraw, setPendingDraw] = useState(null)
const [loading, setLoading] = useState(isOrganizer && isPending)
const [busy, setBusy] = useState(false)
const [error, setError] = useState('')
const [message, setMessage] = useState('')
const [confirmation, setConfirmation] = useState(null)
const requestGeneration = useRef(0)

const drawKey = `${exchange.id}:${exchange.drawVersion ?? 'unversioned'}`
const hasRevealedAssignment = isDrawn
&& revealedDrawKey === drawKey
&& Boolean(assignment?.recipient)

const refreshRevealedWishlist = useCallback(async () => {
if (!hasRevealedAssignment || revealState !== 'revealed') return

const generation = requestGeneration.current
const currentDrawKey = drawKey
const recipientId = assignment.recipient.id
const wishlist = await getParticipantWishlist(exchange.id, recipientId)

if (
  generation !== requestGeneration.current
  || currentDrawKey !== drawKey
  || revealedDrawKey !== currentDrawKey
) return

setRecipientWishlist((current) => (
  JSON.stringify(current) === JSON.stringify(wishlist) ? current : wishlist
))

}, [
assignment,
drawKey,
exchange.id,
hasRevealedAssignment,
revealState,
revealedDrawKey,
])

useVisiblePolling(
refreshRevealedWishlist,
(pollError) => setError(pollError.message || 'Could not refresh the revealed wishlist.'),
hasRevealedAssignment && revealState === 'revealed',
DEFAULT_POLL_INTERVAL_MS,
)

useEffect(() => {
let active = true
if (!isOrganizer || !isPending) return undefined

getPendingDraw(exchange.id)
  .then((result) => {
    if (active) setPendingDraw(result)
  })
  .catch((err) => {
    if (active) setError(err.message || 'Could not load draw information.')
  })
  .finally(() => {
    if (active) setLoading(false)
  })

return () => {
  active = false
}

}, [exchange.id, isOrganizer, isPending])

useEffect(() => () => {
requestGeneration.current += 1
}, [])

async function startDraw() {
setBusy(true)
setError('')
setMessage('')

try {
  await runBackendDraw(exchange.id)
  const updated = await getBackendGroup(exchange.id)
  onExchangeUpdate(updated)
  setMessage('The Secret Santa draw is complete!')
} catch (err) {
  setError(err.message || 'Could not start the draw.')
} finally {
  setBusy(false)
}

}

async function decideDraw(decision) {
if (!pendingDraw?.draw_version_id) return

const label = decision === 'approve' ? 'approve' : 'reject'
setBusy(true)
setError('')
setMessage('')

try {
  await decidePendingDraw(exchange.id, pendingDraw.draw_version_id, decision)

  const updated = await getBackendGroup(exchange.id)
  onExchangeUpdate(updated)

  setMessage(
    decision === 'approve'
      ? 'The new draw has been approved!'
      : 'The candidate draw was rejected.',
  )
} catch (err) {
  setError(err.message || `Could not ${label} the draw.`)
} finally {
  setBusy(false)
}

}

function requestDisbandConfirmation() {
setConfirmation({
action: 'disband',
title: 'Disband this exchange?',
description: 'This will archive the exchange, cancel its active Secret Santa draw and revoke its invitation code. All remaining participants will be notified. This cannot be undone.',
confirmLabel: 'Disband exchange',
})
}

async function disbandExchange() {
setBusy(true)
setError('')
setMessage('')

try {
  await disbandBackendGroup(exchange.id)
  navigate('/dashboard')
} catch (err) {
  setError(err.message || 'Could not disband the exchange.')
  setBusy(false)
}

}

function requestDrawConfirmation() {
setConfirmation({
action: 'draw',
title: 'Ready to draw names?',
description: 'This will assign each participant a private Secret Santa recipient.',
confirmLabel: 'Start the draw',
})
}

function requestDecisionConfirmation(decision) {
const approving = decision === 'approve'
setConfirmation({
action: decision,
title: approving ? 'Approve this replacement draw?' : 'Reject this replacement draw?',
description: approving
? 'Approving releases the new private assignments to participants.'
: 'Rejecting discards this candidate draw without changing the active assignments.',
confirmLabel: approving ? 'Approve draw' : 'Reject draw',
})
}

function confirmSelectedAction() {
const action = confirmation?.action
setConfirmation(null)

if (action === 'draw') void startDraw()
if (action === 'approve' || action === 'reject') void decideDraw(action)
if (action === 'disband') void disbandExchange()

}

async function revealAssignment() {
if (!isDrawn || revealState === 'loading') return

const generation = requestGeneration.current
const currentDrawKey = drawKey
setAssignment(null)
setRecipientWishlist(null)
setRevealedDrawKey(null)
setRevealState('loading')
setError('')

try {
  const result = await getMyAssignment(exchange.id)
  if (generation !== requestGeneration.current) return
  if (!result?.recipient?.name || result.recipient.id == null) {
    throw new Error('Your assignment response was incomplete.')
  }

  const wishlist = await getParticipantWishlist(exchange.id, result.recipient.id)
  if (generation !== requestGeneration.current) return

  setAssignment(result)
  setRecipientWishlist(wishlist)
  setRevealedDrawKey(currentDrawKey)
  setRevealState('revealed')
} catch (err) {
  if (generation !== requestGeneration.current) return
  setAssignment(null)
  setRecipientWishlist(null)
  setRevealedDrawKey(null)
  setRevealState('hidden')
  setError(err.message || 'Could not load your private assignment.')
}

}

function hideAssignment() {
requestGeneration.current += 1
setAssignment(null)
setRecipientWishlist(null)
setRevealedDrawKey(null)
setRevealState('hidden')
}

const recipientProfile = hasRevealedAssignment
? exchange.participants?.find(
(participant) => String(participant.id) === String(assignment.recipient.id),
)
: null

return (
<section className="content-panel" id="draw">
<div className="draw-panel-heading">
<div>
<span className="eyebrow">SECRET SANTA</span>
<h2>The gift draw</h2>
</div>
<SeasonalIllustration motif="ornament" className="draw-header-art" />
</div>

  {loading && <p className="muted-copy">Loading draw details…</p>}
  {error && <Notice tone="error">{error}</Notice>}
  {message && <Notice tone="success">{message}</Notice>}

  {!loading && !isDrawn && !isPending && !needsRepair && (
    <>
      <p className="muted-copy">
        Your gift circle is getting ready! Once everyone’s restrictions
        are finalised, the organiser can start the Secret Santa draw.
      </p>

      <div className="draw-status draw-status-not-drawn">
        <span className="draw-status-dot" />
        Not drawn yet
      </div>

      {isOrganizer ? (
        exchange.restrictionsFinalized ? (
          <button
            className="button button-primary"
            type="button"
            onClick={requestDrawConfirmation}
            disabled={busy || exchange.participants.length < 2}
          >
            {busy ? 'Drawing names…' : 'Draw Secret Santa names'}
          </button>
        ) : (
          <Notice tone="info">
            Finalise participant restrictions before starting the draw.
          </Notice>
        )
      ) : (
        <Notice tone="info">
          Waiting for the organiser to finalise restrictions and start the draw.
        </Notice>
      )}
    </>
  )}

  {!loading && needsRepair && (
    <>
      <div className="draw-status draw-status-redraw-required">
        <span className="draw-status-dot" />
        Draw needs repair
      </div>

      <Notice tone="info">
        The previous draw is unavailable. The organiser must decide whether
        to prepare a fresh draw or disband this exchange.
      </Notice>

      {isOrganizer && (
        <div className="draw-actions">
          {exchange.restrictionsFinalized && (
            <button
              className="button button-primary"
              type="button"
              onClick={requestDrawConfirmation}
              disabled={busy}
            >
              {busy ? 'Preparing draw…' : 'Prepare fresh draw'}
            </button>
          )}

          <button
            className="button button-secondary"
            type="button"
            onClick={requestDisbandConfirmation}
            disabled={busy}
          >
            Disband exchange
          </button>
        </div>
      )}

      {!isOrganizer && (
        <Notice tone="info">
          The organiser will decide whether to prepare a fresh draw or disband this exchange.
        </Notice>
      )}
    </>
  )}

  {!loading && isPending && (
    <>
      <div className="draw-status draw-status-pending">
        <span className="draw-status-dot" />
        Awaiting organiser approval
      </div>

      <p className="muted-copy">
        A replacement draw has been prepared. Assignments remain private
        and unavailable until the organiser approves it.
      </p>

      {isOrganizer && pendingDraw && (
        <>
          <p className="muted-copy">
            Participants: {pendingDraw.participant_count}
          </p>

          <div className="draw-actions">
            <button
              className="button button-primary"
              type="button"
              onClick={() => requestDecisionConfirmation('approve')}
              disabled={busy}
            >
              Approve replacement draw
            </button>

            <button
              className="button button-secondary"
              type="button"
              onClick={requestDisbandConfirmation}
              disabled={busy}
            >
              Disband exchange
            </button>
          </div>
        </>
      )}

      {!isOrganizer && (
        <Notice tone="info">
          The organiser is reviewing the new draw.
        </Notice>
      )}
    </>
  )}

  {!loading && isDrawn && (
    <>
      <div className="draw-status draw-status-drawn">
        <span className="draw-status-dot" />
        Draw complete
      </div>

      <section
        className={`assignment-reveal ${hasRevealedAssignment ? 'assignment-revealed' : ''}`}
        aria-label="Your private Secret Santa assignment"
      >
        <div className="assignment-decoration" aria-hidden="true">
          <span>✦</span>
          <i>✳</i>
          <span>✦</span>
        </div>
        <span className="eyebrow">A LITTLE SECRET, JUST FOR YOU</span>

        {hasRevealedAssignment ? (
          <div className="assignment-recipient" aria-live="polite">
            <p>Your Secret Santa recipient is</p>
            <AvatarArt
              type={recipientProfile?.avatarFallback || recipientProfile?.avatar || 'tree'}
              photo={recipientProfile?.avatarUrl}
              className="assignment-avatar"
            />
            <h3>{assignment.recipient.name}</h3>
            <p className="assignment-whisper">
              Keep the surprise under wraps until the big reveal.
            </p>

            <div className="recipient-wishlist">
              <h4>A wishlist full of possibilities</h4>
              {recipientWishlist?.items?.length ? (
                <ul className="recipient-wishlist-list">
                  {recipientWishlist.items.map((item) => (
                    <li key={item.id ?? item.name}>
                      <div className="recipient-wishlist-item-heading">
                        <strong>{item.name}</strong>
                        {item.priority && (
                          <span>
                            {WISHLIST_PRIORITIES[item.priority]
                              || item.priority.replaceAll('_', ' ')}
                          </span>
                        )}
                      </div>
                      {item.description && <p>{item.description}</p>}
                      {item.estimatedPrice != null && (
                        <p>{formatPrice(item.estimatedPrice, exchange.currency)}</p>
                      )}
                      {item.notes && <p className="recipient-wishlist-notes">{item.notes}</p>}
                      {item.productUrl && (
                        <a href={item.productUrl} target="_blank" rel="noopener noreferrer">
                          View gift suggestion
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="recipient-wishlist-empty">
                  No gift suggestions have been added yet.
                </p>
              )}
              {recipientWishlist?.legacyDetails && (
                <p className="recipient-wishlist-legacy">
                  {recipientWishlist.legacyDetails}
                </p>
              )}
            </div>

            {assignment.budget != null && (
              <p className="muted-copy">Budget: {assignment.budget}</p>
            )}
            <button
              type="button"
              className="button button-secondary assignment-toggle"
              aria-expanded="true"
              onClick={hideAssignment}
            >
              Hide my match
            </button>
          </div>
        ) : (
          <div className="assignment-hidden" aria-live="polite">
            <h3>Your draw is ready</h3>
            <p>Open your gift to see who you’ll be making merry for.</p>
            <button
              type="button"
              className="button button-primary assignment-toggle assignment-gift-button"
              aria-expanded="false"
              onClick={revealAssignment}
              disabled={revealState === 'loading'}
            >
              <SeasonalIllustration motif="gift" className="assignment-gift-art" />
              <span>{revealState === 'loading' ? 'Unwrapping your gift…' : 'Reveal my recipient'}</span>
            </button>
          </div>
        )}
      </section>
    </>
  )}

  <ConfirmModal
    open={Boolean(confirmation)}
    title={confirmation?.title || ''}
    description={confirmation?.description || ''}
    confirmLabel={confirmation?.confirmLabel || 'Confirm'}
    onConfirm={confirmSelectedAction}
    onClose={() => setConfirmation(null)}
  />
</section>

)
}