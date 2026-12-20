import { getDrawHistoryEvents } from '../utils/drawHistory.js'
import './DrawHistory.css'

const eventDetails = {
  'initial-draw': {
    title: 'Initial draw completed',
    description: 'The organiser completed the initial Secret Santa draw.',
  },
  'general-redraw': {
    title: 'General redraw completed',
    description: 'The organiser completed a new Secret Santa draw.',
  },
  'draw-invalidated': {
    title: 'Draw invalidated',
    description: 'A membership change invalidated the previous draw.',
  },
  'recovery-candidate-prepared': {
    title: 'Recovery candidate prepared',
    description: 'A replacement candidate is awaiting organiser review. Assignments are not included in history.',
  },
  'recovery-candidate-discarded': {
    title: 'Recovery candidate discarded',
    description: 'The organiser discarded the pending replacement candidate.',
  },
  'recovery-candidate-invalidated': {
    title: 'Recovery candidate invalidated',
    description: 'The candidate can no longer be approved because its review inputs or exchange status changed.',
  },
  'recovery-draw-approved': {
    title: 'Recovery draw approved and activated',
    description: 'The organiser approved and activated the replacement draw.',
  },
  'draw-recorded': {
    title: 'Draw completed',
    description: 'A completed draw is recorded for this exchange.',
  },
}

const statusLabels = {
  pending: 'Pending',
  completed: 'Completed',
  discarded: 'Discarded',
  invalidated: 'Invalidated',
  recorded: 'Recorded',
}

function eventDescription(event, fallback) {
  if (event.kind === 'recovery-candidate-invalidated') {
    if (event.reason === 'restrictions-changed') return 'Active restrictions changed, so the candidate can no longer be approved.'
    if (event.reason === 'participants-changed') return 'The participant list changed, so the candidate can no longer be approved.'
  }
  if (event.kind === 'draw-invalidated') {
    if (event.reason === 'participant-left-after-draw') return 'A participant departure invalidated the previous assignments.'
    if (event.reason === 'participant-joined-after-draw') return 'A participant joined after the draw, invalidating its assignments.'
    if (event.reason === 'exchange-disbanded') return 'The exchange was disbanded, invalidating its assignments.'
  }
  return fallback
}

function eventTitle(event, fallback) {
  if (event.kind !== 'draw-invalidated') return fallback
  if (event.reason === 'participant-left-after-draw') return 'Draw invalidated following participant departure'
  if (event.reason === 'participant-joined-after-draw') return 'Draw invalidated following participant join'
  if (event.reason === 'exchange-disbanded') return 'Draw invalidated following exchange closure'
  return fallback
}

export default function DrawHistory({ drawHistory, activity }) {
  const events = getDrawHistoryEvents(drawHistory, activity)

  return <section className="content-panel draw-history-panel" id="draw-history" aria-labelledby="draw-history-title">
    <div className="section-heading">
      <div>
        <span className="eyebrow">DRAW RECORD</span>
        <h2 id="draw-history-title">Draw History</h2>
      </div>
    </div>
    {events.length ? <ol className="draw-history-timeline">
      {events.map((event) => {
        const details = eventDetails[event.kind]
        if (!details) return null
        const description = eventDescription(event, details.description)
        return <li className="draw-history-event" key={event.id}>
          <div className="draw-history-event-heading">
            <h3>{eventTitle(event, details.title)}</h3>
            <span className={`draw-history-status draw-history-status-${event.status}`}>{statusLabels[event.status]}</span>
          </div>
          <p>{description}</p>
          <div className="draw-history-event-meta">
            {event.drawVersion !== null && <span>Draw version {event.drawVersion}</span>}
            {event.actorName && <span>By {event.actorName}</span>}
            {event.createdAt && <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time>}
          </div>
        </li>
      })}
    </ol> : <div className="draw-history-empty">
      <span aria-hidden="true">✳</span>
      <h3>No draw history yet</h3>
      <p>Draw events will appear here as the exchange progresses.</p>
    </div>}
  </section>
}
