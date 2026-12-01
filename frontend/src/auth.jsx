import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import api, { getToken, setToken } from './api'

const AuthCtx = createContext(null)
export const useAuth = () => useContext(AuthCtx)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [ready, setReady] = useState(false)

  const logout = useCallback(() => { setToken(null); setUser(null) }, [])

  useEffect(() => {
    const onExpired = () => setUser(null)
    window.addEventListener('session-expired', onExpired)
    if (!getToken()) { setReady(true); return () => window.removeEventListener('session-expired', onExpired) }
    api.get('/auth/me').then((r) => setUser(r.data)).catch(() => setToken(null)).finally(() => setReady(true))
    return () => window.removeEventListener('session-expired', onExpired)
  }, [])

  const login = async (email, password) => {
    const r = await api.post('/auth/login', { email, password })
    setToken(r.data.token)
    setUser(r.data.user)
  }
  const refresh = async () => setUser((await api.get('/auth/me')).data)

  return <AuthCtx.Provider value={{ user, ready, login, logout, refresh, isAdmin: user?.role === 'admin' }}>{children}</AuthCtx.Provider>
}
