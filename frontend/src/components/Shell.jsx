import { useEffect, useState } from 'react'
import { Navigate, NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../context/useAuth.js'
import { getUnreadNotificationCount } from '../services/notifications.js'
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
  const [unreadCount, setUnreadCount] = useState(() => getUnreadNotificationCount())

  useEffect(() => {
    const refreshUnreadCount = () => setUnreadCount(getUnreadNotificationCount())
    refreshUnreadCount()
    window.addEventListener('robloxie:notifications-updated', refreshUnreadCount)
    window.addEventListener('storage', refreshUnreadCount)
    return () => {
      window.removeEventListener('robloxie:notifications-updated', refreshUnreadCount)
      window.removeEventListener('storage', refreshUnreadCount)
    }
  }, [user?.id])

  return <div className="app-shell"><header className="topbar"><Brand to="/dashboard" /><nav><NavLink to="/dashboard">My exchanges</NavLink><NavLink to="/notifications" className="header-notifications" aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'}><span>Notifications</span>{unreadCount > 0 && <span className="notification-count-badge" aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span>}</NavLink><NavLink to="/reminders">Reminders</NavLink><NavLink to="/profile" className={({ isActive }) => `header-profile ${isActive ? 'profile-active' : ''}`} aria-label="Open your profile"><AvatarArt type={user?.avatar || 'tree'} photo={user?.avatarData} className="header-avatar"/><span>{user?.name}</span></NavLink><Button variant="quiet" onClick={logout}>Log out</Button></nav></header><main className="app-main"><Outlet /></main><footer className="footer">Made for giving a little joy. <span>✳</span></footer></div>
}

export function GuestLayout() {
  return <div className="guest-shell"><header className="topbar"><Brand /></header><main className="guest-main"><Outlet /></main><footer className="footer">A little more joy, wrapped up. <span>✳</span></footer></div>
}
