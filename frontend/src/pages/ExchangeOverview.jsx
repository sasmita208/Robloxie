import { useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import ConfirmModal from '../components/ConfirmModal.jsx'
import InvitePanel from '../components/InvitePanel.jsx'
import { Button, Notice } from '../components/UI.jsx'
import { useAuth } from '../context/useAuth.js'
import { getProfileById } from '../services/auth.js'
import { disbandExchange, getExchange, getExchangeForMember, leaveExchange, runDraw, transferOwnership } from '../services/exchanges.js'
import { money } from '../utils/format.js'

function activityText(event) {
  if (event.type === 'member-left') return `${event.name} left the exchange.`
  if (event.type === 'draw-invalidated') {
    return event.reason === 'participant-joined-after-draw'
      ? `The draw was invalidated because ${event.name} joined after it was run.`
      : `The draw was invalidated because ${event.name} left the exchange.`
  }
  if (event.type === 'member-joined') return `${event.name} joined the exchange.`
  if (event.type === 'draw-completed') return `${event.name} completed the Secret Santa draw.`
  if (event.type === 'draw-redone') return `${event.name} completed the replacement draw.`
  if (event.type === 'exchange-created') return `${event.name} created the exchange.`
  if (event.type === 'ownership-transferred') return `${event.previousOwnerName} transferred ownership to ${event.newOwnerName}.`
  if (event.type === 'exchange-disbanded') return `${event.name} disbanded the exchange.`
  return 'Exchange activity updated.'
}

export default function ExchangeOverview() {
  const { id } = useParams()
  const { user } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [feedback, setFeedback] = useState(null)
  const [modal, setModal] = useState(null)
  const [selectedOwnerId, setSelectedOwnerId] = useState('')
  const savedExchange = getExchange(id)
  const exchange = savedExchange ? getExchangeForMember(id, user.id) : null

  if (!savedExchange) {
    return <div className="empty-state">
      <span className="empty-icon">✳</span>
      <h3>Exchange not found</h3>
      <p>We couldn’t find an exchange with this link.</p>
      <Link className="button button-primary" to="/dashboard">Back to Dashboard</Link>
    </div>
  }

  if (savedExchange.status === 'disbanded') {
    if (!exchange) {
      return <div className="empty-state">
        <span className="empty-icon">✳</span>
        <h3>This exchange is closed</h3>
        <p>“{savedExchange.name}” has been disbanded. Its active exchange content is no longer available.</p>
        <Link className="button button-primary" to="/dashboard">Back to Dashboard</Link>
      </div>
    }
    const activity = [...exchange.activity].reverse()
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
    </>
  }

  if (!exchange) {
    return <div className="empty-state">
      <span className="empty-icon">✳</span>
      <h3>You’re not a member of this exchange</h3>
      <p>You’ve left “{savedExchange.name}”, so its participant details and exchange features are no longer available.</p>
      <Link className="button button-primary" to="/dashboard">Back to Dashboard</Link>
    </div>
  }

  const activity = [...exchange.activity].reverse()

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

  return <>
    <Link className="back-link" to="/dashboard">← All my exchanges</Link>
    {location.state?.joined && <Notice tone="success">You’re in! This exchange was added to your dashboard.</Notice>}
    {exchange.drawStatus === 'redraw-required' && <Notice tone="error">The participant list changed after the draw. Previous assignments are invalid. The organiser needs to run a new draw.</Notice>}
    {feedback?.message && <Notice tone={feedback.tone}>{feedback.message}</Notice>}
    <div className="overview-head">
      <div>
        <span className="eyebrow">{isOrganizer ? 'YOUR EXCHANGE · ORGANISER' : 'YOUR EXCHANGE'}</span>
        <h1>{exchange.name}</h1>
        <p>{exchange.description || 'A little seasonal surprise is in the making.'}</p>
      </div>
      {isOrganizer && <span className="organizer-badge">✦ You’re organising</span>}
    </div>
    <div className="overview-stats">
      <div><span>GIFT BUDGET</span><strong>{money(exchange.budget, exchange.currency)}</strong></div>
      <div><span>EXCHANGE DATE</span><strong>{new Date(`${exchange.date}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</strong></div>
      <div><span>INVITE CODE</span><strong className="overview-code">{exchange.inviteCode}</strong></div>
    </div>
    <InvitePanel exchange={exchange} />
    <nav className="exchange-tabs" aria-label="Exchange sections">
      <a href="#participants">Participants</a><a href="#draw">Secret Santa draw</a><a href="#activity">Activity</a><a href="#wishlists">Wishlists</a><a href="#restrictions">Restrictions</a>
    </nav>
    <div className="overview-grid">
      <section className="content-panel" id="participants">
        <div className="section-heading"><div><span className="eyebrow">YOUR GIVING CIRCLE</span><h2>Participants <span className="count-pill">{exchange.participants.length}</span></h2></div></div>
        <div className="participant-list">{participants}</div>
      </section>
      <section className="content-panel" id="draw">
        <span className="eyebrow">SECRET SANTA</span>
        <h2>{exchange.drawStatus === 'redraw-required' ? 'A fresh draw is needed' : 'The gift draw'}</h2>
        <p className="muted-copy">{exchange.drawStatus === 'drawn' ? 'The current draw is complete. Assignments stay private.' : exchange.drawStatus === 'redraw-required' ? 'Previous assignments have been cleared. The organiser can create a replacement draw for active participants.' : 'When your group is ready, the organiser can create a draw for everyone who has joined.'}</p>
        <div className={`draw-status draw-status-${exchange.drawStatus}`}><span className="draw-status-dot" />{exchange.drawStatus === 'drawn' ? 'Draw complete' : exchange.drawStatus === 'redraw-required' ? 'Redraw required' : 'Not drawn yet'}</div>
        {isOrganizer && exchange.drawStatus !== 'drawn' && <Button type="button" className="draw-button" onClick={handleDraw}>{exchange.drawStatus === 'redraw-required' ? 'Run a new draw' : 'Run the draw'} <span>↗</span></Button>}
        {!isOrganizer && exchange.drawStatus === 'redraw-required' && <small className="draw-help">Your organiser will start the new draw.</small>}
      </section>
    </div>
    <section className="content-panel activity-panel" id="activity">
      <div className="section-heading"><div><span className="eyebrow">THE GROUP STORY</span><h2>Exchange activity</h2></div></div>
      {activity.length ? <div className="activity-list">{activity.map((event) => <article className="activity-item" key={event.id}><span className="activity-mark">{event.type === 'member-left' || event.type === 'draw-invalidated' ? '↗' : '✦'}</span><div><p>{activityText(event)}</p><time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time></div></article>)}</div> : <p className="muted-copy">No activity to show yet.</p>}
    </section>
    <div className="overview-grid lower-overview">
      <section className="content-panel"><span className="eyebrow">COMING TOGETHER</span><h2>Make it yours</h2><p className="muted-copy">More ways to make your exchange special are on their way.</p><div className="coming-list"><div id="wishlists"><span>♡</span><span><b>Wishlists</b><small>Coming in a later milestone</small></span><i>SOON</i></div><div id="restrictions"><span>↔</span><span><b>Giving restrictions</b><small>Coming in a later milestone</small></span><i>SOON</i></div></div></section>
      <section className="content-panel exchange-options"><span className="eyebrow">EXCHANGE OPTIONS</span><h2>Membership</h2>{isOrganizer ? <><p className="muted-copy">Transfer ownership to another active participant before leaving, or disband the exchange to close it for everyone.</p><label className="field owner-select-field"><span>Transfer ownership to</span><select value={selectedOwnerId} onChange={(event) => setSelectedOwnerId(event.target.value)}><option value="">Choose an active participant</option>{exchange.participants.filter((person) => person.id !== user.id).map((person) => <option key={person.id} value={person.id}>{getProfileById(person.id)?.name || person.name}</option>)}</select></label><Button type="button" variant="secondary" className="management-button" disabled={!selectedOwner} onClick={() => setModal({ type: 'transfer' })}>Transfer ownership</Button><div className="management-divider"/><p className="muted-copy">Disbanding closes the exchange for everyone and clears any current draw.</p><Button type="button" variant="secondary" className="management-button" onClick={() => setModal({ type: 'disband' })}>Disband exchange</Button></> : <><p className="muted-copy">Leaving removes you from the active participant list. Your account and other exchanges won’t be affected.</p><Button type="button" variant="secondary" className="leave-button" onClick={() => setModal({ type: 'leave' })}>Leave this exchange</Button></>}</section>
    </div>
    <ConfirmModal open={modal?.type === 'leave'} title="Leaving the exchange?" description={`Are you sure you want to leave “${exchange.name}”? You’ll no longer be part of this gift circle.`} confirmLabel="Yes, leave exchange" cancelLabel="Stay in the exchange" onClose={() => setModal(null)} onConfirm={confirmLeave} />
    <ConfirmModal open={modal?.type === 'transfer'} title="Pass the organising hat?" description={`Transfer ownership of “${exchange.name}” to ${selectedOwner?.name || 'the selected participant'}? They’ll become the organiser, and you’ll remain a participant.`} confirmLabel="Transfer ownership" onClose={() => setModal(null)} onConfirm={confirmTransfer} />
    <ConfirmModal open={modal?.type === 'disband'} title="Close this gift circle?" description={`Disband “${exchange.name}” for everyone? Members will lose access to active exchange content, and any draw will be invalidated. The activity history will be kept.`} confirmLabel="Yes, disband exchange" onClose={() => setModal(null)} onConfirm={confirmDisband} />
  </>
}
