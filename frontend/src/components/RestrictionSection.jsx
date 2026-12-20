
import { useCallback, useEffect, useRef, useState } from 'react'
import ConfirmModal from './ConfirmModal.jsx'
import { Button, Notice } from './UI.jsx'
import {
  approveRestrictionRequest,
  cancelRestrictionRequest,
  createRestriction,
  createRestrictionRequest,
  finalizeRestrictions,
  getRestrictionData,
  rejectRestrictionRequest,
  removeRestriction,
} from '../services/restrictions.js'
import { DEFAULT_POLL_INTERVAL_MS, useVisiblePolling } from '../hooks/useVisiblePolling.js'

const directionLabel = (direction) =>
  direction === 'bidirectional'
    ? 'Neither person can be assigned to the other'
    : 'The requester cannot be assigned to the selected person'

function hasApprovedBidirectionalRequest(restriction, requests = []) {
  return requests.some((request) => (
    request.status === 'approved'
    && request.direction === 'bidirectional'
    && (
      (
        String(request.requesterId) === String(restriction.fromParticipantId)
        && String(request.requestedParticipantId) === String(restriction.toParticipantId)
      )
      || (
        String(request.requesterId) === String(restriction.toParticipantId)
        && String(request.requestedParticipantId) === String(restriction.fromParticipantId)
      )
    )
  ))
}

