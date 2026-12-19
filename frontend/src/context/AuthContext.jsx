import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import * as auth from '../services/auth.js'
import { AuthContext } from './authContextValue.js'

export function AuthProvider({ children }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [user, setUser] = useState(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [authError, setAuthError] = useState('')
  const [logoutError, setLogoutError] = useState('')
  const [logoutRedirectKey, setLogoutRedirectKey] = useState(null)

  useEffect(() => {
    let active = true
    function handleUnauthorized(event) {
      setLogoutRedirectKey(null)
      setUser(null)
      setAuthError(event.detail)
      setAuthLoading(false)
    }

    window.addEventListener('robloxie:auth-unauthorized', handleUnauthorized)
    async function restore() {
      try {
        const restoredUser = await auth.restoreSession()
        if (active) setUser(restoredUser)
      } catch (error) {
        if (active) {
          setUser(null)
          setAuthError(error.message)
        }
      } finally {
        if (active) setAuthLoading(false)
      }
    }

    void restore()
    return () => {
      active = false
      window.removeEventListener('robloxie:auth-unauthorized', handleUnauthorized)
    }
  }, [])

  const logout = () => {
    setLogoutError('')
    const request = auth.logout()
    setLogoutRedirectKey(location.key)
    setUser(null)
    navigate('/', { replace: true, state: null })
    return request.catch((error) => {
      setLogoutError(error.message)
    })
  }

  const value = {
    user,
    authLoading,
    authError,
    logoutError,
    logoutPending: logoutRedirectKey === location.key,
    clearAuthError: () => setAuthError(''),
    signup: async (details) => { const next = await auth.register(details); setLogoutRedirectKey(null); setAuthError(''); setUser(next); return next },
    login: async (details) => { const next = await auth.login(details); setLogoutRedirectKey(null); setAuthError(''); setUser(next); return next },
    updateProfile: async (changes) => {
  const next = await auth.updateProfile(changes)
  setUser(next)
  return next
},
    logout,
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

