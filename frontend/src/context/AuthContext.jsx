import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import * as auth from '../services/auth.js'
import { AuthContext } from './authContextValue.js'

export function AuthProvider({ children }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [user, setUser] = useState(() => auth.getSession())
  const [logoutRedirectKey, setLogoutRedirectKey] = useState(null)

  useEffect(() => {
    function syncFromStorage(event) {
      if (event.key === 'robloxie.accounts' || event.key === 'robloxie.session' || event.key === 'robloxie.exchanges' || event.key === null) {
        setLogoutRedirectKey(null)
        setUser(auth.getSession())
      }
    }
    window.addEventListener('storage', syncFromStorage)
    return () => window.removeEventListener('storage', syncFromStorage)
  }, [])

  const value = {
    user,
    logoutPending: logoutRedirectKey === location.key,
    signup: async (details) => { const next = await auth.register(details); setLogoutRedirectKey(null); setUser(next); return next },
    login: async (details) => { const next = await auth.login(details); setLogoutRedirectKey(null); setUser(next); return next },
    updateProfile: (details) => { const next = auth.updateProfile(user?.id, details); setUser(next); return next },
    logout: () => {
      auth.logout()
      setLogoutRedirectKey(location.key)
      setUser(null)
      navigate('/', { replace: true, state: null })
    },
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

