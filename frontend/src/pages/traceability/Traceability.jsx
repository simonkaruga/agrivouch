import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'
import ReleasePanel from '../../components/ReleasePanel'

function StatusBadge({ status }) {
  const map = {
    open: 'badge-gray', packed: 'badge-info', dispatched: 'badge-warn',
    delivered: 'badge-pass', rejected: 'badge-fail',
    preparing: 'badge-gray', documents_ready: 'badge-info',
    cleared: 'badge-pass', in_transit: 'badge-warn'
  }
  return <span className={`badge ${map[status] || 'badge-gray'}`}>{status.replace('_',' ')}</span>
}

export default function Traceability() {
  const [tab, setTab] = useState('lots')
  const [lots, setLots] = useState([])
  const [consignments, setConsignments] = useState([])
  const [harvests, setHarvests] = useState([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(null)
  const [form, setForm] = useState({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [recall, setRecall] = useState(null)
  const [recallCode, setRecallCode] = useState('')
  const [recalling, setRecalling] = useState(false)
  const [linkTarget, setLinkTarget] = useState(null) // { type: 'lot'|'consignment', item }
  const [selectedIds, setSelectedIds] = useState([])
  const [releaseTarget, setReleaseTarget] = useState(null) // { kind: 'lot'|'consignment', id, code }

  const load = () => Promise.all([
    api.get('/traceability/lots'),
    api.get('/traceability/consignments'),
    api.get('/farm-ops/harvests'),
  ]).then(([l, c, h]) => { setLots(l.data); setConsignments(c.data); setHarvests(h.data) }).finally(() => setLoading(false))

  useEffect(() => { load() }, [])

  const saveLot = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try { await api.post('/traceability/lots', form); setShowModal(null); load() }
    catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const saveConsignment = async e => {
    e.preventDefault(); setError(''); setSaving(true)
    try { await api.post('/traceability/consignments', form); setShowModal(null); load() }
    catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const linkHarvests = async () => {
    if (!selectedIds.length) return
    setSaving(true)
    try {
      await api.post(`/traceability/lots/${linkTarget.item.id}/harvests`, { harvest_ids: selectedIds })
      setLinkTarget(null); setSelectedIds([]); load()
    } catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const linkLots = async () => {
    if (!selectedIds.length) return
    setSaving(true)
    try {
      await api.post(`/traceability/consignments/${linkTarget.item.id}/lots`, { lot_ids: selectedIds })
      setLinkTarget(null); setSelectedIds([]); load()
    } catch (err) { setError(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const toggleId = id => setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])

  const runRecall = async () => {
    if (!recallCode.trim()) return
    setRecalling(true); setRecall(null)
    try { const r = await api.get(`/traceability/recall/${recallCode.trim()}`); setRecall(r.data) }
    catch { setRecall({ error: 'Lot not found' }) }
    finally { setRecalling(false) }
  }

  return (
    <div>
      <div className="page-header">
        <h1>Traceability</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn-secondary btn-sm" onClick={() => { setForm({}); setError(''); setShowModal('lot') }}>+ New Lot</button>
          <button className="btn-primary btn-sm" onClick={() => { setForm({}); setError(''); setShowModal('consignment') }}>+ New Consignment</button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 4, marginBottom: 20 }}>
        {['lots','consignments','recall'].map(t => (
          <button key={t} onClick={() => setTab(t)}
            style={{ background: tab === t ? 'var(--green)' : 'var(--white)', color: tab === t ? '#fff' : 'var(--gray-600)', border: '1px solid var(--gray-200)', borderRadius: 6, padding: '8px 16px', fontSize: 13, fontWeight: 600, textTransform: 'capitalize' }}>
            {t === 'recall' ? '🔍 Mock Recall' : t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      <div className="card">
        {loading ? <div className="spinner" /> : (
          <>
            {tab === 'lots' && (
              lots.length === 0 ? <div className="empty-state">No lots created yet</div> : (
                <table>
                  <thead><tr><th>Lot Code</th><th>Crop</th><th>Destination</th><th>Qty (kg)</th><th>Vouch Score</th><th>Status</th><th>Harvests</th><th>Created</th><th></th></tr></thead>
                  <tbody>
                    {lots.map(l => (
                      <tr key={l.id}>
                        <td style={{ fontWeight: 700, fontFamily: 'monospace' }}>{l.lot_code}</td>
                        <td style={{ textTransform: 'capitalize' }}>{l.crop.replace('_',' ')}</td>
                        <td><span className="badge badge-info">{l.destination}</span></td>
                        <td>{l.quantity_kg || '—'}</td>
                        <td>
                          <span style={{ fontWeight: 800, color: !l.vouch_score ? 'var(--gray-400)' : l.vouch_score >= 80 ? 'var(--green)' : l.vouch_score >= 50 ? 'var(--amber)' : 'var(--red)' }}>
                            {l.vouch_score ?? '—'}
                          </span>
                        </td>
                        <td><StatusBadge status={l.status} /></td>
                        <td>{l.harvest_count}</td>
                        <td style={{ fontSize: 13, color: 'var(--gray-400)' }}>{new Date(l.created_at).toLocaleDateString()}</td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button className="btn-secondary btn-sm" onClick={() => { setLinkTarget({ type: 'lot', item: l }); setSelectedIds([]); setError('') }}>Link Harvests</button>
                            <button className="btn-primary btn-sm" onClick={() => setReleaseTarget({ kind: 'lot', id: l.id, code: l.lot_code })}>Release</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}

            {tab === 'consignments' && (
              consignments.length === 0 ? <div className="empty-state">No consignments yet</div> : (
                <table>
                  <thead><tr><th>Code</th><th>Destination</th><th>Flight</th><th>Departure</th><th>Lots</th><th>Avg Score</th><th>Status</th><th></th></tr></thead>
                  <tbody>
                    {consignments.map(c => (
                      <tr key={c.id}>
                        <td style={{ fontWeight: 700, fontFamily: 'monospace' }}>{c.consignment_code}</td>
                        <td><span className="badge badge-info">{c.destination}</span></td>
                        <td>{c.flight_ref || '—'}</td>
                        <td style={{ fontSize: 13 }}>{c.departure_at ? new Date(c.departure_at).toLocaleDateString() : '—'}</td>
                        <td>{c.lot_count}</td>
                        <td style={{ fontWeight: 800, color: !c.avg_vouch_score ? 'var(--gray-400)' : c.avg_vouch_score >= 80 ? 'var(--green)' : 'var(--amber)' }}>
                          {c.avg_vouch_score ?? '—'}
                        </td>
                        <td><StatusBadge status={c.status} /></td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button className="btn-secondary btn-sm" onClick={() => { setLinkTarget({ type: 'consignment', item: c }); setSelectedIds([]); setError('') }}>Link Lots</button>
                            <button className="btn-primary btn-sm" onClick={() => setReleaseTarget({ kind: 'consignment', id: c.id, code: c.consignment_code })}>Release</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}

            {tab === 'recall' && (
              <div>
                <p style={{ marginBottom: 16, color: 'var(--gray-600)', fontSize: 14 }}>
                  Enter a lot code to trace it back to every farm, plot, farmer and spray application.
                </p>
                <div style={{ display: 'flex', gap: 10, marginBottom: 24 }}>
                  <input value={recallCode} onChange={e => setRecallCode(e.target.value)} placeholder="Enter lot code…" style={{ maxWidth: 300 }} onKeyDown={e => e.key === 'Enter' && runRecall()} />
                  <button className="btn-primary" onClick={runRecall} disabled={recalling}>{recalling ? 'Tracing…' : 'Trace Lot'}</button>
                </div>
                {recall?.error && <div className="alert-banner error">{recall.error}</div>}
                {recall && !recall.error && (
                  <div>
                    <div style={{ display: 'flex', gap: 16, marginBottom: 20, flexWrap: 'wrap' }}>
                      <div className="stat-card" style={{ minWidth: 140 }}>
                        <div className="value" style={{ fontSize: 20 }}>{recall.lot_code}</div>
                        <div className="label">Lot Code</div>
                      </div>
                      <div className="stat-card" style={{ minWidth: 140 }}>
                        <div className="value" style={{ fontSize: 20, textTransform: 'capitalize' }}>{recall.crop?.replace('_',' ')}</div>
                        <div className="label">Crop</div>
                      </div>
                      <div className="stat-card" style={{ minWidth: 140 }}>
                        <div className="value" style={{ fontSize: 20 }}>{recall.destination}</div>
                        <div className="label">Destination</div>
                      </div>
                      <div className="stat-card" style={{ minWidth: 140 }}>
                        <div className="value" style={{ fontSize: 20, color: recall.vouch_score >= 80 ? 'var(--green)' : 'var(--amber)' }}>{recall.vouch_score ?? '—'}</div>
                        <div className="label">Vouch Score</div>
                      </div>
                    </div>
                    <h3 style={{ marginBottom: 12, fontSize: 15 }}>Farm Lineage ({recall.trace?.length ?? 0} farms)</h3>
                    {recall.trace?.map((t, i) => (
                      <div key={i} className="card" style={{ marginBottom: 12 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                          <div>
                            <strong>{t.farmer_name}</strong> — {t.farm_name}, {t.county}
                          </div>
                          <div style={{ fontSize: 13, color: 'var(--gray-400)' }}>Plot: {t.plot_name}</div>
                        </div>
                        <div style={{ fontSize: 13, color: 'var(--gray-600)', marginBottom: 8 }}>
                          Harvested: {new Date(t.harvested_at).toLocaleDateString()} — {t.quantity_kg} kg
                        </div>
                        {t.applications?.length > 0 && (
                          <table style={{ fontSize: 12 }}>
                            <thead><tr><th>Product</th><th>Applied</th><th>Compliance</th><th>Score</th></tr></thead>
                            <tbody>
                              {t.applications.map((a, j) => (
                                <tr key={j}>
                                  <td>{a.trade_name || a.active_ingredient || '—'}</td>
                                  <td>{a.applied_at ? new Date(a.applied_at).toLocaleDateString() : '—'}</td>
                                  <td><span className={`badge ${a.compliance_status === 'pass' ? 'badge-pass' : a.compliance_status === 'fail' ? 'badge-fail' : 'badge-warn'}`}>{a.compliance_status || '—'}</span></td>
                                  <td style={{ fontWeight: 700 }}>{a.vouch_score ?? '—'}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {showModal === 'lot' && (
        <Modal title="Create Lot" onClose={() => setShowModal(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={saveLot}>
            <div className="form-group">
              <label>Lot Code *</label>
              <input value={form.lot_code || ''} onChange={e => setForm(f => ({ ...f, lot_code: e.target.value }))} placeholder="e.g. LOT-2026-001" required />
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Crop *</label>
                <select value={form.crop || ''} onChange={e => setForm(f => ({ ...f, crop: e.target.value }))} required>
                  <option value="">Select…</option>
                  <option value="french_beans">French Beans</option>
                  <option value="snow_peas">Snow Peas</option>
                  <option value="avocado">Avocado</option>
                  <option value="flowers">Flowers</option>
                </select>
              </div>
              <div className="form-group">
                <label>Destination *</label>
                <select value={form.destination || ''} onChange={e => setForm(f => ({ ...f, destination: e.target.value }))} required>
                  <option value="">Select…</option>
                  <option value="EU">EU</option>
                  <option value="UK">UK</option>
                  <option value="UAE">UAE</option>
                </select>
              </div>
            </div>
            <div className="form-group">
              <label>Importing country</label>
              <input value={form.destination_country || ''} maxLength={2} placeholder="e.g. NL, FR, DE"
                onChange={e => setForm(f => ({ ...f, destination_country: e.target.value.toUpperCase() || undefined }))} />
            </div>
            <div className="form-group">
              <label>Quantity (kg)</label>
              <input type="number" step="0.1" value={form.quantity_kg || ''} onChange={e => setForm(f => ({ ...f, quantity_kg: e.target.value }))} />
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowModal(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Create Lot'}</button>
            </div>
          </form>
        </Modal>
      )}

      {showModal === 'consignment' && (
        <Modal title="Create Consignment" onClose={() => setShowModal(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <form onSubmit={saveConsignment}>
            <div className="form-group">
              <label>Consignment Code *</label>
              <input value={form.consignment_code || ''} onChange={e => setForm(f => ({ ...f, consignment_code: e.target.value }))} placeholder="e.g. CON-2026-001" required />
            </div>
            <div className="form-group">
              <label>Destination *</label>
              <select value={form.destination || ''} onChange={e => setForm(f => ({ ...f, destination: e.target.value }))} required>
                <option value="">Select…</option>
                <option value="EU">EU</option>
                <option value="UK">UK</option>
                <option value="UAE">UAE</option>
              </select>
            </div>
            <div className="form-group">
              <label>Importing country</label>
              <input value={form.destination_country || ''} maxLength={2} placeholder="e.g. NL, FR, DE"
                onChange={e => setForm(f => ({ ...f, destination_country: e.target.value.toUpperCase() || undefined }))} />
            </div>
            <div className="form-row">
              <div className="form-group">
                <label>Flight Ref</label>
                <input value={form.flight_ref || ''} onChange={e => setForm(f => ({ ...f, flight_ref: e.target.value }))} placeholder="e.g. KQ101" />
              </div>
              <div className="form-group">
                <label>Departure</label>
                <input type="datetime-local" value={form.departure_at || ''} onChange={e => setForm(f => ({ ...f, departure_at: e.target.value }))} />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowModal(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Create Consignment'}</button>
            </div>
          </form>
        </Modal>
      )}

      {linkTarget?.type === 'lot' && (
        <Modal title={`Link Harvests — ${linkTarget.item.lot_code}`} onClose={() => setLinkTarget(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <p style={{ fontSize: 13, color: 'var(--gray-600)', marginBottom: 12 }}>Select harvests to add to this lot:</p>
          <div style={{ maxHeight: 300, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {harvests.length === 0 ? <div className="empty-state">No harvests recorded yet</div> : harvests.map(h => (
              <label key={h.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 6, background: selectedIds.includes(h.id) ? 'var(--green-light)' : 'var(--gray-50)', cursor: 'pointer', fontSize: 13 }}>
                <input type="checkbox" checked={selectedIds.includes(h.id)} onChange={() => toggleId(h.id)} />
                <span>{new Date(h.harvested_at).toLocaleDateString()} — {h.crop?.replace('_',' ')} — {h.quantity_kg} kg — {h.grade || 'no grade'}</span>
              </label>
            ))}
          </div>
          <div className="modal-footer">
            <button className="btn-secondary" onClick={() => setLinkTarget(null)}>Cancel</button>
            <button className="btn-primary" onClick={linkHarvests} disabled={saving || !selectedIds.length}>{saving ? 'Linking…' : `Link ${selectedIds.length} Harvest(s)`}</button>
          </div>
        </Modal>
      )}

      {linkTarget?.type === 'consignment' && (
        <Modal title={`Link Lots — ${linkTarget.item.consignment_code}`} onClose={() => setLinkTarget(null)}>
          {error && <div className="alert-banner error">{error}</div>}
          <p style={{ fontSize: 13, color: 'var(--gray-600)', marginBottom: 12 }}>Select lots to add to this consignment:</p>
          <div style={{ maxHeight: 300, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {lots.length === 0 ? <div className="empty-state">No lots created yet</div> : lots.map(l => (
              <label key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 6, background: selectedIds.includes(l.id) ? 'var(--green-light)' : 'var(--gray-50)', cursor: 'pointer', fontSize: 13 }}>
                <input type="checkbox" checked={selectedIds.includes(l.id)} onChange={() => toggleId(l.id)} />
                <span>{l.lot_code} — {l.crop?.replace('_',' ')} — {l.destination} — Score: {l.vouch_score ?? '—'}</span>
              </label>
            ))}
          </div>
          <div className="modal-footer">
            <button className="btn-secondary" onClick={() => setLinkTarget(null)}>Cancel</button>
            <button className="btn-primary" onClick={linkLots} disabled={saving || !selectedIds.length}>{saving ? 'Linking…' : `Link ${selectedIds.length} Lot(s)`}</button>
          </div>
        </Modal>
      )}
      {releaseTarget && (
        <Modal title={`Vouched Release — ${releaseTarget.code}`} onClose={() => { setReleaseTarget(null); load() }}>
          <ReleasePanel kind={releaseTarget.kind} id={releaseTarget.id} />
        </Modal>
      )}
    </div>
  )
}
