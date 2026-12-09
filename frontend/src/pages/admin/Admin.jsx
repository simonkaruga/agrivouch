import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

export default function Admin() {
  const [tab, setTab] = useState('users')
  const [users, setUsers] = useState([])
  const [auditLog, setAuditLog] = useState([])
  const [anomalies, setAnomalies] = useState([])
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'field_officer', phone: '' })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [dispatching, setDispatching] = useState(false)
  const [dispatchResult, setDispatchResult] = useState(null)

  const load = () => Promise.all([
    api.get('/admin/users'),
    api.get('/admin/audit-log'),
    api.get('/anti-fraud/anomalies'),
  ]).then(([u, a, an]) => { setUsers(u.data); setAuditLog(a.data); setAnomalies(an.data?.anomalies ?? []) })
  .finally(() => setLoading(false))

  useEffect(() => { load() }, [])

  const saveUser = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try { await api.post('/admin/users', form); setShowAdd(false); load() }
    catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const dispatch = async () => {
    setDispatching(true)
    try { const r = await api.post('/admin/alerts/dispatch'); setDispatchResult(r.data) }
    finally { setDispatching(false) }
  }

  const tabs = [
    { key: 'users', label: 'Users' },
    { key: 'audit', label: 'Audit Log' },
    { key: 'anomalies', label: `Anomalies ${anomalies.length > 0 ? `(${anomalies.length})` : ''}` },
  ]

  return (
    <div>
      <div className="page-header">
        <h1>Admin</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn-secondary btn-sm" onClick={dispatch} disabled={dispatching}>
            {dispatching ? 'Dispatching…' : '📤 Dispatch Alerts'}
          </button>
          {tab === 'users' && <button className="btn-primary btn-sm" onClick={() => { setForm({ name:'',email:'',password:'',role:'field_officer',phone:'' }); setError(''); setShowAdd(true) }}>+ Add User</button>}
        </div>
      </div>

      {dispatchResult && (
        <div className="alert-banner success" style={{ marginBottom: 16 }}>
          Dispatched {dispatchResult.dispatched} alerts
        </div>
      )}

      <div style={{ display: 'flex', gap: 4, marginBottom: 20 }}>
        {tabs.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{ background: tab === t.key ? 'var(--green)' : 'var(--white)', color: tab === t.key ? '#fff' : 'var(--gray-600)', border: '1px solid var(--gray-200)', borderRadius: 6, padding: '8px 16px', fontSize: 13, fontWeight: 600 }}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="card">
        {loading ? <div className="spinner" /> : (
          <>
            {tab === 'users' && (
              <table>
                <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Role</th><th>Status</th><th>Created</th></tr></thead>
                <tbody>
                  {users.map(u => (
                    <tr key={u.id}>
                      <td style={{ fontWeight: 600 }}>{u.name}</td>
                      <td>{u.email}</td>
                      <td>{u.phone || '—'}</td>
                      <td><span className="badge badge-gray" style={{ textTransform: 'capitalize' }}>{u.role.replace('_',' ')}</span></td>
                      <td><span className={`badge ${u.is_active ? 'badge-pass' : 'badge-fail'}`}>{u.is_active ? 'Active' : 'Inactive'}</span></td>
                      <td style={{ fontSize: 13, color: 'var(--gray-400)' }}>{new Date(u.created_at).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {tab === 'audit' && (
              auditLog.length === 0 ? <div className="empty-state">No audit entries yet</div> : (
                <table>
                  <thead><tr><th>Actor</th><th>Action</th><th>Entity</th><th>Time</th></tr></thead>
                  <tbody>
                    {auditLog.map(a => (
                      <tr key={a.id}>
                        <td style={{ fontWeight: 600 }}>{a.actor_name || '—'}</td>
                        <td><span className="badge badge-gray">{a.action}</span></td>
                        <td style={{ fontSize: 13 }}>{a.entity} {a.entity_id ? `(${a.entity_id.slice(0,8)}…)` : ''}</td>
                        <td style={{ fontSize: 13, color: 'var(--gray-400)' }}>{new Date(a.created_at).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}

            {tab === 'anomalies' && (
              anomalies.length === 0 ? <div className="empty-state">No anomalies detected 🎉</div> : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {anomalies.map((a, i) => (
                    <div key={i} style={{
                      padding: '12px 16px', borderRadius: 6,
                      background: a.severity === 'high' ? 'var(--red-light)' : 'var(--amber-light)',
                      borderLeft: `4px solid ${a.severity === 'high' ? 'var(--red)' : 'var(--amber)'}`
                    }}>
                      <div style={{ fontWeight: 700, marginBottom: 4, textTransform: 'capitalize' }}>
                        {a.type.replace(/_/g,' ')} — <span style={{ fontWeight: 400, fontSize: 13 }}>{a.record.farmer_name}</span>
                      </div>
                      <div style={{ fontSize: 13, color: 'var(--gray-600)' }}>
                        {JSON.stringify(a.record, null, 0).slice(0, 200)}
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}
          </>
        )}
      </div>

      {showAdd && (
        <Modal title="Add User" onClose={() => setShowAdd(false)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={saveUser}>
            <div className="form-group">
              <label>Full Name *</label>
              <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required />
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Email *</label>
                <input type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} required />
              </div>
              <div className="form-group">
                <label>Phone</label>
                <input value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="+254…" />
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Password *</label>
                <input type="password" value={form.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))} required minLength={8} />
              </div>
              <div className="form-group">
                <label>Role *</label>
                <select value={form.role} onChange={e => setForm(f => ({ ...f, role: e.target.value }))}>
                  <option value="field_officer">Field Officer</option>
                  <option value="exporter_manager">Exporter Manager</option>
                  <option value="compliance_manager">Compliance Manager</option>
                  <option value="packhouse">Packhouse</option>
                  <option value="auditor">Auditor</option>
                  <option value="buyer">Buyer</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowAdd(false)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Add User'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
