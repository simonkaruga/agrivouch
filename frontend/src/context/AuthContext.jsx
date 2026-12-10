import { createContext, useContext, useState } from 'react'
import api from '../api/client'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('user')) } catch { return null }
  })

  const store = (data) => {
    localStorage.setItem('token', data.token)
    localStorage.setItem('refreshToken', data.refreshToken)
    localStorage.setItem('user', JSON.stringify(data.user))
    setUser(data.user)
    return data.user
  }
  const login = async (email, password) => store((await api.post('/auth/login', { email, password })).data)
  // Shared field phones: an officer signs in with phone + PIN, replacing whoever was signed in.
  const pinLogin = async (phone, pin) => store((await api.post('/auth/pin-login', { phone, pin })).data)

  const logout = () => {
    const refreshToken = localStorage.getItem('refreshToken')
    if (refreshToken) api.post('/auth/logout', { refreshToken }).catch(() => {})
    localStorage.removeItem('refreshToken')
    localStorage.removeItem('token')
    localStorage.removeItem('user')
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, login, pinLogin, logout }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
