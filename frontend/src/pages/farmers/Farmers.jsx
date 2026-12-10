import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'
import FarmerDetail from './FarmerDetail'

export default function Farmers() {
  const [farmers, setFarmers] = useState([])
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [form, setForm] = useState({ name: '', phone: '', national_id: '', language: 'sw', location_name: '' })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(null)

  const load = () => api.get('/farmers').then(r => setFarmers(r.data)).finally(() => setLoading(false))
  useEffect(() => { load() }, [])

  const save = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try {
      await api.post('/farmers', form)
      setShowAdd(false)
      setForm({ name: '', phone: '', national_id: '', language: 'sw', location_name: '' })
      load()
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save')
    } finally { setSaving(false) }
  }

  const filtered = farmers.filter(f =>
    f.name.toLowerCase().includes(search.toLowerCase()) ||
    f.phone?.includes(search) ||
    f.location_name?.toLowerCase().includes(search.toLowerCase())
  )

  return (
    <div>
      <div className="page-header">
        <h1>Farmers ({farmers.length})</h1>
        <button className="btn-primary" onClick={() => setShowAdd(true)}>+ Register Farmer</button>
      </div>

      <div className="card">
        <div style={{ marginBottom: 16 }}>
          <input placeholder="Search by name, phone or location…" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        {loading ? <div className="spinner" /> : filtered.length === 0 ? (
          <div className="empty-state">No farmers registered yet</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th><th>Phone</th><th>Location</th><th>Language</th><th>Farms</th><th>Registered</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(f => (
                <tr key={f.id} onClick={() => setOpen(f)} style={{ cursor: 'pointer' }} title="Open farmer details and messages">
                  <td style={{ fontWeight: 600 }}>{f.name}</td>
                  <td>{f.phone || '—'}</td>
                  <td>{f.location_name || '—'}</td>
                  <td><span className="badge badge-gray">{f.language === 'sw' ? 'Swahili' : 'English'}</span></td>
                  <td>{f.farm_count}</td>
                  <td style={{ color: 'var(--gray-400)', fontSize: 13 }}>{new Date(f.created_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {open && <FarmerDetail farmerId={open.id} name={open.name} onClose={() => setOpen(null)} />}

      {showAdd && (
        <Modal title="Register Farmer" onClose={() => setShowAdd(false)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={save}>
            <div className="form-group">
              <label>Full Name *</label>
              <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required />
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Phone</label>
                <input value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="+254…" />
              </div>
              <div className="form-group">
                <label>National ID</label>
                <input value={form.national_id} onChange={e => setForm(f => ({ ...f, national_id: e.target.value }))} />
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Location</label>
                <input value={form.location_name} onChange={e => setForm(f => ({ ...f, location_name: e.target.value }))} placeholder="Village / County" />
              </div>
              <div className="form-group">
                <label>Language</label>
                <select value={form.language} onChange={e => setForm(f => ({ ...f, language: e.target.value }))}>
                  <option value="sw">Swahili</option>
                  <option value="en">English</option>
                </select>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowAdd(false)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Register'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
