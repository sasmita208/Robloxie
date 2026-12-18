import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import ConfirmModal from '../components/ConfirmModal.jsx'
import AssignmentReveal from '../components/AssignmentReveal.jsx'
import GiftProgress from '../components/GiftProgress.jsx'
import DrawHistory from '../components/DrawHistory.jsx'
import InvitePanel from '../components/InvitePanel.jsx'
import RestrictionSection from '../components/RestrictionSection.jsx'
import RedrawRequests from '../components/RedrawRequests.jsx'
import RecoveryDrawReview from '../components/RecoveryDrawReview.jsx'
import { SeasonalIllustration, SeasonalNote } from '../components/SeasonalIllustrations.jsx'
import WishlistSection from '../components/WishlistSection.jsx'
import { Button, Notice } from '../components/UI.jsx'
import { useAuth } from '../context/useAuth.js'
import { getProfileById } from '../services/auth.js'
import { disbandExchange, getExchange, getExchangeForMember, leaveExchange, redrawExchange, runDraw, transferOwnership } from '../services/exchanges.js'
import { money } from '../utils/format.js'

const DRAW_ACTIVITY_TYPES = new Set([
  'draw-invalidated',
  'draw-completed',
  'draw-redone',
  'recovery-draw-approved',
  'recovery-candidate-prepared',
  'recovery-candidate-discarded',
  'recovery-candidate-invalidated',
])

function activityText(event) {
  if (event.type === 'member-left') return `${event.name} left the exchange.`
  if (event.type === 'member-joined') return `${event.name} joined the exchange.`
  if (event.type === 'exchange-created') return `${event.name} created the exchange.`
  if (event.type === 'ownership-transferred') return `${event.previousOwnerName} transferred ownership to ${event.newOwnerName}.`
  if (event.type === 'exchange-disbanded') return `${event.name} disbanded the exchange.`
  return 'Exchange activity updated.'
}

export default function ExchangeOverview() {
  const { id } = useParams()
  const { user } = useAuth()
  return <ExchangeOverviewContent key={`${id}:${user.id}`} id={id} user={user} />
}

