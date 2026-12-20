import { useEffect, useState } from 'react'
import { AvatarArt } from './Avatar.jsx'
import { Button, Notice } from './UI.jsx'
import { getOwnAssignment } from '../services/exchanges.js'
import { getNotifications } from '../services/notifications.js'

export default function AssignmentReveal({ exchangeId }) {
  const assignment = getOwnAssignment(exchangeId)
  const assignmentKey = `${exchangeId}:${assignment.drawVersion ?? 'none'}:${assignment.status}:${assignment.recipient?.id || ''}`
  const notificationKey = `${exchangeId}:${assignment.drawVersion ?? 'none'}:${assignment.status}`
  const [revealedAssignmentKey, setRevealedAssignmentKey] = useState(null)
  const [notificationResult, setNotificationResult] = useState({
    key: null,
    notification: null,
    error: '',
  })
  const isRevealed = revealedAssignmentKey === assignmentKey
  const newDrawNotification = notificationResult.key === notificationKey
    ? notificationResult.notification
    : null
  const notificationError = notificationResult.key === notificationKey
    ? notificationResult.error
    : ''

  useEffect(() => {
    let active = true
    if (assignment.status !== 'ready') return () => { active = false }

    getNotifications()
      .then((notifications) => {
        if (active) {
          setNotificationResult({
            key: notificationKey,
            notification: notifications.find((notification) => (
              notification.groupId === String(exchangeId)
              && notification.type === 'draw_active'
            )) || null,
            error: '',
          })
        }
      })
      .catch((error) => {
        if (active) {
          setNotificationResult({
            key: notificationKey,
            notification: null,
            error: error.message || 'Could not load the draw notification.',
          })
        }
      })

    return () => { active = false }
  }, [assignment.status, exchangeId, notificationKey])

  if (assignment.status === 'ready') {
    return <>
      {newDrawNotification && <Notice tone="success">The organiser completed a new draw. <a className="assignment-notification-link" href={newDrawNotification.href}>Your private assignment is ready to view.</a></Notice>}
      {notificationError && <Notice tone="error">{notificationError}</Notice>}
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
