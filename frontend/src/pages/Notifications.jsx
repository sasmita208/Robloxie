import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { PageTitle } from '../components/UI.jsx'
import { SeasonalIllustration, SeasonalNote } from '../components/SeasonalIllustrations.jsx'
import { useAuth } from '../context/useAuth.js'
import { useVisiblePolling } from '../hooks/useVisiblePolling.js'
import { getBackendGroup } from '../services/groups.js'
import {
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../services/notifications.js'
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
  const currentUserId = user?.id || null
  const [notificationState, setNotificationState] = useState({
    userId: null,
    notifications: [],
    status: 'loading',
    error: '',
  })
  const [feedbackState, setFeedbackState] = useState({ userId: null, message: '' })
  const [pendingState, setPendingState] = useState({ userId: null, ids: new Set() })
  const [markAllState, setMarkAllState] = useState({ userId: null, pending: false })
  const latestUserIdRef = useRef(currentUserId)
  const refreshRequestRef = useRef(null)
  const notificationRevisionRef = useRef(0)
  const currentNotificationState = notificationState.userId === currentUserId
    ? notificationState
    : { notifications: [], status: 'loading', error: '' }
  const notifications = currentNotificationState.notifications
  const loadState = currentNotificationState.status
  const loadError = currentNotificationState.error
  const feedback = feedbackState.userId === currentUserId ? feedbackState.message : ''
  const pendingIds = pendingState.userId === currentUserId ? pendingState.ids : new Set()
  const markingAll = markAllState.userId === currentUserId && markAllState.pending

  useEffect(() => {
    latestUserIdRef.current = currentUserId
    refreshRequestRef.current = null
    notificationRevisionRef.current += 1
  }, [currentUserId])

  const refresh = useCallback(async () => {
    const userId = currentUserId
    if (!userId) return
    if (refreshRequestRef.current?.userId === userId) {
      return refreshRequestRef.current.promise
    }

    const revision = notificationRevisionRef.current
    const request = getNotifications()
      .then((result) => {
        if (
          latestUserIdRef.current === userId
          && notificationRevisionRef.current === revision
        ) {
          setNotificationState((current) => (
            current.userId === userId
            && current.status === 'loaded'
            && current.error === ''
            && JSON.stringify(current.notifications) === JSON.stringify(result)
              ? current
              : { userId, notifications: result, status: 'loaded', error: '' }
          ))
          setFeedbackState({ userId, message: '' })
        }
        return result
      })
      .finally(() => {
        if (refreshRequestRef.current?.promise === request) {
          refreshRequestRef.current = null
        }
      })

    refreshRequestRef.current = { userId, promise: request }
    return request
  }, [currentUserId])

  const handleRefreshError = useCallback((error) => {
    const userId = currentUserId
    if (latestUserIdRef.current === userId) {
      const message = error.message || 'Could not load notifications.'
      setNotificationState((current) => {
        const sameUser = current.userId === userId
        return {
          userId,
          notifications: sameUser ? current.notifications : [],
          status: sameUser && current.status === 'loaded' ? 'loaded' : 'error',
          error: message,
        }
      })
      setFeedbackState({ userId, message })
    }
  }, [currentUserId])

  useEffect(() => {
    if (currentUserId) void refresh().catch(handleRefreshError)
  }, [currentUserId, handleRefreshError, refresh])

  useVisiblePolling(refresh, handleRefreshError, Boolean(currentUserId))

  function changePending(notificationId, pending) {
    setPendingState((current) => {
      const next = new Set(current.userId === currentUserId ? current.ids : [])
      if (pending) next.add(notificationId)
      else next.delete(notificationId)
      return { userId: currentUserId, ids: next }
    })
  }

  async function markRead(notificationId) {
    if (pendingIds.has(notificationId)) return false
    changePending(notificationId, true)
    setFeedbackState({ userId: currentUserId, message: '' })
    try {
      const updated = await markNotificationRead(notificationId)
      notificationRevisionRef.current += 1
      setNotificationState((current) => {
        if (current.userId !== currentUserId) return current
        return {
          ...current,
          notifications: current.notifications.map((notification) => (
            notification.id === notificationId ? updated : notification
          )),
        }
      })
      return true
    } catch (error) {
      setFeedbackState({
        userId: currentUserId,
        message: error.message || 'Could not mark this notification as read.',
      })
      return false
    } finally {
      changePending(notificationId, false)
    }
  }

    async function openNotification(notification) {
    setFeedbackState({ userId: currentUserId, message: '' })
    if (!notification.read && !await markRead(notification.id)) return

    if (notification.type === 'exchange_disbanded') {
      navigate('/dashboard')
      return
    }

    try {
      await getBackendGroup(notification.groupId)
      navigate(notification.href)
    } catch (error) {
      setFeedbackState({
        userId: currentUserId,
        message: error.message || 'This exchange is no longer available to you.',
      })
    }
  }

  async function markAllRead() {
    if (markingAll) return
    setMarkAllState({ userId: currentUserId, pending: true })
    setFeedbackState({ userId: currentUserId, message: '' })
    try {
      await markAllNotificationsRead()
      notificationRevisionRef.current += 1
      setNotificationState((current) => {
        if (current.userId !== currentUserId) return current
        return {
          ...current,
          notifications: current.notifications.map((notification) => (
            notification.read ? notification : { ...notification, read: true }
          )),
        }
      })
    } catch (error) {
      setFeedbackState({
        userId: currentUserId,
        message: error.message || 'Could not mark all notifications as read.',
      })
    } finally {
      setMarkAllState({ userId: currentUserId, pending: false })
    }
  }

  const groups = groupNotifications(notifications)
  const unreadCount = notifications.filter((notification) => !notification.read).length

  return <section className="notifications-page">
    <div className="notifications-title-row">
      <PageTitle eyebrow="YOUR LITTLE UPDATES" title="Notifications" detail="A quiet corner for the latest news from your exchanges." />
      {unreadCount > 0 && <button className="button button-secondary notifications-mark-all" type="button" onClick={markAllRead} disabled={markingAll}>{markingAll ? 'Marking…' : 'Mark all as read'}</button>}
    </div>
    <SeasonalNote motif="bell" className="notifications-seasonal-note">A little space for updates, whenever they arrive.</SeasonalNote>
    {feedback && loadState !== 'error' && <p className="notifications-feedback" role="alert">{feedback}</p>}
    {loadState === 'loading' ? <p role="status">Loading notifications…</p>
      : loadState === 'error' ? <div className="notifications-feedback" role="alert">
        <p>{loadError}</p>
        <button className="button button-secondary" type="button" onClick={() => void refresh().catch(handleRefreshError)}>Try again</button>
      </div>
        : groups.length ? <div className="notifications-groups">
      {groups.map(([label, items]) => <section className="notifications-group" key={label} aria-label={label}>
        <h2>{label}</h2>
        <div className="notifications-list">{items.map((notification) => <article className={`notification-card ${notification.read ? 'notification-read' : 'notification-unread'}`} key={notification.id}>
          <button className="notification-open" type="button" onClick={() => void openNotification(notification)} aria-label={`Open notification: ${notification.title}`}>
            <span className="notification-emblem" aria-hidden="true">{notification.read ? '✦' : '✳'}</span>
            <span className="notification-copy">
              <span className="notification-card-heading"><strong>{notification.title}</strong><span className={`notification-status ${notification.read ? 'status-read' : 'status-unread'}`}>{notification.read ? 'Read' : 'Unread'}</span></span>
              <span className="notification-description">{notification.message}</span>
              <time dateTime={notification.createdAt}>{notificationTime(notification)}</time>
            </span>
          </button>
          {!notification.read && <button className="notification-mark-read" type="button" onClick={() => void markRead(notification.id)} disabled={pendingIds.has(notification.id)}>{pendingIds.has(notification.id) ? 'Marking…' : 'Mark as read'}</button>}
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
