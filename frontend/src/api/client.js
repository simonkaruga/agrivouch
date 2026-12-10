import axios from 'axios'

const api = axios.create({ baseURL: '/api' })

api.interceptors.request.use(cfg => {
  const token = localStorage.getItem('token')
  if (token) cfg.headers.Authorization = `Bearer ${token}`
  return cfg
})

let refreshing = null

// One refresh shared by every request that hits a 401 at the same time.
export function refreshSession() {
  refreshing ||= (async () => {
    const refreshToken = localStorage.getItem('refreshToken')
    if (!refreshToken) throw new Error('No refresh token')
    const { data } = await axios.post('/api/auth/refresh', { refreshToken })
    localStorage.setItem('token', data.token)
    localStorage.setItem('refreshToken', data.refreshToken)
    return data.token
  })().finally(() => { refreshing = null })
  return refreshing
}

function endSession() {
  localStorage.removeItem('token')
  localStorage.removeItem('refreshToken')
  localStorage.removeItem('user')
  const home = window.location.pathname.startsWith('/field') ? '/field' : '/login'
  if (window.location.pathname !== home) window.location.href = home
}

api.interceptors.response.use(
  r => r,
  async err => {
    const original = err.config
    const isAuthCall = original?.url?.startsWith('/auth/')
    if (err.response?.status === 401 && original && !original._retried && !isAuthCall) {
      original._retried = true
      try {
        const token = await refreshSession()
        original.headers.Authorization = `Bearer ${token}`
        return api(original)
      } catch {
        endSession()
      }
    }
    return Promise.reject(err)
  }
)

export default api
