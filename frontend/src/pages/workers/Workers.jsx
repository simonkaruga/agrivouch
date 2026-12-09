import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

export default function Workers() {
  const [workers, setWorkers] = useState([])
  const [farms, setFarms] = useState([])
  const [dash, setDash] = useState({})
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [form, setForm] = useState({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const load = () => Promise.all([
    api.get('/workers/workers'),
    api.get('/workers/dashboard'),
    api.get('/farms'),
  ]).then(([w, d, f]) => { setWorkers(w.data); setDash(d.data); setFarms(f.data) })
  .finally(() => setLoading(false))

  useEffect(() => { load() }, [])

  const save = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try { await api.post('/workers/workers', form); setShowAdd(false); load() }
    catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  return (
    <div>
      <div className="page-header">
        <h1>Workers & Social</h1>
        <button className="btn-primary btn-sm" onClick={() => { setForm({}); setError(''); setShowAdd(true) }}>+ Add Worker</button>
      </div>

      <div className="stat-grid" style={{ marginBottom: 20 }}>
        {[
          { label: 'Total Workers', value: dash.total_workers },
          { label: 'Permanent', value: dash.permanent },
          { label: 'Casual', value: dash.casual },
          { label: 'PPE Issued', value: dash.ppe_issued },
          { label: 'Trained', value: dash.trained },
        ].map(s => (
          <div className="stat-card" key={s.label}>
            <div className="value" style={{ fontSize: 24 }}>{s.value ?? 0}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
      </div>

      <div className="card">
        {loading ? <div className="spinner" /> : workers.length === 0 ? (
          <div className="empty-state">No workers registered yet</div>
        ) : (
          <table>
            <thead><tr><th>Name</th><th>Farm</th><th>Role</th><th>Contract</th><th>Wage/Day</th><th>Trained</th><th>PPE</th></tr></thead>
            <tbody>
              {workers.map(w => (
                <tr key={w.id}>
                  <td style={{ fontWeight: 600 }}>{w.name}</td>
                  <td>{w.farm_name || '—'}</td>
                  <td>{w.role || '—'}</td>
                  <td><span className="badge badge-gray" style={{ textTransform: 'capitalize' }}>{w.contract_type || '—'}</span></td>
                  <td>{w.wage_per_day ? `KES ${Number(w.wage_per_day).toLocaleString()}` : '—'}</td>
                  <td style={{ fontSize: 13 }}>{w.trained_at ? new Date(w.trained_at).toLocaleDateString() : <span style={{ color: 'var(--red)' }}>Not trained</span>}</td>
                  <td>{w.ppe_issued ? <span className="badge badge-pass">Yes</span> : <span className="badge badge-fail">No</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showAdd && (
        <Modal title="Add Worker" onClose={() => setShowAdd(false)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={save}>
            <div className="form-row">
              <div className="form-group">
                <label>Name *</label>
                <input value={form.name || ''} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required />
              </div>
              <div className="form-group">
                <label>Farm</label>
                <select value={form.farm_id || ''} onChange={e => setForm(f => ({ ...f, farm_id: e.target.value }))}>
                  <option value="">Select farm…</option>
                  {farms.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Role</label>
                <input value={form.role || ''} onChange={e => setForm(f => ({ ...f, role: e.target.value }))} placeholder="e.g. Spray operator" />
              </div>
              <div className="form-group">
                <label>Contract Type</label>
                <select value={form.contract_type || ''} onChange={e => setForm(f => ({ ...f, contract_type: e.target.value }))}>
                  <option value="">Select…</option>
                  <option value="permanent">Permanent</option>
                  <option value="casual">Casual</option>
                  <option value="seasonal">Seasonal</option>
                </select>
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Start Date</label>
                <input type="date" value={form.start_date || ''} onChange={e => setForm(f => ({ ...f, start_date: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>Wage per Day (KES)</label>
                <input type="number" value={form.wage_per_day || ''} onChange={e => setForm(f => ({ ...f, wage_per_day: e.target.value }))} />
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Trained At</label>
                <input type="date" value={form.trained_at || ''} onChange={e => setForm(f => ({ ...f, trained_at: e.target.value }))} />
              </div>
              <div className="form-group">
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 20 }}>
                  <input type="checkbox" checked={form.ppe_issued || false} onChange={e => setForm(f => ({ ...f, ppe_issued: e.target.checked }))} style={{ width: 'auto' }} />
                  PPE Issued
                </label>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowAdd(false)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Add Worker'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