function ExchangeOverviewContent({ id, user }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [feedback, setFeedback] = useState(null)
  const [modal, setModal] = useState(null)
  const [selectedOwnerId, setSelectedOwnerId] = useState('')
  const [, setExchangeRevision] = useState(0)
  const savedExchange = getExchange(id)
  const exchange = savedExchange ? getExchangeForMember(id, user.id) : null
  const activityForDisplay = (events) => events.filter((event) => !DRAW_ACTIVITY_TYPES.has(event.type)).reverse()

  if (!savedExchange) {
    return <div className="empty-state seasonal-empty-state">
      <SeasonalIllustration motif="pine" className="exchange-empty-illustration"/>
      <h3>Exchange not found</h3>
      <p>We couldn’t find an exchange with this link.</p>
      <Link className="button button-primary" to="/dashboard">Back to Dashboard</Link>
    </div>
  }

  if (savedExchange.status === 'disbanded') {
    if (!exchange) {
      return <div className="empty-state seasonal-empty-state">
        <SeasonalIllustration motif="bell" className="exchange-empty-illustration"/>
        <h3>This exchange is closed</h3>
        <p>“{savedExchange.name}” has been disbanded. Its active exchange content is no longer available.</p>
        <Link className="button button-primary" to="/dashboard">Back to Dashboard</Link>
      </div>
    }
    const activity = activityForDisplay(exchange.activity)
    return <>
      <Link className="back-link" to="/dashboard">← Back to your exchanges</Link>
      <section className="disbanded-history">
        <div className="history-emblem">✳</div>
        <span className="eyebrow">EXCHANGE HISTORY</span>
        <h1>{exchange.name}</h1>
        <Notice tone="info">This exchange was disbanded on {new Date(exchange.disbandedAt).toLocaleString()}. Active exchange content and assignments are no longer available.</Notice>
        <h2>Activity</h2>
        <div className="activity-list">{activity.map((event) => <article className="activity-item" key={event.id}><span className="activity-mark">✦</span><div><p>{activityText(event)}</p><time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time></div></article>)}</div>
      </section>
      <DrawHistory drawHistory={exchange.drawHistory} activity={exchange.activity} />
    </>
  }

  if (!exchange) {
    return <Navigate to="/dashboard" replace />
  }

  const activity = activityForDisplay(exchange.activity)

  const isOrganizer = exchange.organizerId === user.id
  const participants = exchange.participants.map((person, index) => {
    const name = getProfileById(person.id)?.name || person.name
    return <div className="participant" key={person.id}>
      <span className="avatar">{name.charAt(0).toUpperCase()}</span>
      <span><b>{name}</b><small>{person.id === exchange.organizerId ? 'Organiser' : 'Participant'}{person.id === user.id ? ' · You' : ''}</small></span>
      {index === 0 && <span className="participant-star">✦</span>}
    </div>
  })
  function confirmLeave() {
    try {
      leaveExchange(exchange.id, user)
      navigate('/dashboard', { replace: true })
    } catch (error) {
      setFeedback({ message: error.message, tone: 'error' })
    }
  }

  function confirmTransfer() {
    try {
      const nextOwner = exchange.participants.find((person) => person.id === selectedOwnerId)
      transferOwnership(exchange.id, user, selectedOwnerId)
      setModal(null)
      setFeedback({ message: `Ownership transferred to ${nextOwner.name}.`, tone: 'success' })
    } catch (error) {
      setModal(null)
      setFeedback({ message: error.message, tone: 'error' })
    }
  }

  function confirmDisband() {
    try {
      disbandExchange(exchange.id, user)
      setModal(null)
      navigate('/dashboard', { replace: true })
    } catch (error) {
      setModal(null)
      setFeedback({ message: error.message, tone: 'error' })
    }
  }

  const selectedOwner = exchange.participants.find((person) => person.id === selectedOwnerId)

  function handleDraw() {
    try {
      const updated = runDraw(exchange.id, user)
      setFeedback({ message: updated.drawStatus === 'drawn' ? 'The draw is complete. Assignments are ready.' : '', tone: 'success' })
    } catch (error) {
      setFeedback({ message: error.message, tone: 'error' })
    }
  }

  function confirmGeneralRedraw() {
    try {
      redrawExchange(exchange.id, user)
      setModal(null)
      setFeedback({ message: 'A fresh draw is ready. Every participant has been notified to view their private assignment.', tone: 'success' })
    } catch (error) {
      setModal(null)
      setFeedback({ message: error.message, tone: 'error' })
    }
  }

  return <>
    <Link className="back-link" to="/dashboard">← All my exchanges</Link>
    {location.state?.joined && <Notice tone="success">You’re in! This exchange was added to your dashboard.</Notice>}
    {exchange.drawStatus === 'redraw-required' && <Notice tone="error">The participant list changed after the draw. All previous assignments are invalid. The organiser must review restrictions, prepare a replacement and approve it before assignments are released.</Notice>}
    {feedback?.message && <Notice tone={feedback.tone}>{feedback.message}</Notice>}
    <div className="overview-head">
      <div>
        <span className="eyebrow">{isOrganizer ? 'YOUR EXCHANGE · ORGANISER' : 'YOUR EXCHANGE'}</span>
        <h1>{exchange.name}</h1>
        <p>{exchange.description || 'A little seasonal surprise is in the making.'}</p>
      </div>
      {isOrganizer && <span className="organizer-badge">✦ You’re organising</span>}
    </div>
    <SeasonalNote motif="holly" className="overview-seasonal-note">A thoughtful wishlist and a little discretion make the surprise lovely.</SeasonalNote>
    <div className="overview-stats">
      <div><span>GIFT BUDGET</span><strong>{money(exchange.budget, exchange.currency)}</strong></div>
      <div><span>EXCHANGE DATE</span><strong>{new Date(`${exchange.date}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</strong></div>
      <div><span>INVITE CODE</span><strong className="overview-code">{exchange.inviteCode}</strong></div>
    </div>
    <InvitePanel exchange={exchange} />
    <nav className="exchange-tabs" aria-label="Exchange sections">
      <a href="#participants">Participants</a><a href="#draw">Secret Santa draw</a><a href="#activity">Activity</a><a href="#draw-history">Draw history</a><a href="#wishlists">Wishlists</a><a href="#restrictions">Restrictions</a>
    </nav>
    <div className="overview-grid">
      <section className="content-panel" id="participants">
        <div className="section-heading"><div><span className="eyebrow">YOUR GIVING CIRCLE</span><h2>Participants <span className="count-pill">{exchange.participants.length}</span></h2></div><SeasonalIllustration motif="pine" className="exchange-section-art"/></div>
        <div className="participant-list">{participants}</div>
      </section>
      <section className="content-panel" id="draw">
        <div className="draw-panel-heading"><div><span className="eyebrow">SECRET SANTA</span><h2>{exchange.drawStatus === 'redraw-required' ? 'A fresh draw is needed' : 'The gift draw'}</h2></div><SeasonalIllustration motif="ornament" className="draw-header-art"/></div>
        <p className="muted-copy">{exchange.drawStatus === 'drawn' ? 'The current draw is complete. Assignments stay private.' : exchange.drawStatus === 'redraw-required' ? 'Previous assignments are invalid and hidden. A replacement will remain private until the organiser approves it.' : 'When your group is ready, the organiser can create a draw for everyone who has joined.'}</p>
        <div className={`draw-status draw-status-${exchange.drawStatus}`}><span className="draw-status-dot" />{exchange.drawStatus === 'drawn' ? 'Draw complete' : exchange.drawStatus === 'redraw-required' ? 'Redraw required' : 'Not drawn yet'}</div>
        {isOrganizer && exchange.drawStatus === 'not-drawn' && <Button type="button" className="draw-button" disabled={!exchange.restrictionsFinalized || exchange.participants.length < 2} onClick={handleDraw}>Run the draw <span>↗</span></Button>}
        {isOrganizer && exchange.drawStatus === 'redraw-required' && <RecoveryDrawReview exchange={exchange} user={user} onChange={() => setExchangeRevision((revision) => revision + 1)} />}
        {isOrganizer && exchange.drawStatus === 'drawn' && <Button type="button" variant="secondary" className="general-redraw-button" onClick={() => setModal({ type: 'general-redraw' })}>Redraw Secret Santa <span>↻</span></Button>}
        {isOrganizer && exchange.drawStatus === 'not-drawn' && exchange.participants.length < 2 && <small className="draw-help">Invite at least one more participant before running the draw.</small>}
        {isOrganizer && exchange.drawStatus === 'not-drawn' && exchange.participants.length >= 2 && !exchange.restrictionsFinalized && <small className="draw-help">Finalise restrictions before running the draw.</small>}
        <AssignmentReveal key={`${exchange.id}:${user.id}`} exchangeId={exchange.id} />
        <GiftProgress key={`${exchange.id}:${user.id}:${exchange.drawStatus}:${exchange.drawVersion}`} exchangeId={exchange.id} isOrganizer={isOrganizer} />
        <RedrawRequests key={`${exchange.id}:${user.id}:redraw-requests`} exchange={exchange} user={user} />
      </section>
    </div>
    <section className="content-panel activity-panel" id="activity">
      <div className="section-heading"><div><span className="eyebrow">THE GROUP STORY</span><h2>Exchange activity</h2></div></div>
      {activity.length ? <div className="activity-list">{activity.map((event) => <article className="activity-item" key={event.id}><span className="activity-mark">{event.type === 'member-left' ? '↗' : '✦'}</span><div><p>{activityText(event)}</p><time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time></div></article>)}</div> : <div className="exchange-activity-empty"><SeasonalIllustration motif="gingerbread" className="exchange-section-art"/><p className="muted-copy">No activity to show yet.</p></div>}
    </section>
    <DrawHistory drawHistory={exchange.drawHistory} activity={exchange.activity} />
    <WishlistSection key={`${exchange.id}:${user.id}:${exchange.budget}`} exchangeId={exchange.id} participants={exchange.participants} currentUserId={user.id} currency={exchange.currency} budget={exchange.budget} />
    <div className="overview-grid lower-overview">
      <RestrictionSection key={`${exchange.id}:${user.id}`} exchange={exchange} user={user} onChange={() => setExchangeRevision((revision) => revision + 1)} />
      <section className="content-panel exchange-options"><div className="exchange-options-heading"><div><span className="eyebrow">EXCHANGE OPTIONS</span><h2>Membership</h2></div><SeasonalIllustration motif="candy-cane" className="exchange-section-art"/></div>{isOrganizer ? <><p className="muted-copy">Transfer ownership to another active participant before leaving, or disband the exchange to close it for everyone.</p><label className="field owner-select-field"><span>Transfer ownership to</span><select value={selectedOwnerId} onChange={(event) => setSelectedOwnerId(event.target.value)}><option value="">Choose an active participant</option>{exchange.participants.filter((person) => person.id !== user.id).map((person) => <option key={person.id} value={person.id}>{getProfileById(person.id)?.name || person.name}</option>)}</select></label><Button type="button" variant="secondary" className="management-button" disabled={!selectedOwner} onClick={() => setModal({ type: 'transfer' })}>Transfer ownership</Button><div className="management-divider"/><p className="muted-copy">Disbanding closes the exchange for everyone and clears any current draw.</p><Button type="button" variant="secondary" className="management-button" onClick={() => setModal({ type: 'disband' })}>Disband exchange</Button></> : <><p className="muted-copy">Leaving removes you from the active participant list. Your account and other exchanges won’t be affected.</p><Button type="button" variant="secondary" className="leave-button" onClick={() => setModal({ type: 'leave' })}>Leave this exchange</Button></>}</section>
    </div>
    <ConfirmModal open={modal?.type === 'leave'} title="Leaving the exchange?" description={`Are you sure you want to leave “${exchange.name}”? You’ll no longer be part of this gift circle.`} confirmLabel="Yes, leave exchange" cancelLabel="Stay in the exchange" onClose={() => setModal(null)} onConfirm={confirmLeave} />
    <ConfirmModal open={modal?.type === 'transfer'} title="Pass the organising hat?" description={`Transfer ownership of “${exchange.name}” to ${selectedOwner?.name || 'the selected participant'}? They’ll become the organiser, and you’ll remain a participant.`} confirmLabel="Transfer ownership" onClose={() => setModal(null)} onConfirm={confirmTransfer} />
    <ConfirmModal open={modal?.type === 'disband'} title="Close this gift circle?" description={`Disband “${exchange.name}” for everyone? Members will lose access to active exchange content, and any draw will be invalidated. The activity history will be kept.`} confirmLabel="Yes, disband exchange" onClose={() => setModal(null)} onConfirm={confirmDisband} />
    <ConfirmModal open={modal?.type === 'general-redraw'} title="Redraw Secret Santa?" description={`Create a fresh Secret Santa draw for “${exchange.name}”? All current assignments will be invalidated and replaced. Once complete, each participant will be notified and can view only their own new recipient.`} confirmLabel="Yes, redraw Secret Santa" cancelLabel="Keep current draw" onClose={() => setModal(null)} onConfirm={confirmGeneralRedraw} />
  </>
}
