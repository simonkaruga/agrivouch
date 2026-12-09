import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

function StatusBadge({ status }) {
  const map = {
    accepted: 'badge-pass', partially_accepted: 'badge-warn',
    rejected: 'badge-fail', pending: 'badge-gray',
    pass: 'badge-pass', warn: 'badge-warn', fail: 'badge-fail',
    not_applicable: 'badge-gray', paid: 'badge-pass'
  }
  return <span className={`badge ${map[status] || 'badge-gray'}`}>{status?.replace(/_/g,' ')}</span>
}

export default function Packhouse() {
  const [tab, setTab] = useState('intake')
  const [intake, setIntake] = useState([])
  const [receipts, setReceipts] = useState([])
  const [eudrChecks, setEudrChecks] = useState([])
  const [lots, setLots] = useState([])
  const [farmers, setFarmers] = useState([])
  const [cycles, setCycles] = useState([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(null)
  const [form, setForm] = useState({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [warnings, setWarnings] = useState([])

  const load = () => Promise.all([
    api.get('/packhouse/intake'),
    api.get('/packhouse/receipts'),
    api.get('/packhouse/eudr-checks'),
    api.get('/traceability/lots'),
    api.get('/farmers'),
    api.get('/farm-ops/cycles'),
  ]).then(([i, r, e, l, f, c]) => {
    setIntake(i.data); setReceipts(r.data); setEudrChecks(e.data)
    setLots(l.data); setFarmers(f.data); setCycles(c.data)
  }).finally(() => setLoading(false))

  useEffect(() => { load() }, [])

  const saveIntake = async e => {
    e.preventDefault(); setError(''); setSaving(true); setWarnings([])
    try {
      const r = await api.post('/packhouse/intake', form)
      if (r.data.warnings?.length) setWarnings(r.data.warnings)
      else setShowModal(null)
      load()
    } catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const saveReceipt = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try { await api.post('/packhouse/receipts', form); setShowModal(null); load() }
    catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const tabs = [
    { key: 'intake', label: `Intake QC (${intake.length})` },
    { key: 'receipts', label: `Delivery Receipts (${receipts.length})` },
    { key: 'eudr', label: `EUDR Checks (${eudrChecks.length})` },
  ]

  return (
    <div>
      <div className="page-header">
        <h1>Packhouse</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          {tab === 'intake' && <button className="btn-primary btn-sm" onClick={() => { setForm({}); setError(''); setWarnings([]); setShowModal('intake') }}>+ Intake QC</button>}
          {tab === 'receipts' && <button className="btn-primary btn-sm" onClick={() => { setForm({}); setError(''); setShowModal('receipt') }}>+ Delivery Receipt</button>}
        </div>
      </div>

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
            {tab === 'intake' && (
              intake.length === 0 ? <div className="empty-state">No intake records yet</div> : (
                <table>
                  <thead><tr><th>Lot</th><th>Crop</th><th>Received</th><th>Gross (kg)</th><th>Accepted (kg)</th><th>Rejected (kg)</th><th>Dry Matter %</th><th>Defect %</th><th>Status</th></tr></thead>
                  <tbody>
                    {intake.map(i => (
                      <tr key={i.id}>
                        <td style={{ fontWeight: 700, fontFamily: 'monospace' }}>{i.lot_code}</td>
                        <td style={{ textTransform: 'capitalize' }}>{i.crop?.replace('_',' ')}</td>
                        <td style={{ fontSize: 13 }}>{new Date(i.received_at).toLocaleDateString()}</td>
                        <td>{i.gross_weight_kg}</td>
                        <td style={{ color: 'var(--green)', fontWeight: 600 }}>{i.accepted_kg ?? '—'}</td>
                        <td style={{ color: i.rejected_kg > 0 ? 'var(--red)' : 'inherit' }}>{i.rejected_kg ?? '—'}</td>
                        <td>
                          {i.dry_matter_pct ? (
                            <span style={{ color: (i.dry_matter_pct < 20 || i.dry_matter_pct > 24) ? 'var(--red)' : 'var(--green)', fontWeight: 600 }}>
                              {i.dry_matter_pct}%
                            </span>
                          ) : '—'}
                        </td>
                        <td>{i.defect_pct ? `${i.defect_pct}%` : '—'}</td>
                        <td><StatusBadge status={i.qc_status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}

            {tab === 'receipts' && (
              receipts.length === 0 ? <div className="empty-state">No delivery receipts yet</div> : (
                <table>
                  <thead><tr><th>Receipt</th><th>Farmer</th><th>Lot</th><th>Delivered</th><th>Qty (kg)</th><th>Price/kg</th><th>Total (KES)</th><th>Capacity</th><th>Payment</th></tr></thead>
                  <tbody>
                    {receipts.map(r => (
                      <tr key={r.id}>
                        <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{r.receipt_code}</td>
                        <td style={{ fontWeight: 600 }}>{r.farmer_name}</td>
                        <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{r.lot_code || '—'}</td>
                        <td style={{ fontSize: 13 }}>{new Date(r.delivered_at).toLocaleDateString()}</td>
                        <td>{r.quantity_kg}</td>
                        <td>{r.price_per_kg ?? '—'}</td>
                        <td style={{ fontWeight: 600 }}>{r.total_amount ? Number(r.total_amount).toLocaleString() : '—'}</td>
                        <td>{r.capacity_flag
                          ? <span className="badge badge-fail" title={r.capacity_detail ? `Delivered ${Number(r.capacity_detail.delivered_kg).toLocaleString()} kg this cycle; plausible maximum ${Number(r.capacity_detail.cap_kg).toLocaleString()} kg for ${r.capacity_detail.area_ha} ha of ${String(r.capacity_detail.crop).replace('_', ' ')}` : ''}>Over yield cap · spot check</span>
                          : <span className="badge badge-pass">OK</span>}</td>
                        <td><StatusBadge status={r.payment_status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}

            {tab === 'eudr' && (
              eudrChecks.length === 0 ? (
                <div className="empty-state">No EUDR checks run yet. EUDR applies to coffee plots only.</div>
              ) : (
                <table>
                  <thead><tr><th>Plot</th><th>Farm</th><th>Farmer</th><th>Area (ha)</th><th>Needs Polygon</th><th>Has Boundary</th><th>Status</th><th>Notes</th></tr></thead>
                  <tbody>
                    {eudrChecks.map(e => (
                      <tr key={e.id}>
                        <td style={{ fontWeight: 600 }}>{e.plot_name}</td>
                        <td>{e.farm_name}</td>
                        <td>{e.farmer_name}</td>
                        <td>{e.area_ha ?? '—'}</td>
                        <td>{e.needs_polygon ? '✅ Yes (≥4ha)' : '—'}</td>
                        <td>{e.has_boundary ? '✅' : '❌'}</td>
                        <td><StatusBadge status={e.status} /></td>
                        <td style={{ fontSize: 12, color: 'var(--gray-600)', maxWidth: 300 }}>{e.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}
          </>
        )}
      </div>

      {/* Intake QC Modal */}
      {showModal === 'intake' && (
        <Modal title="Packhouse Intake QC" onClose={() => setShowModal(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          {warnings.length > 0 && (
            <div className="alert-banner warn">
              {warnings.map((w, i) => <div key={i}>⚠️ {w}</div>)}
              <button className="btn-secondary btn-sm" style={{ marginTop: 8 }} onClick={() => setShowModal(null)}>Close</button>
            </div>
          )}
          {!warnings.length && (
            <form onSubmit={saveIntake}>
              <div className="form-group">
                <label>Lot *</label>
                <select value={form.lot_id || ''} onChange={e => setForm(f => ({ ...f, lot_id: e.target.value }))} required>
                  <option value="">Select lot…</option>
                  {lots.map(l => <option key={l.id} value={l.id}>{l.lot_code} — {l.crop?.replace('_',' ')} → {l.destination}</option>)}
                </select>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label>Gross Weight (kg) *</label>
                  <input type="number" step="0.1" value={form.gross_weight_kg || ''} onChange={e => setForm(f => ({ ...f, gross_weight_kg: e.target.value }))} required />
                </div>
                <div className="form-group">
                  <label>Accepted (kg)</label>
                  <input type="number" step="0.1" value={form.accepted_kg || ''} onChange={e => setForm(f => ({ ...f, accepted_kg: e.target.value }))} />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label>Rejected (kg)</label>
                  <input type="number" step="0.1" value={form.rejected_kg || ''} onChange={e => setForm(f => ({ ...f, rejected_kg: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Dry Matter % <span style={{ color: 'var(--gray-400)', fontWeight: 400 }}>(avocado)</span></label>
                  <input type="number" step="0.1" min="0" max="100" value={form.dry_matter_pct || ''} onChange={e => setForm(f => ({ ...f, dry_matter_pct: e.target.value }))} placeholder="20–24% for EU" />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label>Defect %</label>
                  <input type="number" step="0.1" min="0" max="100" value={form.defect_pct || ''} onChange={e => setForm(f => ({ ...f, defect_pct: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Grade</label>
                  <select value={form.grade || ''} onChange={e => setForm(f => ({ ...f, grade: e.target.value }))}>
                    <option value="">—</option>
                    <option value="Export Grade 1">Export Grade 1</option>
                    <option value="Export Grade 2">Export Grade 2</option>
                    <option value="Domestic">Domestic</option>
                    <option value="Reject">Reject</option>
                  </select>
                </div>
              </div>
              <div className="form-group">
                <label>Rejection Reason</label>
                <input value={form.rejection_reason || ''} onChange={e => setForm(f => ({ ...f, rejection_reason: e.target.value }))} placeholder="e.g. immature, pest damage…" />
              </div>
              <div className="modal-footer">
                <button type="button" className="btn-secondary" onClick={() => setShowModal(null)}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Record Intake'}</button>
              </div>
            </form>
          )}
        </Modal>
      )}

      {/* Delivery Receipt Modal */}
      {showModal === 'receipt' && (
        <Modal title="Delivery Receipt" onClose={() => setShowModal(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={saveReceipt}>
            <div className="form-group">
              <label>Farmer *</label>
              <select value={form.farmer_id || ''} onChange={e => setForm(f => ({ ...f, farmer_id: e.target.value, crop_cycle_id: '' }))} required>
                <option value="">Select farmer…</option>
                {farmers.map(f => <option key={f.id} value={f.id}>{f.name} — {f.phone || f.location_name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label>Crop Cycle *</label>
              <select value={form.crop_cycle_id || ''} onChange={e => setForm(f => ({ ...f, crop_cycle_id: e.target.value }))} required disabled={!form.farmer_id}>
                <option value="">{form.farmer_id ? 'Select crop cycle…' : 'Select a farmer first'}</option>
                {cycles.filter(c => c.farmer_id === form.farmer_id).map(c => (
                  <option key={c.id} value={c.id}>{c.crop?.replace('_', ' ')} — {c.plot_name} ({c.farm_name})</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label>Lot</label>
              <select value={form.lot_id || ''} onChange={e => setForm(f => ({ ...f, lot_id: e.target.value }))}>
                <option value="">None</option>
                {lots.map(l => <option key={l.id} value={l.id}>{l.lot_code}</option>)}
              </select>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Delivered At *</label>
                <input type="datetime-local" value={form.delivered_at || ''} onChange={e => setForm(f => ({ ...f, delivered_at: e.target.value }))} required />
              </div>
              <div className="form-group">
                <label>Quantity (kg) *</label>
                <input type="number" step="0.1" value={form.quantity_kg || ''} onChange={e => setForm(f => ({ ...f, quantity_kg: e.target.value }))} required />
              </div>
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Price per kg (KES)</label>
                <input type="number" step="0.01" value={form.price_per_kg || ''} onChange={e => setForm(f => ({ ...f, price_per_kg: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>Payment Due</label>
                <input type="date" value={form.payment_due_at || ''} onChange={e => setForm(f => ({ ...f, payment_due_at: e.target.value }))} />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowModal(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Issue Receipt'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
