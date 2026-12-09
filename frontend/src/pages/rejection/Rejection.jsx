import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

function StatusBadge({ status }) {
  const map = { open: 'badge-fail', investigating: 'badge-warn', corrective_action: 'badge-warn', closed: 'badge-pass', rejection: 'badge-fail', interception: 'badge-fail', complaint: 'badge-warn', near_miss: 'badge-warn' }
  return <span className={`badge ${map[status] || 'badge-gray'}`}>{status?.replace(/_/g, ' ')}</span>
}

export default function Rejection() {
  const [incidents, setIncidents] = useState([])
  const [consignments, setConsignments] = useState([])
  const [lots, setLots] = useState([])
  const [dash, setDash] = useState({})
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(null)
  const [selected, setSelected] = useState(null)
  const [form, setForm] = useState({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const load = () => Promise.all([
    api.get('/rejection/incidents'),
    api.get('/rejection/dashboard'),
    api.get('/traceability/consignments'),
    api.get('/traceability/lots'),
  ]).then(([i, d, c, l]) => {
    setIncidents(i.data); setDash(d.data); setConsignments(c.data); setLots(l.data)
  }).finally(() => setLoading(false))

  useEffect(() => { load() }, [])

  const saveIncident = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try { await api.post('/rejection/incidents', form); setShowModal(null); load() }
    catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const updateIncident = async (id, data) => {
    await api.patch(`/rejection/incidents/${id}`, data)
    load()
  }

  return (
    <div>
      <div className="page-header">
        <h1>Rejection Forensics</h1>
        <button className="btn-primary btn-sm" onClick={() => { setForm({}); setError(''); setShowModal('incident') }}>+ Log Incident</button>
      </div>

      <div className="stat-grid" style={{ marginBottom: 20 }}>
        {[
          { label: 'Total', value: dash.total },
          { label: 'Rejections', value: dash.rejections },
          { label: 'Interceptions', value: dash.interceptions },
          { label: 'Open', value: dash.open },
          { label: 'Closed', value: dash.closed },
        ].map(s => (
          <div className="stat-card" key={s.label}>
            <div className="value" style={{ fontSize: 24, color: (s.label === 'Open' || s.label === 'Rejections' || s.label === 'Interceptions') && s.value > 0 ? 'var(--red)' : 'var(--green)' }}>{s.value ?? 0}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
      </div>

      <div className="card">
        {loading ? <div className="spinner" /> : incidents.length === 0 ? (
          <div className="empty-state">No incidents logged. Record rejections and interceptions to build the learning loop.</div>
        ) : (
          <table>
            <thead><tr><th>Type</th><th>Consignment</th><th>Lot</th><th>Description</th><th>Root Cause</th><th>Reported</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {incidents.map(i => (
                <tr key={i.id}>
                  <td><StatusBadge status={i.incident_type} /></td>
                  <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{i.consignment_code || '—'}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{i.lot_code || '—'}</td>
                  <td style={{ fontSize: 13, maxWidth: 200 }}>{i.description}</td>
                  <td style={{ fontSize: 13, maxWidth: 180, color: 'var(--gray-600)' }}>{i.root_cause || '—'}</td>
                  <td style={{ fontSize: 13 }}>{new Date(i.reported_at).toLocaleDateString()}</td>
                  <td><StatusBadge status={i.status} /></td>
                  <td>
                    {i.status !== 'closed' && (
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button className="btn-secondary btn-sm" onClick={() => { setSelected(i); setForm({ root_cause: i.root_cause || '', status: i.status }); setShowModal('update') }}>Update</button>
                        <button className="btn-secondary btn-sm" onClick={() => updateIncident(i.id, { status: 'closed' })}>Close</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showModal === 'incident' && (
        <Modal title="Log Incident" onClose={() => setShowModal(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={saveIncident}>
            <div className="form-row">
              <div className="form-group">
                <label>Type *</label>
                <select value={form.incident_type || ''} onChange={e => setForm(f => ({ ...f, incident_type: e.target.value }))} required>
                  <option value="">Select…</option>
                  <option value="rejection">Rejection</option>
                  <option value="interception">Interception</option>
                  <option value="complaint">Complaint</option>
                  <option value="near_miss">Near Miss</option>
                </select>
              </div>
              <div className="form-group">
                <label>Consignment</label>
                <select value={form.consignment_id || ''} onChange={e => setForm(f => ({ ...f, consignment_id: e.target.value }))}>
                  <option value="">None</option>
                  {consignments.map(c => <option key={c.id} value={c.id}>{c.consignment_code}</option>)}
                </select>
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Lot</label>
                <select value={form.lot_id || ''} onChange={e => setForm(f => ({ ...f, lot_id: e.target.value }))}>
                  <option value="">None</option>
                  {lots.map(l => <option key={l.id} value={l.id}>{l.lot_code}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label>Reported At</label>
                <input type="date" value={form.reported_at || ''} onChange={e => setForm(f => ({ ...f, reported_at: e.target.value }))} />
              </div>
            </div>
            <div className="form-group">
              <label>Description *</label>
              <textarea value={form.description || ''} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} rows={2} required />
            </div>
            <div className="form-group">
              <label>Root Cause</label>
              <input value={form.root_cause || ''} onChange={e => setForm(f => ({ ...f, root_cause: e.target.value }))} placeholder="e.g. chlorpyrifos applied 3 days before harvest" />
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowModal(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Log Incident'}</button>
            </div>
          </form>
        </Modal>
      )}

      {showModal === 'update' && selected && (
        <Modal title="Update Incident" onClose={() => setShowModal(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={async e => { e.preventDefault(); setSaving(true); try { await updateIncident(selected.id, form); setShowModal(null) } finally { setSaving(false) } }}>
            <div className="form-group">
              <label>Status</label>
              <select value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
                <option value="open">Open</option>
                <option value="investigating">Investigating</option>
                <option value="corrective_action">Corrective Action</option>
                <option value="closed">Closed</option>
              </select>
            </div>
            <div className="form-group">
              <label>Root Cause</label>
              <textarea value={form.root_cause} onChange={e => setForm(f => ({ ...f, root_cause: e.target.value }))} rows={3} />
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowModal(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Update'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
