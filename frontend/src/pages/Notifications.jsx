import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { PageTitle } from '../components/UI.jsx'
import { SeasonalIllustration, SeasonalNote } from '../components/SeasonalIllustrations.jsx'
import { useAuth } from '../context/useAuth.js'
import { getExchangeForMember } from '../services/exchanges.js'
import { getNotifications, markAllNotificationsRead, markNotificationRead } from '../services/notifications.js'
import './Notifications.css'

function notificationTime(notification) {
  const date = new Date(notification.createdAt)
  return Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
}

function notificationDateGroup(notification) {
  const date = new Date(notification.createdAt)
  if (Number.isNaN(date.getTime())) return 'Earlier notifications'

  const today = new Date()
  const dayStart = (value) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()
  const dayDifference = (dayStart(today) - dayStart(date)) / 86400000
  if (dayDifference === 0) return 'Today'
  if (dayDifference === 1) return 'Yesterday'
  return date.toLocaleDateString('en-IN', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
}

function orderedNotifications(notifications) {
  return [...notifications].sort((first, second) => {
    const firstTime = Date.parse(first.createdAt)
    const secondTime = Date.parse(second.createdAt)
    return (Number.isNaN(secondTime) ? -Infinity : secondTime) - (Number.isNaN(firstTime) ? -Infinity : firstTime)
  })
}

function groupNotifications(notifications) {
  const groups = new Map()
  for (const notification of orderedNotifications(notifications)) {
    const label = notificationDateGroup(notification)
    if (!groups.has(label)) groups.set(label, [])
    groups.get(label).push(notification)
  }
  return [...groups.entries()]
}

export default function Notifications() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [notifications, setNotifications] = useState(() => getNotifications())
  const [feedback, setFeedback] = useState('')

  useEffect(() => {
    const refreshNotifications = () => setNotifications(getNotifications())
    window.addEventListener('robloxie:notifications-updated', refreshNotifications)
    window.addEventListener('storage', refreshNotifications)
    return () => {
      window.removeEventListener('robloxie:notifications-updated', refreshNotifications)
      window.removeEventListener('storage', refreshNotifications)
    }
  }, [])

  function markRead(notificationId) {
    markNotificationRead(notificationId)
    setNotifications(getNotifications())
  }

  function openNotification(notification) {
    markRead(notification.id)
    if (!notification.exchangeId) {
      setFeedback('This notification does not link to an exchange.')
      return
    }

    const exchange = getExchangeForMember(notification.exchangeId, user.id)
    if (!exchange) {
      setFeedback('This exchange is no longer available to you.')
      return
    }

    navigate(`/exchange/${encodeURIComponent(notification.exchangeId)}#draw`)
  }

  function markAllRead() {
    markAllNotificationsRead()
    setNotifications(getNotifications())
    setFeedback('')
  }

  const groups = groupNotifications(notifications)
  const unreadCount = notifications.filter((notification) => !notification.read).length

  return <section className="notifications-page">
    <div className="notifications-title-row">
      <PageTitle eyebrow="YOUR LITTLE UPDATES" title="Notifications" detail="A quiet corner for the latest news from your exchanges." />
      {unreadCount > 0 && <button className="button button-secondary notifications-mark-all" type="button" onClick={markAllRead}>Mark all as read</button>}
    </div>
    <SeasonalNote motif="bell" className="notifications-seasonal-note">A little space for updates, whenever they arrive.</SeasonalNote>
    {feedback && <p className="notifications-feedback" role="status">{feedback}</p>}
    {groups.length ? <div className="notifications-groups">
      {groups.map(([label, items]) => <section className="notifications-group" key={label} aria-label={label}>
        <h2>{label}</h2>
        <div className="notifications-list">{items.map((notification) => <article className={`notification-card ${notification.read ? 'notification-read' : 'notification-unread'}`} key={notification.id}>
          <button className="notification-open" type="button" onClick={() => openNotification(notification)} aria-label={`Open notification: ${notification.title}`}>
            <span className="notification-emblem" aria-hidden="true">{notification.read ? '✦' : '✳'}</span>
            <span className="notification-copy">
              <span className="notification-card-heading"><strong>{notification.title}</strong><span className={`notification-status ${notification.read ? 'status-read' : 'status-unread'}`}>{notification.read ? 'Read' : 'Unread'}</span></span>
              <span className="notification-description">{notification.message || notification.description || 'Open to view this exchange update.'}</span>
              <time dateTime={notification.createdAt}>{notificationTime(notification)}</time>
            </span>
          </button>
          {!notification.read && <button className="notification-mark-read" type="button" onClick={() => markRead(notification.id)}>Mark as read</button>}
        </article>)}</div>
      </section>)}
    </div> : <div className="empty-state notifications-empty seasonal-empty-state">
      <SeasonalIllustration motif="snowman" className="seasonal-empty-illustration"/>
      <h3>No notifications yet</h3>
      <p>When something new happens in your exchanges, you’ll find it here.</p>
      <Link className="button button-primary" to="/dashboard">Back to your exchanges</Link>
    </div>}
  </section>
}