export default function RestrictionSection({ exchange, user, onChange }) {
  const [data, setData] = useState(null)
  const [feedback, setFeedback] = useState(null)
  const [busy, setBusy] = useState(false)
  const [loadedRequestKey, setLoadedRequestKey] = useState(null)
  const [directions, setDirections] = useState({})
  const [removeTarget, setRemoveTarget] = useState(null)
  const mountedRef = useRef(false)
  const exchangeRef = useRef(exchange)
  const refreshRequestRef = useRef(null)
  const refreshGenerationRef = useRef(0)
  const requestKeyRef = useRef(`${exchange.id}:${user.id}`)
  const currentRequestKey = `${exchange.id}:${user.id}`
  const loading = loadedRequestKey !== currentRequestKey

  const currentParticipantId = String(exchange.currentParticipantId || '')

  const others = exchange.participants.filter(
    (person) => String(person.id) !== currentParticipantId
  )

  const ownPendingCount = (data?.requests || []).filter(
    (request) => request.status === 'pending'
  ).length

  useEffect(() => {
    exchangeRef.current = exchange
    requestKeyRef.current = currentRequestKey
  }, [exchange, currentRequestKey])

  const refresh = useCallback(async (force = false) => {
    const requestKey = currentRequestKey
    if (!force && refreshRequestRef.current?.key === requestKey) {
      return refreshRequestRef.current.promise
    }

    const generation = refreshGenerationRef.current + 1
    refreshGenerationRef.current = generation
    const request = getRestrictionData(exchangeRef.current, user.id)
      .then((result) => {
        if (
          mountedRef.current
          && requestKeyRef.current === requestKey
          && refreshGenerationRef.current === generation
        ) {
          setData((current) => (
            JSON.stringify(current) === JSON.stringify(result) ? current : result
          ))
        }
        return result
      })
      .finally(() => {
        if (refreshRequestRef.current?.promise === request) {
          refreshRequestRef.current = null
        }
      })

    refreshRequestRef.current = { key: requestKey, promise: request }
    return request
  }, [currentRequestKey, user.id])

  useEffect(() => {
    let active = true
    mountedRef.current = true

    refresh()
      .catch((error) => {
        if (active) {
          setFeedback({
            tone: 'error',
            message: error.message || 'Could not load restrictions.',
          })
        }
      })
      .finally(() => {
        if (active) setLoadedRequestKey(currentRequestKey)
      })

    return () => {
      active = false
      mountedRef.current = false
    }
  }, [currentRequestKey, refresh])

  const pollRestrictions = useCallback(async () => {
    try {
      await refresh()
    } catch (error) {
      if (mountedRef.current) {
        setFeedback({
          tone: 'error',
          message: error.message || 'Could not refresh restrictions.',
        })
      }
    }
  }, [refresh])

  useVisiblePolling(
    pollRestrictions,
    (error) => {
      if (mountedRef.current) {
        setFeedback({
          tone: 'error',
          message: error.message || 'Could not refresh restrictions.',
        })
      }
    },
    !loading,
    DEFAULT_POLL_INTERVAL_MS,
  )

  async function perform(action, successMessage) {
    if (busy) return false

    setBusy(true)
    setFeedback(null)

    try {
      await action()
      await refresh(true)
      await onChange?.()
      setFeedback({ tone: 'success', message: successMessage })
      return true
    } catch (error) {
      setFeedback({
        tone: 'error',
        message: error.message || 'We could not update restrictions.',
      })
      return false
    } finally {
      setBusy(false)
    }
  }

  async function submitRequest(event) {
    event.preventDefault()

    const formElement = event.currentTarget
    const form = new FormData(formElement)

    const succeeded = await perform(
      () =>
        createRestrictionRequest(
          exchange,
          user.id,
          String(form.get('requestedParticipantId') || ''),
          String(form.get('reason') || '')
        ),
      'Your request has been sent to the organiser.'
    )

    if (succeeded) formElement.reset()
  }

  async function submitManualRestriction(event) {
    event.preventDefault()

    const formElement = event.currentTarget
    const form = new FormData(formElement)

    const succeeded = await perform(
      () =>
        createRestriction(
          exchange,
          user.id,
          String(form.get('fromParticipantId') || ''),
          String(form.get('toParticipantId') || '')
        ),
      'The restriction was added. Finalise restrictions again before the draw.'
    )

    if (succeeded) formElement.reset()
  }

  function approve(request) {
    const direction = directions[request.id] || 'directional'

    perform(
      () =>
        approveRestrictionRequest(
          exchange.id,
          user.id,
          request.id,
          direction
        ),
      'The request was approved. Review and finalise restrictions before the draw.'
    )
  }

  function confirmRemoveRestriction() {
    if (!removeTarget) return

    const coveredByApprovedRequest = hasApprovedBidirectionalRequest(
      removeTarget,
      data?.requests
    )
    perform(
      () =>
        removeRestriction(
          exchange.id,
          user.id,
          removeTarget.id
        ),
      coveredByApprovedRequest
        ? 'The organiser-defined restriction was removed. The approved bidirectional participant request still applies. Finalise restrictions again before the draw.'
        : 'The restriction was removed. Finalise restrictions again before the draw.'
    )

    setRemoveTarget(null)
  }

  const removeTargetHasApprovedRequest = removeTarget
    ? hasApprovedBidirectionalRequest(removeTarget, data?.requests)
    : false

  if (loading) {
    return (
      <section className="content-panel restriction-panel" id="restrictions">
        <div className="section-heading restriction-heading">
          <div>
            <span className="eyebrow">GIVING PREFERENCES</span>
            <h2>Restrictions</h2>
          </div>
        </div>
        <p className="muted-copy">Loading restrictions…</p>
      </section>
    )
  }

  if (!data) {
    return (
      <section className="content-panel restriction-panel" id="restrictions">
        <div className="section-heading restriction-heading">
          <div>
            <span className="eyebrow">GIVING PREFERENCES</span>
            <h2>Restrictions</h2>
          </div>
        </div>
        {feedback && <Notice tone={feedback.tone}>{feedback.message}</Notice>}
        <Button type="button" onClick={refresh}>Try again</Button>
      </section>
    )
  }

  return (
    <section className="content-panel restriction-panel" id="restrictions">
      <div className="section-heading restriction-heading">
        <div>
          <span className="eyebrow">GIVING PREFERENCES</span>
          <h2>Restrictions</h2>
          <p className="muted-copy">
            Requests are private to you and the organiser. Only approved,
            finalised restrictions affect the draw.
          </p>
        </div>

        <span
          className={`restriction-final-state ${
            data.isFinalized ? 'is-finalized' : 'needs-review'
          }`}
          role="status"
        >
          {data.isFinalized ? '✓ Finalised' : 'Needs review'}
        </span>
      </div>

      {feedback && <Notice tone={feedback.tone}>{feedback.message}</Notice>}

      {!data.isFinalized && (
        <p className="restriction-review-note">
          {data.isOrganizer
            ? 'Review the active restrictions, then finalise them before starting the draw.'
            : 'The organiser still needs to review and finalise restrictions before the draw.'}
        </p>
      )}

      {data.isOrganizer ? (
        <>
          <section
            className="restriction-subsection"
            aria-labelledby="restriction-requests-title"
          >
            <div className="restriction-subheading">
              <div>
                <h3 id="restriction-requests-title">Participant requests</h3>
                <p>
                  Approved participant requests are separate from organiser-defined
                  restrictions and continue to affect the draw.
                </p>
              </div>
              <span className="restriction-count">
                {data.requests.filter((request) => request.status === 'pending').length} pending
              </span>
            </div>

            {data.requests.length ? (
              <div className="restriction-request-list">
                {data.requests.map((request) => (
                  <article className="restriction-request-card" key={request.id}>
                    <div className="restriction-request-copy">
                      <div className="restriction-request-title">
                        <strong>{request.requesterName}</strong>
                        <span>→</span>
                        <strong>{request.requestedParticipantName}</strong>
                      </div>

                      {request.reason && (
                        <p className="restriction-reason">“{request.reason}”</p>
                      )}

                      <small>
                        Submitted {new Date(request.createdAt).toLocaleString()}
                      </small>
                    </div>

                    <span className={`restriction-status restriction-status-${request.status}`}>
                      {request.status}
                    </span>

                    {request.status === 'pending' && (
                      <div className="restriction-request-actions">
                        <label className="field">
                          <span>Approval type</span>
                          <select
                            aria-label={`Approval type for ${request.requesterName}'s request`}
                            value={directions[request.id] || 'directional'}
                            onChange={(event) =>
                              setDirections((current) => ({
                                ...current,
                                [request.id]: event.target.value,
                              }))
                            }
                          >
                            <option value="directional">Directional</option>
                            <option value="bidirectional">Bidirectional</option>
                          </select>
                        </label>

                        <div>
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={busy}
                            onClick={() =>
                              perform(
                                () =>
                                  rejectRestrictionRequest(
                                    exchange.id,
                                    user.id,
                                    request.id
                                  ),
                                'The request was rejected.'
                              )
                            }
                          >
                            Reject
                          </Button>

                          <Button
                            type="button"
                            disabled={busy}
                            onClick={() => approve(request)}
                          >
                            {busy ? 'Saving…' : 'Approve request'}
                          </Button>
                        </div>
                      </div>
                    )}

                    {request.status === 'approved' && (
                      <p className="restriction-direction">
                        Source: approved participant request. {directionLabel(request.direction)}
                      </p>
                    )}
                  </article>
                ))}
              </div>
            ) : (
              <div className="restriction-empty">
                <span aria-hidden="true">✳</span>
                <p>No participant requests yet.</p>
              </div>
            )}
          </section>

          <section
            className="restriction-subsection"
            aria-labelledby="active-restrictions-title"
          >
            <div className="restriction-subheading">
              <div>
                <h3 id="active-restrictions-title">Active restrictions</h3>
                <p>
                  These are organiser-defined restrictions. Approved participant
                  requests are listed separately above.
                </p>
              </div>
              <span className="restriction-count">
                {data.activeRestrictions.length} active
              </span>
            </div>

            {data.activeRestrictions.length ? (
              <ul className="active-restriction-list">
                {data.activeRestrictions.map((restriction) => (
                  <li key={restriction.id}>
                    <span>
                      <strong>{restriction.fromParticipantName}</strong>
                      <span className="restriction-arrow">→</span>
                      <strong>{restriction.toParticipantName}</strong>
                      <small>Source: organiser-defined restriction</small>
                      <small>{directionLabel(restriction.direction)}</small>
                      {hasApprovedBidirectionalRequest(restriction, data.requests) && (
                        <small>
                          Also covered by an approved bidirectional participant
                          request, which remains active if this restriction is removed.
                        </small>
                      )}
                    </span>

                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy}
                      aria-label={`Remove restriction from ${restriction.fromParticipantName} to ${restriction.toParticipantName}`}
                      onClick={() => setRemoveTarget(restriction)}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="restriction-empty">
                <span aria-hidden="true">♡</span>
                <p>
                  No active restrictions. Finalise this section to confirm
                  that the draw can proceed without any.
                </p>
              </div>
            )}
          </section>

          {others.length > 0 && (
            <section
              className="restriction-subsection"
              aria-labelledby="manual-restriction-title"
            >
              <div className="restriction-subheading">
                <div>
                  <h3 id="manual-restriction-title">Add a restriction</h3>
                  <p>
                    Organisers can add a restriction directly. Both
                    participants will be excluded from matching with each
                    other.
                  </p>
                </div>
              </div>

              <form
                className="restriction-manual-form"
                onSubmit={submitManualRestriction}
              >
                <label className="field">
                  <span>Person A</span>
                  <select name="fromParticipantId" required defaultValue="">
                    <option value="" disabled>Choose a participant</option>
                    {exchange.participants.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span>Person B</span>
                  <select name="toParticipantId" required defaultValue="">
                    <option value="" disabled>Choose another participant</option>
                    {exchange.participants.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.name}
                      </option>
                    ))}
                  </select>
                </label>

                <Button type="submit" disabled={busy}>
                  {busy ? 'Saving…' : 'Add restriction'}
                </Button>
              </form>
            </section>
          )}

          <div className="restriction-finalize-row">
            <p>
              {data.isFinalized
                ? `Finalised${data.finalizedAt ? ` ${new Date(data.finalizedAt).toLocaleString()}` : ''}. Changes to active restrictions require finalisation again.`
                : 'Finalise the current restrictions to allow the organiser to run the draw.'}
            </p>

            {!data.isFinalized && (
              <Button
                type="button"
                disabled={busy}
                onClick={() =>
                  perform(
                    () => finalizeRestrictions(exchange.id, user.id),
                    'Restrictions finalised. The organiser can now run the draw.'
                  )
                }
              >
                {busy ? 'Saving…' : 'Finalise restrictions'}
              </Button>
            )}
          </div>
        </>
      ) : (
        <>
          <section
            className="restriction-subsection"
            aria-labelledby="my-restriction-requests-title"
          >
            <div className="restriction-subheading">
              <div>
                <h3 id="my-restriction-requests-title">Your requests</h3>
                <p>Only you and the organiser can see these details.</p>
              </div>
              <span className="restriction-count">{ownPendingCount} pending</span>
            </div>

            {data.requests.length ? (
              <ul className="my-restriction-list">
                {data.requests.map((request) => (
                  <li key={request.id}>
                    <div>
                      <strong>{request.requestedParticipantName}</strong>
                      <span className={`restriction-status restriction-status-${request.status}`}>
                        {request.status}
                      </span>

                      {request.reason && <small>Your note: {request.reason}</small>}

                      {request.status === 'approved' && (
                        <small>{directionLabel(request.direction)}</small>
                      )}
                    </div>

                    {request.status === 'pending' && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          perform(
                            () =>
                              cancelRestrictionRequest(
                                exchange.id,
                                user.id,
                                request.id
                              ),
                            'Your pending request was cancelled.'
                          )
                        }
                      >
                        Cancel request
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="restriction-empty">
                <span aria-hidden="true">♡</span>
                <p>You haven’t made any restriction requests for this exchange.</p>
              </div>
            )}
          </section>

          {others.length > 0 ? (
            <section
              className="restriction-subsection"
              aria-labelledby="new-restriction-request-title"
            >
              <div className="restriction-subheading">
                <div>
                  <h3 id="new-restriction-request-title">Ask the organiser</h3>
                  <p>
                    Choose someone you should not be matched with. Adding a
                    request does not affect the draw until approved and
                    finalised.
                  </p>
                </div>
              </div>

              <form className="restriction-participant-form" onSubmit={submitRequest}>
                <label className="field">
                  <span>Participant</span>
                  <select
                    name="requestedParticipantId"
                    defaultValue=""
                    required
                  >
                    <option value="" disabled>Choose a participant</option>
                    {others.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span>Optional reason</span>
                  <textarea
                    name="reason"
                    rows="3"
                    maxLength={500}
                    placeholder="Share a little context with the organiser, if you’d like."
                  />
                </label>

                <Button type="submit" disabled={busy}>
                  {busy ? 'Sending…' : 'Send private request'}
                </Button>
              </form>
            </section>
          ) : (
            <div className="restriction-empty">
              <span aria-hidden="true">✳</span>
              <p>Join another participant before you can make a restriction request.</p>
            </div>
          )}
        </>
      )}

      <ConfirmModal
        open={Boolean(removeTarget)}
        title="Remove this restriction?"
        description={removeTargetHasApprovedRequest
          ? `Remove the organiser-defined restriction between ${removeTarget?.fromParticipantName || 'these participants'} and ${removeTarget?.toParticipantName || 'the selected participant'}? The approved bidirectional participant request will remain active and will continue to exclude both assignments. You’ll need to finalise restrictions again before running the draw.`
          : `Remove the restriction between ${
            removeTarget?.fromParticipantName || 'these participants'
          } and ${
            removeTarget?.toParticipantName || 'the selected participant'
          }? You’ll need to finalise restrictions again before running the draw.`}
        confirmLabel="Remove restriction"
        cancelLabel="Keep restriction"
        onClose={() => setRemoveTarget(null)}
        onConfirm={confirmRemoveRestriction}
      />
    </section>
  )
}
