import { useState } from 'react'
import { AvatarArt } from './Avatar.jsx'
import { Button, Notice } from './UI.jsx'
import { getOwnAssignment } from '../services/exchanges.js'
import { getNotifications } from '../services/notifications.js'

export default function AssignmentReveal({ exchangeId }) {
  const assignment = getOwnAssignment(exchangeId)
  const assignmentKey = `${exchangeId}:${assignment.drawVersion ?? 'none'}:${assignment.status}:${assignment.recipient?.id || ''}`
  const [revealedAssignmentKey, setRevealedAssignmentKey] = useState(null)
  const isRevealed = revealedAssignmentKey === assignmentKey
  const newDrawNotification = assignment.status === 'ready' && getNotifications().find((notification) => (
    notification.exchangeId === exchangeId && notification.type === 'new-assignments-released' && notification.drawVersion === assignment.drawVersion
  ))

  if (assignment.status === 'ready') {
    return <>
      {newDrawNotification && <Notice tone="success">The organiser completed a new draw. <a className="assignment-notification-link" href={newDrawNotification.href}>Your private assignment is ready to view.</a></Notice>}
      <section className={`assignment-reveal ${isRevealed ? 'assignment-revealed' : ''}`} aria-label="Your private Secret Santa assignment">
      <div className="assignment-decoration" aria-hidden="true"><span>✦</span><i>✳</i><span>✦</span></div>
      <span className="eyebrow">A LITTLE SECRET, JUST FOR YOU</span>
      {isRevealed ? <div className="assignment-recipient" aria-live="polite">
        <p>Your Secret Santa recipient is</p>
        <AvatarArt type={assignment.recipient.avatar} photo={assignment.recipient.avatarData} className="assignment-avatar" />
        <h3>{assignment.recipient.name}</h3>
        <p className="assignment-whisper">Keep the surprise under wraps until the big day.</p>
        <Button type="button" variant="secondary" className="assignment-toggle" aria-expanded="true" onClick={() => setRevealedAssignmentKey(null)}>Hide my match</Button>
      </div> : <div className="assignment-hidden">
        <h3>Your draw is ready</h3>
        <p>Take a little peek at the person you’ll be making merry for.</p>
        <Button type="button" className="assignment-toggle" aria-expanded="false" onClick={() => setRevealedAssignmentKey(assignmentKey)}>Reveal my recipient <span>✦</span></Button>
      </div>}
      </section>
    </>
  }

  const states = {
    'not-drawn': {
      icon: '✧', title: 'Your match is waiting', text: 'Once the organiser completes the draw, your Secret Santa recipient will appear here.',
    },
    'redraw-required': {
      icon: '↻', title: 'A fresh draw is needed', text: 'The previous assignments are no longer available. Your organiser will prepare a new draw after reviewing the group.',
    },
    'missing-assignment': {
      icon: '✳', title: 'Your match needs a little help', text: 'We could not find an assignment for your account. Please ask the organiser to review the draw.',
    },
    'not-a-member': {
      icon: '✳', title: 'This match is for exchange members', text: 'You need active membership in this exchange to view an assignment.',
    },
    'exchange-not-found': {
      icon: '✳', title: 'Exchange not found', text: 'We could not find this exchange.',
    },
    'exchange-closed': {
      icon: '✳', title: 'This exchange is closed', text: 'Assignments are unavailable for a closed exchange.',
    },
    unauthenticated: {
      icon: '✳', title: 'Log in to view your match', text: 'Your private assignment is available after you sign in.',
    },
  }
  const state = states[assignment.status] || states['missing-assignment']

  return <section className={`assignment-reveal assignment-state assignment-state-${assignment.status}`} aria-label="Your Secret Santa assignment status">
    <div className="assignment-state-icon" aria-hidden="true">{state.icon}</div>
    <div><span className="eyebrow">YOUR SECRET SANTA MATCH</span><h3>{state.title}</h3><p>{state.text}</p></div>
  </section>
}
