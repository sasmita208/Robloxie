import { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../context/useAuth.js'
import { useVisiblePolling } from '../hooks/useVisiblePolling.js'
import {
  getUnreadNotificationCount,
  NOTIFICATIONS_UPDATED_EVENT,
} from '../services/notifications.js'
import { Brand, Button } from './UI.jsx'
import { AvatarArt } from './Avatar.jsx'

export function ProtectedRoute() {
  const { user, authLoading, logoutPending } = useAuth()
  if (authLoading) return <main className="auth-loading" role="status">Restoring your session…</main>
  if (!user) return <Navigate to={logoutPending ? '/' : '/login'} replace state={null} />
  return <Outlet />
}

export function AppShell() {
  const { user, logout } = useAuth()
  const [unreadResult, setUnreadResult] = useState({
    userId: null,
    count: null,
    error: '',
  })
  const latestUserIdRef = useRef(user?.id || null)
  const unreadRequestRef = useRef(null)
  const unreadRevisionRef = useRef(0)
  const unreadCount = unreadResult.userId === user?.id ? unreadResult.count : null
  const unreadError = unreadResult.userId === user?.id ? unreadResult.error : ''

  useEffect(() => {
    latestUserIdRef.current = user?.id || null
    unreadRequestRef.current = null
    unreadRevisionRef.current += 1
  }, [user?.id])

  const refreshUnreadCount = useCallback(async (force = false) => {
    const userId = user?.id
    if (!userId) return
    if (!force && unreadRequestRef.current?.userId === userId) {
      return unreadRequestRef.current.promise
    }

    const revision = unreadRevisionRef.current
    const request = getUnreadNotificationCount()
      .then((count) => {
        if (
          latestUserIdRef.current === userId
          && unreadRevisionRef.current === revision
        ) {
          setUnreadResult((current) => (
            current.userId === userId
            && current.count === count
            && current.error === ''
              ? current
              : { userId, count, error: '' }
          ))
        }
        return count
      })
      .finally(() => {
        if (unreadRequestRef.current?.promise === request) {
          unreadRequestRef.current = null
        }
      })
    unreadRequestRef.current = { userId, promise: request }
    return request
  }, [user?.id])

  const handleUnreadError = useCallback((error) => {
    if (latestUserIdRef.current === user?.id) {
      setUnreadResult((current) => ({
        userId: user?.id || null,
        count: current.userId === user?.id ? current.count : null,
        error: error.message || 'Could not load unread notifications.',
      }))
    }
  }, [user?.id])

  useEffect(() => {
    if (user?.id) void refreshUnreadCount().catch(handleUnreadError)
    const handleNotificationUpdate = () => {
      unreadRevisionRef.current += 1
      void refreshUnreadCount(true).catch(handleUnreadError)
    }
    window.addEventListener(NOTIFICATIONS_UPDATED_EVENT, handleNotificationUpdate)
    return () => {
      window.removeEventListener(NOTIFICATIONS_UPDATED_EVENT, handleNotificationUpdate)
    }
  }, [handleUnreadError, refreshUnreadCount, user?.id])

  useVisiblePolling(
    refreshUnreadCount,
    handleUnreadError,
    Boolean(user?.id),
  )

  return <div className="app-shell"><header className="topbar"><Brand to="/dashboard" /><nav><NavLink to="/dashboard">My exchanges</NavLink><NavLink to="/notifications" className="header-notifications" aria-label={unreadError ? 'Notifications, unread count unavailable' : unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'} title={unreadError || undefined}><span>Notifications</span>{unreadCount > 0 && <span className="notification-count-badge" aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span>}</NavLink><NavLink to="/reminders">Reminders</NavLink><NavLink to="/profile" className={({ isActive }) => `header-profile ${isActive ? 'profile-active' : ''}`} aria-label="Open your profile"><AvatarArt type={user?.avatar || 'tree'} photo={user?.avatarData} className="header-avatar"/><span>{user?.name}</span></NavLink><Button variant="quiet" onClick={logout}>Log out</Button></nav></header><main className="app-main"><Outlet /></main><footer className="footer">Made for giving a little joy. <span>✳</span></footer></div>
}

export function GuestLayout() {
  return <div className="guest-shell"><header className="topbar"><Brand /></header><main className="guest-main"><Outlet /></main><footer className="footer">A little more joy, wrapped up. <span>✳</span></footer></div>
}
