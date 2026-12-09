import { useEffect, useState } from 'react'
import api from '../../api/client'
import AuditPack from './AuditPack'
import Modal from '../../components/Modal'

function StatusBadge({ status }) {
  const map = { passed: 'badge-pass', failed: 'badge-fail', in_progress: 'badge-warn', corrective_action: 'badge-warn', submitted: 'badge-info', open: 'badge-fail', closed: 'badge-pass', verified: 'badge-pass', minor: 'badge-warn', major: 'badge-warn', critical: 'badge-fail' }
  return <span className={`badge ${map[status] || 'badge-gray'}`}>{status?.replace(/_/g, ' ')}</span>
}

export default function Certification() {
  const [tab, setTab] = useState('assessments')
  const [assessments, setAssessments] = useState([])
  const [ncs, setNcs] = useState([])
  const [checklists, setChecklists] = useState([])
  const [farms, setFarms] = useState([])
  const [dash, setDash] = useState({})
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(null)
  const [form, setForm] = useState({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const load = () => Promise.all([
    api.get('/certification/assessments'),
    api.get('/certification/non-conformances'),
    api.get('/certification/checklists'),
    api.get('/certification/dashboard'),
    api.get('/farms'),
  ]).then(([a, n, c, d, f]) => {
    setAssessments(a.data); setNcs(n.data); setChecklists(c.data)
    setDash(d.data); setFarms(f.data)
  }).finally(() => setLoading(false))

  useEffect(() => { load() }, [])

  const saveAssessment = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try { await api.post('/certification/assessments', form); setShowModal(null); load() }
    catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const saveNC = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try { await api.post('/certification/non-conformances', form); setShowModal(null); load() }
    catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const closeNC = async id => {
    await api.patch(`/certification/non-conformances/${id}`, { status: 'closed' })
    load()
  }

  return (
    <div>
      <div className="page-header">
        <h1>Certification & Audit</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          {tab === 'assessments' && <button className="btn-primary btn-sm" onClick={() => { setForm({}); setError(''); setShowModal('assessment') }}>+ New Assessment</button>}
          {tab === 'ncs' && <button className="btn-primary btn-sm" onClick={() => { setForm({}); setError(''); setShowModal('nc') }}>+ Non-Conformance</button>}
        </div>
      </div>

      <AuditPack farms={farms} />

      <div className="stat-grid" style={{ marginBottom: 20 }}>
        {[
          { label: 'Assessments', value: dash.total_assessments },
          { label: 'Passed', value: dash.passed },
          { label: 'Failed', value: dash.failed },
          { label: 'Open NCs', value: dash.open_ncs },
          { label: 'Critical NCs', value: dash.critical_ncs },
        ].map(s => (
          <div className="stat-card" key={s.label}>
            <div className="value" style={{ fontSize: 24, color: (s.label === 'Open NCs' || s.label === 'Critical NCs') && s.value > 0 ? 'var(--red)' : 'var(--green)' }}>{s.value ?? 0}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 4, marginBottom: 20 }}>
        {[
          { key: 'assessments', label: `Assessments (${assessments.length})` },
          { key: 'ncs', label: `Non-Conformances (${ncs.length})` },
          { key: 'checklists', label: `Checklists (${checklists.length})` },
        ].map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{ background: tab === t.key ? 'var(--green)' : 'var(--white)', color: tab === t.key ? '#fff' : 'var(--gray-600)', border: '1px solid var(--gray-200)', borderRadius: 6, padding: '8px 16px', fontSize: 13, fontWeight: 600 }}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="card">
        {loading ? <div className="spinner" /> : (
          <>
            {tab === 'assessments' && (
              assessments.length === 0 ? <div className="empty-state">No assessments yet. Start one to track GlobalG.A.P. or PFA compliance.</div> : (
                <table>
                  <thead><tr><th>Farm</th><th>Standard</th><th>Checklist</th><th>Assessor</th><th>Score</th><th>Status</th><th>Valid Until</th></tr></thead>
                  <tbody>
                    {assessments.map(a => (
                      <tr key={a.id}>
                        <td style={{ fontWeight: 600 }}>{a.farm_name || '—'}</td>
                        <td><span className="badge badge-info">{a.standard?.replace(/_/g, ' ')}</span></td>
                        <td style={{ fontSize: 13 }}>{a.checklist_name}</td>
                        <td style={{ fontSize: 13 }}>{a.assessor_name}</td>
                        <td style={{ fontWeight: 700, color: a.score_pct >= 80 ? 'var(--green)' : a.score_pct >= 50 ? 'var(--amber)' : 'var(--red)' }}>
                          {a.score_pct ? `${a.score_pct}%` : '—'}
                        </td>
                        <td><StatusBadge status={a.status} /></td>
                        <td style={{ fontSize: 13 }}>{a.valid_until ? new Date(a.valid_until).toLocaleDateString() : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}

            {tab === 'ncs' && (
              ncs.length === 0 ? <div className="empty-state">No non-conformances recorded</div> : (
                <table>
                  <thead><tr><th>Farm</th><th>Item</th><th>Severity</th><th>Description</th><th>Due</th><th>Status</th><th></th></tr></thead>
                  <tbody>
                    {ncs.map(n => (
                      <tr key={n.id}>
                        <td style={{ fontWeight: 600 }}>{n.farm_name || '—'}</td>
                        <td style={{ fontSize: 13, fontFamily: 'monospace' }}>{n.checklist_item}</td>
                        <td><StatusBadge status={n.severity} /></td>
                        <td style={{ fontSize: 13, maxWidth: 240 }}>{n.description}</td>
                        <td style={{ fontSize: 13, color: n.due_date && new Date(n.due_date) < new Date() ? 'var(--red)' : 'inherit' }}>
                          {n.due_date ? new Date(n.due_date).toLocaleDateString() : '—'}
                        </td>
                        <td><StatusBadge status={n.status} /></td>
                        <td>
                          {n.status === 'open' && (
                            <button className="btn-secondary btn-sm" onClick={() => closeNC(n.id)}>Close</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}

            {tab === 'checklists' && (
              checklists.length === 0 ? <div className="empty-state">No checklists yet</div> : (
                <table>
                  <thead><tr><th>Name</th><th>Standard</th><th>Crop</th><th>Version</th><th>Items</th></tr></thead>
                  <tbody>
                    {checklists.map(c => (
                      <tr key={c.id}>
                        <td style={{ fontWeight: 600 }}>{c.name}</td>
                        <td><span className="badge badge-info">{c.standard?.replace(/_/g, ' ')}</span></td>
                        <td style={{ textTransform: 'capitalize' }}>{c.crop?.replace('_', ' ') || 'All crops'}</td>
                        <td>{c.version}</td>
                        <td>{c.items?.length ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}
          </>
        )}
      </div>

      {showModal === 'assessment' && (
        <Modal title="New Audit Assessment" onClose={() => setShowModal(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={saveAssessment}>
            <div className="form-group">
              <label>Farm *</label>
              <select value={form.farm_id || ''} onChange={e => setForm(f => ({ ...f, farm_id: e.target.value }))} required>
                <option value="">Select farm…</option>
                {farms.map(f => <option key={f.id} value={f.id}>{f.name} — {f.farmer_name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label>Checklist *</label>
              <select value={form.checklist_id || ''} onChange={e => setForm(f => ({ ...f, checklist_id: e.target.value }))} required>
                <option value="">Select checklist…</option>
                {checklists.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Assessment Date</label>
                <input type="date" value={form.assessed_at || ''} onChange={e => setForm(f => ({ ...f, assessed_at: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>Valid Until</label>
                <input type="date" value={form.valid_until || ''} onChange={e => setForm(f => ({ ...f, valid_until: e.target.value }))} />
              </div>
            </div>
            <div className="form-group">
              <label>Notes</label>
              <textarea value={form.notes || ''} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} />
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowModal(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Create Assessment'}</button>
            </div>
          </form>
        </Modal>
      )}

      {showModal === 'nc' && (
        <Modal title="Record Non-Conformance" onClose={() => setShowModal(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={saveNC}>
            <div className="form-group">
              <label>Farm</label>
              <select value={form.farm_id || ''} onChange={e => setForm(f => ({ ...f, farm_id: e.target.value }))}>
                <option value="">Select farm…</option>
                {farms.map(f => <option key={f.id} value={f.id}>{f.name} — {f.farmer_name}</option>)}
              </select>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Checklist Item *</label>
                <input value={form.checklist_item || ''} onChange={e => setForm(f => ({ ...f, checklist_item: e.target.value }))} placeholder="e.g. CB1" required />
              </div>
              <div className="form-group">
                <label>Severity *</label>
                <select value={form.severity || ''} onChange={e => setForm(f => ({ ...f, severity: e.target.value }))} required>
                  <option value="">Select…</option>
                  <option value="minor">Minor</option>
                  <option value="major">Major</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
            </div>
            <div className="form-group">
              <label>Description *</label>
              <textarea value={form.description || ''} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} rows={2} required />
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Corrective Action</label>
                <input value={form.corrective_action || ''} onChange={e => setForm(f => ({ ...f, corrective_action: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>Due Date</label>
                <input type="date" value={form.due_date || ''} onChange={e => setForm(f => ({ ...f, due_date: e.target.value }))} />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowModal(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Record NC'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
