import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/useAuth.js'
import { Brand, Button } from './UI.jsx'
import { AvatarArt } from './Avatar.jsx'
import { protectedReturnTo } from '../utils/invitationLinks.js'

export function ProtectedRoute() {
  const { user } = useAuth()
  const location = useLocation()
  if (!user) return <Navigate to="/login" replace state={{ returnTo: protectedReturnTo(location) }} />
  return <Outlet />
}

export function AppShell() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  return <div className="app-shell"><header className="topbar"><Brand to="/dashboard" /><nav><NavLink to="/dashboard">My exchanges</NavLink><NavLink to="/profile" className={({ isActive }) => `header-profile ${isActive ? 'profile-active' : ''}`} aria-label="Open your profile"><AvatarArt type={user?.avatar || 'tree'} photo={user?.avatarData} className="header-avatar"/><span>{user?.name}</span></NavLink><Button variant="quiet" onClick={() => { logout(); navigate('/') }}>Log out</Button></nav></header><main className="app-main"><Outlet /></main><footer className="footer">Made for giving a little joy. <span>✳</span></footer></div>
}

export function GuestLayout() {
  return <div className="guest-shell"><header className="topbar"><Brand /><Link className="text-link" to="/dashboard">Already signed in? Dashboard →</Link></header><main className="guest-main"><Outlet /></main><footer className="footer">A little more joy, wrapped up. <span>✳</span></footer></div>
}
