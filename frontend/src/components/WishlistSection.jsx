
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ConfirmModal from './ConfirmModal.jsx'
import WishlistItemForm from './WishlistItemForm.jsx'
import { SeasonalIllustration, SeasonalNote } from './SeasonalIllustrations.jsx'
import { Button, Notice } from './UI.jsx'
import {
  createWishlistItem,
  deleteWishlistItem,
  listWishlistsForExchange,
  setWishlistCompletion,
  updateWishlistItem,
} from '../services/wishlists.js'
import { DEFAULT_POLL_INTERVAL_MS, useVisiblePolling } from '../hooks/useVisiblePolling.js'
import { toggleExpandedParticipant } from '../utils/wishlistExpansion.js'
import {
  revealWishlistEditor,
  scrollWishlistIntoView,
} from '../utils/wishlistDom.js'

function formatPrice(amount, currency) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(amount)
}

export default function WishlistSection({
  exchangeId,
  participants,
  currentUserId,
  currency,
  budget,
}) {
  const [wishlists, setWishlists] = useState([])
  const [loadedWishlistKey, setLoadedWishlistKey] = useState(null)
  const [expandedParticipantIds, setExpandedParticipantIds] = useState(
    () => new Set()
  )
  const [editor, setEditor] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [feedback, setFeedback] = useState(null)
  const [saving, setSaving] = useState(false)

  const wishlistSectionRef = useRef(null)
  const editorPanelRef = useRef(null)
  const itemNameInputRef = useRef(null)
  const mountedRef = useRef(false)
  const wishlistRequestRef = useRef(null)
  const requestKeyRef = useRef(null)
  const wishlistRevisionRef = useRef(0)
  const participant = participants.find(
    (participant) => String(participant.id) === String(currentUserId)
  )
  const ownParticipantId = participant?.id
  const ownParticipantName = participant?.name
  const ownParticipant = useMemo(
    () => ownParticipantId != null
      ? { id: ownParticipantId, name: ownParticipantName }
      : null,
    [ownParticipantId, ownParticipantName],
  )
  const requestKey = `${exchangeId}:${currentUserId}:${ownParticipant?.name || ''}:${budget}`
  const loadingWishlists = loadedWishlistKey !== requestKey

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    requestKeyRef.current = requestKey
  }, [requestKey])

  const refreshWishlists = useCallback(async () => {
    if (!ownParticipant) return null
    if (wishlistRequestRef.current?.key === requestKey) {
      return wishlistRequestRef.current.promise
    }

    const revision = wishlistRevisionRef.current
    const promise = listWishlistsForExchange(
      exchangeId,
      [ownParticipant],
      currentUserId,
      budget
    )
      .then((result) => {
        if (
          mountedRef.current
          && requestKeyRef.current === requestKey
          && wishlistRevisionRef.current === revision
        ) {
          setWishlists((current) => (
            JSON.stringify(current) === JSON.stringify(result) ? current : result
          ))
        }
        return result
      })
      .catch((error) => {
        if (mountedRef.current && requestKeyRef.current === requestKey) {
          setFeedback({
            tone: 'error',
            message: error.message || 'Could not load your wishlist.',
          })
        }
        return null
      })
      .finally(() => {
        if (wishlistRequestRef.current?.promise === promise) {
          wishlistRequestRef.current = null
        }
      })

    wishlistRequestRef.current = { key: requestKey, promise }
    return promise
  }, [budget, currentUserId, exchangeId, ownParticipant, requestKey])

  useEffect(() => {
    let active = true

    void refreshWishlists().finally(() => {
      if (active) setLoadedWishlistKey(requestKey)
    })

    return () => {
      active = false
    }
  }, [refreshWishlists, requestKey])

  useVisiblePolling(
    refreshWishlists,
    (error) => {
      if (mountedRef.current) {
        setFeedback({
          tone: 'error',
          message: error.message || 'Could not refresh your wishlist.',
        })
      }
    },
    !loadingWishlists && Boolean(ownParticipant),
    DEFAULT_POLL_INTERVAL_MS,
  )

  useEffect(() => {
    if (editor) {
      revealWishlistEditor(
        editorPanelRef.current,
        itemNameInputRef.current
      )
    }
  }, [editor])

  function closeEditor() {
    setEditor(null)
    scrollWishlistIntoView(wishlistSectionRef.current)
  }

  function updateView(nextWishlist) {
    setWishlists((current) =>
      current.map((wishlist) =>
        wishlist.userId === nextWishlist.userId
          ? nextWishlist
          : wishlist
      )
    )
  }

  function updateOwnWishlist(update) {
    setWishlists((current) => current.map((wishlist) => (
      wishlist.userId === String(currentUserId)
        ? update(wishlist)
        : wishlist
    )))
  }

  function showError(error) {
    setFeedback({
      tone: 'error',
      message: error.message || 'The wishlist could not be updated.',
    })
  }

  async function saveItem(input) {
    setSaving(true)
    setFeedback(null)

    try {
      const item = await (
        editor.item
          ? updateWishlistItem(
              exchangeId,
              currentUserId,
              editor.item.id,
              input
            )
          : createWishlistItem(exchangeId, currentUserId, input)
      )

      const savedItem = {
        ...item,
        exceedsBudget:
          item.estimatedPrice !== null
          && Number(item.estimatedPrice) > Number(budget),
      }
      wishlistRevisionRef.current += 1
      updateOwnWishlist((wishlist) => ({
        ...wishlist,
        items: editor.item
          ? wishlist.items.map((existing) => (
          existing.id === savedItem.id ? savedItem : existing
          ))
          : [...wishlist.items, savedItem],
        isComplete: false,
        completedAt: null,
      }))
      setEditor(null)
      setFeedback({
        tone: 'success',
        message: 'Your wishlist has been saved.',
      })
    } catch (error) {
      showError(error)
    } finally {
      setSaving(false)
    }
  }

  async function removeItem() {
    if (!deleteTarget) return

    try {
      await deleteWishlistItem(
        exchangeId,
        currentUserId,
        deleteTarget.id
      )

      wishlistRevisionRef.current += 1
      updateOwnWishlist((wishlist) => ({
        ...wishlist,
        items: wishlist.items.filter((item) => item.id !== deleteTarget.id),
        isComplete: false,
        completedAt: null,
      }))
      setDeleteTarget(null)
      setFeedback({
        tone: 'success',
        message:
          'The item was removed. Your wishlist is now marked in progress.',
      })
    } catch (error) {
      setDeleteTarget(null)
      showError(error)
    }
  }

  async function toggleComplete(wishlist) {
    try {
      const updatedWishlist = await setWishlistCompletion(
        exchangeId,
        currentUserId,
        !wishlist.isComplete
      )
      wishlistRevisionRef.current += 1
      updateView(updatedWishlist)

      setFeedback({
        tone: 'success',
        message: wishlist.isComplete
          ? 'Your wishlist is marked in progress.'
          : 'Your wishlist is marked complete.',
      })
    } catch (error) {
      showError(error)
    }
  }

  const activeParticipants = participants.filter((participant) =>
    wishlists.some(
      (wishlist) => wishlist.userId === participant.id
    )
  )

  return (
    <section
      className="wishlist-section"
      id="wishlists"
      ref={wishlistSectionRef}
    >
      <div className="wishlist-section-heading">
        <div>
          <span className="eyebrow">THOUGHTFUL LITTLE IDEAS</span>
          <h2>Wishlists</h2>
          <p>
            Manage your gift ideas here. Your assigned recipient’s wishlist
            appears after you reveal your draw.
          </p>
        </div>

        <span className="wishlist-count">
          {activeParticipants.length}{' '}
          {activeParticipants.length === 1
            ? 'participant'
            : 'participants'}
        </span>
      </div>

      <SeasonalNote motif="gift-tag" className="wishlist-seasonal-note">
        A few different price ranges—and helpful links or descriptions—make
        wishlist hints easier to use.
      </SeasonalNote>

      {feedback && (
        <Notice tone={feedback.tone}>{feedback.message}</Notice>
      )}

      {loadingWishlists && (
        <p className="muted-copy">Loading everyone's wishlists…</p>
      )}

      <div className="wishlist-grid">
        {wishlists.map((wishlist) => {
          const participant = activeParticipants.find(
            (person) => person.id === wishlist.userId
          )

          if (!participant) return null

          const isOwn = wishlist.userId === currentUserId
          const displayName =
            wishlist.displayName || participant.name || 'Participant'
          const contentId = `wishlist-content-${encodeURIComponent(
            wishlist.userId
          )}`
          const isExpanded = expandedParticipantIds.has(wishlist.userId)

          return (
            <article
              className={`wishlist-card ${
                isOwn ? 'wishlist-card-own' : ''
              } ${isExpanded ? 'wishlist-card-expanded' : ''}`}
              key={wishlist.userId}
            >
              <button
                type="button"
                className="wishlist-card-summary"
                aria-expanded={isExpanded}
                aria-controls={contentId}
                onClick={() =>
                  setExpandedParticipantIds((current) =>
                    toggleExpandedParticipant(current, wishlist.userId)
                  )
                }
              >
                <span className="wishlist-person-avatar" aria-hidden="true">
                  {displayName.trim().charAt(0).toUpperCase() || '✳'}
                </span>

                <span className="wishlist-person-copy">
                  <span className="wishlist-person-name">
                    {displayName}
                    {isOwn ? (
                      <span className="wishlist-you-label">You</span>
                    ) : null}
                  </span>

                  <span
                    className={`wishlist-status ${
                      wishlist.isComplete
                        ? 'wishlist-status-complete'
                        : ''
                    }`}
                  >
                    <i />
                    {wishlist.isComplete ? 'Complete' : 'In progress'}
                  </span>
                </span>

                <span className="wishlist-disclosure-label">
                  <span className="wishlist-view-label">View wishlist</span>
                  <span className="wishlist-collapse-label">Show less</span>
                  <span className="wishlist-chevron" aria-hidden="true">
                    ⌄
                  </span>
                </span>
              </button>

              {isExpanded && (
                <div className="wishlist-card-content" id={contentId}>
                  {wishlist.items.length ? (
                    <ul className="wishlist-items">
                      {wishlist.items.map((item) => (
                        <li className="wishlist-item" key={item.id}>
                          <div className="wishlist-item-title">
                            <h4>{item.name}</h4>
                          </div>

                          {item.description && <p>{item.description}</p>}

                          <div className="wishlist-item-meta">
                            {item.estimatedPrice !== null &&
                              item.estimatedPrice !== undefined && (
                                <span>
                                  {formatPrice(
                                    item.estimatedPrice,
                                    currency
                                  )}
                                </span>
                              )}

                            {item.productUrl && (
                              <a
                                href={item.productUrl}
                                target="_blank"
                                rel="noreferrer"
                              >
                                View item ↗
                              </a>
                            )}
                          </div>

                          {item.exceedsBudget && (
                            <p
                              className="wishlist-budget-warning"
                              role="status"
                            >
                              This suggestion is above the current exchange
                              budget of {formatPrice(budget, currency)}. It
                              has been kept on the wishlist; lower its price
                              to bring it within budget.
                            </p>
                          )}

                          {item.notes && (
                            <p className="wishlist-item-notes">
                              Note: {item.notes}
                            </p>
                          )}

                          {isOwn && (
                            <div className="wishlist-item-actions">
                              <button
                                type="button"
                                aria-label={`Edit ${item.name}`}
                                onClick={() => {
                                  setFeedback(null)
                                  setEditor({ item })
                                }}
                              >
                                Edit
                              </button>

                              <button
                                type="button"
                                aria-label={`Remove ${item.name}`}
                                onClick={() => setDeleteTarget(item)}
                              >
                                Remove
                              </button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="wishlist-empty">
                      <span aria-hidden="true">♡</span>
                      <p>
                        {wishlist.isComplete
                          ? 'No gift suggestions — this wishlist is complete by choice.'
                          : 'No gift suggestions yet.'}
                      </p>
                    </div>
                  )}

                  {isOwn && (
                    <div className="wishlist-own-actions">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          setFeedback(null)
                          setEditor({ item: null })
                        }}
                      >
                        ＋ Add an item
                      </Button>

                      {!wishlist.isComplete && (
  <Button
    type="button"
    className="wishlist-complete-button"
    onClick={() => toggleComplete(wishlist)}
  >
    Mark complete
  </Button>
)}
                    </div>
                  )}
                </div>
              )}
            </article>
          )
        })}
      </div>

      {editor && (
        <div className="wishlist-editor-panel" ref={editorPanelRef}>
          <div className="wishlist-editor-heading">
            <span className="eyebrow">YOUR GIFT IDEAS</span>
            <h3>
              {editor.item
                ? 'Edit wishlist item'
                : 'Add to your wishlist'}
            </h3>
          </div>

          <WishlistItemForm
            key={editor.item?.id || 'new'}
            initialItem={editor.item}
            nameInputRef={itemNameInputRef}
            onSave={saveItem}
            onCancel={closeEditor}
            saving={saving}
            budget={budget}
            currency={currency}
          />
        </div>
      )}

      {!wishlists.length && !loadingWishlists && (
        <div className="wishlist-empty-state seasonal-empty-state">
          <SeasonalIllustration
            motif="gingerbread"
            className="seasonal-empty-illustration"
          />
          <h3>No active participants yet</h3>
          <p>
            Wishlists will appear here as people join your exchange.
          </p>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Remove this gift idea?"
        description={`Remove “${
          deleteTarget?.name || 'this item'
        }” from your wishlist? Your list will return to in progress.`}
        confirmLabel="Remove item"
        cancelLabel="Keep item"
        onClose={() => setDeleteTarget(null)}
        onConfirm={removeItem}
      />
    </section>
  )
}
