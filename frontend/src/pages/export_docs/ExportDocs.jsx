import { useEffect, useState } from 'react'
import api from '../../api/client'
import NhtsExport from './NhtsExport'
import Modal from '../../components/Modal'

function StatusBadge({ status }) {
  const map = { approved: 'badge-pass', rejected: 'badge-fail', required: 'badge-warn', in_progress: 'badge-warn', submitted: 'badge-info' }
  return <span className={`badge ${map[status] || 'badge-gray'}`}>{status?.replace(/_/g, ' ')}</span>
}

const DOC_LABELS = {
  phytosanitary: 'Phytosanitary Certificate',
  certificate_of_origin: 'Certificate of Origin',
  commercial_invoice: 'Commercial Invoice',
  packing_list: 'Packing List',
  health_certificate: 'Health Certificate',
  eudr_declaration: 'EUDR Declaration',
  kephis_permit: 'KEPHIS Permit',
  kentrade_permit: 'KenTrade Permit',
  buyer_spec: 'Buyer Specification',
  other: 'Other',
}

export default function ExportDocs() {
  const [consignments, setConsignments] = useState([])
  const [documents, setDocuments] = useState([])
  const [selectedCon, setSelectedCon] = useState(null)
  const [readiness, setReadiness] = useState(null)
  const [loading, setLoading] = useState(true)
  const [showEdit, setShowEdit] = useState(null)
  const [form, setForm] = useState({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [initialising, setInitialising] = useState(false)

  const load = () => Promise.all([
    api.get('/traceability/consignments'),
    api.get('/export-docs/documents'),
  ]).then(([c, d]) => { setConsignments(c.data); setDocuments(d.data) })
  .finally(() => setLoading(false))

  useEffect(() => { load() }, [])

  const selectConsignment = async con => {
    setSelectedCon(con)
    const r = await api.get(`/export-docs/readiness/${con.id}`)
    setReadiness(r.data)
  }

  const initialise = async () => {
    setInitialising(true)
    try {
      await api.post(`/export-docs/consignments/${selectedCon.id}/initialise`)
      const r = await api.get(`/export-docs/readiness/${selectedCon.id}`)
      setReadiness(r.data)
      load()
    } finally { setInitialising(false) }
  }

  const saveDoc = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try {
      await api.patch(`/export-docs/documents/${showEdit.id}`, form)
      setShowEdit(null)
      const r = await api.get(`/export-docs/readiness/${selectedCon.id}`)
      setReadiness(r.data)
      load()
    } catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const conDocs = selectedCon ? (readiness?.documents ?? []) : []

  return (
    <div>
      <div className="page-header">
        <h1>Export Documents</h1>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '280px 1fr', gap: 20 }}>
        <div className="card" style={{ padding: 0 }}>
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--gray-200)', fontWeight: 700, fontSize: 13 }}>Consignments</div>
          {loading ? <div style={{ padding: 16 }}><div className="spinner" /></div> : consignments.length === 0 ? (
            <div className="empty-state" style={{ padding: 24 }}>No consignments yet</div>
          ) : (
            <div>
              {consignments.map(c => (
                <div key={c.id} onClick={() => selectConsignment(c)}
                  style={{ padding: '12px 16px', cursor: 'pointer', borderBottom: '1px solid var(--gray-100)', background: selectedCon?.id === c.id ? 'var(--green-light)' : 'transparent' }}>
                  <div style={{ fontWeight: 700, fontSize: 13, fontFamily: 'monospace' }}>{c.consignment_code}</div>
                  <div style={{ fontSize: 12, color: 'var(--gray-400)' }}>{c.destination} · {c.status?.replace(/_/g, ' ')}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          {!selectedCon ? (
            <div className="card"><div className="empty-state">Select a consignment to manage its documents</div></div>
          ) : (
            <div className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <div>
                  <div style={{ fontWeight: 800, fontSize: 16 }}>{selectedCon.consignment_code}</div>
                  <div style={{ fontSize: 13, color: 'var(--gray-400)' }}>{selectedCon.destination} · {selectedCon.flight_ref || 'no flight'}</div>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  {readiness && (
                    <span className={`badge ${readiness.ready ? 'badge-pass' : 'badge-warn'}`}>
                      {readiness.ready ? '✅ Ready' : `${readiness.missing?.length ?? 0} missing`}
                    </span>
                  )}
                  {(!readiness || readiness.total === 0) && (
                    <button className="btn-primary btn-sm" onClick={initialise} disabled={initialising}>
                      {initialising ? 'Creating…' : 'Initialise Checklist'}
                    </button>
                  )}
                </div>
              </div>

              {conDocs.length === 0 ? (
                <div className="empty-state">Click "Initialise Checklist" to create the required document list for this consignment.</div>
              ) : (
                <table>
                  <thead><tr><th>Document</th><th>Reference</th><th>Issued By</th><th>Issued</th><th>Expires</th><th>Status</th><th></th></tr></thead>
                  <tbody>
                    {conDocs.map(d => (
                      <tr key={d.id}>
                        <td style={{ fontWeight: 600 }}>{DOC_LABELS[d.doc_type] || d.doc_type}</td>
                        <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{d.reference_no || '—'}</td>
                        <td style={{ fontSize: 13 }}>{d.issued_by || '—'}</td>
                        <td style={{ fontSize: 13 }}>{d.issued_at ? new Date(d.issued_at).toLocaleDateString() : '—'}</td>
                        <td style={{ fontSize: 13, color: d.expires_at && new Date(d.expires_at) < new Date() ? 'var(--red)' : 'inherit' }}>
                          {d.expires_at ? new Date(d.expires_at).toLocaleDateString() : '—'}
                        </td>
                        <td><StatusBadge status={d.status} /></td>
                        <td>
                          <button className="btn-secondary btn-sm" onClick={() => { setShowEdit(d); setForm({ status: d.status, reference_no: d.reference_no || '', issued_by: d.issued_by || '', issued_at: d.issued_at || '', expires_at: d.expires_at || '', notes: d.notes || '' }); setError('') }}>
                            Update
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      </div>

      {showEdit && (
        <Modal title={`Update — ${DOC_LABELS[showEdit.doc_type]}`} onClose={() => setShowEdit(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={saveDoc}>
            <div className="form-row">
              <div className="form-group">
                <label>Status</label>
                <select value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
                  <option value="required">Required</option>
                  <option value="in_progress">In Progress</option>
                  <option value="submitted">Submitted</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>
              <div className="form-group">
                <label>Reference No</label>
                <input value={form.reference_no} onChange={e => setForm(f => ({ ...f, reference_no: e.target.value }))} />
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Issued By</label>
                <input value={form.issued_by} onChange={e => setForm(f => ({ ...f, issued_by: e.target.value }))} placeholder="e.g. KEPHIS" />
              </div>
              <div className="form-group">
                <label>Issued At</label>
                <input type="date" value={form.issued_at} onChange={e => setForm(f => ({ ...f, issued_at: e.target.value }))} />
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Expires At</label>
                <input type="date" value={form.expires_at} onChange={e => setForm(f => ({ ...f, expires_at: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>Notes</label>
                <input value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowEdit(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Update'}</button>
            </div>
          </form>
        </Modal>
      )}
      <NhtsExport />
    </div>
  )
}
