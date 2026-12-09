import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'

export default function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ email: '', password: '' })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async e => {
    e.preventDefault()
    setError(''); setLoading(true)
    try {
      await login(form.email, form.password)
      navigate('/')
    } catch (err) {
      setError(err.response?.data?.error || 'Login failed')
    } finally { setLoading(false) }
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--gray-50)' }}>
      <div style={{ width: '100%', maxWidth: 400 }}>
        <div style={{ textAlign: 'center', marginBottom: 32 }}>
          <div style={{ fontSize: 40 }}>🌿</div>
          <h1 style={{ fontSize: 28, fontWeight: 800, color: 'var(--green-dark)', marginTop: 8 }}>Agrivouch</h1>
          <p style={{ color: 'var(--gray-600)', marginTop: 4 }}>Vouched from farm to destination</p>
        </div>
        <div className="card">
          <h2 style={{ marginBottom: 20, fontSize: 18 }}>Sign in</h2>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={submit}>
            <div className="form-group">
              <label>Email</label>
              <input type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} required autoFocus />
            </div>
            <div className="form-group">
              <label>Password</label>
              <input type="password" value={form.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))} required />
            </div>
            <button type="submit" className="btn-primary" style={{ width: '100%', marginTop: 8 }} disabled={loading}>
              {loading ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
          <p style={{ marginTop: 16, fontSize: 13, color: 'var(--gray-400)', textAlign: 'center' }}>
            Demo: admin@agrivouch.com / Admin1234!
          </p>
        </div>
      </div>
    </div>
  )
}
