import { useEffect, useState } from 'react'
import * as auth from '../services/auth.js'
import { AuthContext } from './authContextValue.js'

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => auth.getSession())
  useEffect(() => {
    function syncFromStorage(event) {
      if (event.key === 'robloxie.accounts' || event.key === 'robloxie.session' || event.key === 'robloxie.exchanges' || event.key === null) {
        setUser(auth.getSession())
      }
    }
    window.addEventListener('storage', syncFromStorage)
    return () => window.removeEventListener('storage', syncFromStorage)
  }, [])
  const value = {
    user,
    signup: async (details) => { const next = await auth.register(details); setUser(next); return next },
    login: async (details) => { const next = await auth.login(details); setUser(next); return next },
    updateProfile: (details) => { const next = auth.updateProfile(user?.id, details); setUser(next); return next },
    logout: () => { auth.logout(); setUser(null) },
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

