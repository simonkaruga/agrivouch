import { farmDay, farmDayShift } from '../../lib/date'
import { useEffect, useState } from 'react'
import api from '../../api/client'
import { download } from '../../lib/download'

const NOTICE = 'Agrivouch interim format: AFA specification pending'
const monthStart = () => farmDayShift(new Date(), { monthStart: true })
const today = () => farmDay()
const BADGE = { generated: 'badge-gray', submitted: 'badge-info', acknowledged: 'badge-pass', rejected: 'badge-fail' }

/** NHTS export: generate the file, then record what happened at AFA. Status only ever changes by a person. */
export default function NhtsExport() {
  const [p, setP] = useState({ from: monthStart(), to: today() })
  const [subs, setSubs] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [edit, setEdit] = useState({})
  const load = () => api.get('/export-docs/nhts/submissions').then(r => setSubs(Array.isArray(r.data) ? r.data : [])).catch(() => {})
  useEffect(() => { load() }, [])

  const generate = async () => {
    setBusy(true); setError('')
    try { await download(`/export-docs/nhts?from=${p.from}&to=${p.to}&format=zip`, `nhts-${p.from}-${p.to}.zip`); load() }
    catch (e) { setError(e.response?.status === 403 ? 'Your role cannot generate NHTS files.' : 'Could not generate the export') }
    finally { setBusy(false) }
  }
  const save = async (id) => {
    const e = edit[id]
    if (!e?.status) return
    try { await api.patch(`/export-docs/nhts/submissions/${id}`, e); setEdit(s => ({ ...s, [id]: undefined })); load() }
    catch (err) { setError(err.response?.data?.error || 'Could not update status') }
  }

  return (
    <div className="card" style={{ marginTop: 20 }}>
      <h3 style={{ marginTop: 0 }}>NHTS export (AFA)</h3>
      <div className="alert-banner warn">{NOTICE}. The file is generated here; you submit it to AFA yourself and record the outcome below.</div>
      <div className="form-row" style={{ alignItems: 'flex-end' }}>
        <div className="form-group"><label htmlFor="nh-from">From</label><input id="nh-from" type="date" value={p.from} onChange={e => setP(s => ({ ...s, from: e.target.value }))} /></div>
        <div className="form-group"><label htmlFor="nh-to">To</label><input id="nh-to" type="date" value={p.to} onChange={e => setP(s => ({ ...s, to: e.target.value }))} /></div>
        <div className="form-group"><button className="btn-primary" onClick={generate} disabled={busy}>{busy ? 'Generating…' : 'Generate & download'}</button></div>
      </div>
      {error && <div className="alert-banner error">{error}</div>}
      {subs.length > 0 && (
        <table>
          <thead><tr><th>Period</th><th>Records</th><th>Generated</th><th>Status</th><th>AFA reference</th><th></th></tr></thead>
          <tbody>{subs.map(s => (
            <tr key={s.id}>
              <td style={{ fontSize: 13 }}>{s.period_from?.slice(0, 10)} → {s.period_to?.slice(0, 10)}</td>
              <td style={{ fontSize: 12 }}>{s.record_counts ? `${s.record_counts.farms} farms · ${s.record_counts.harvests} harvests · ${s.record_counts.dispatches} dispatches` : '—'}</td>
              <td style={{ fontSize: 12 }}>{new Date(s.created_at).toLocaleString()}</td>
              <td><span className={`badge ${BADGE[s.status]}`}>{s.status}</span></td>
              <td>
                <input aria-label="AFA reference" value={edit[s.id]?.reference ?? s.reference ?? ''} style={{ maxWidth: 140 }}
                  onChange={e => setEdit(x => ({ ...x, [s.id]: { ...x[s.id], reference: e.target.value } }))} />
              </td>
              <td style={{ display: 'flex', gap: 4 }}>
                <select aria-label="New status" value={edit[s.id]?.status ?? ''} onChange={e => setEdit(x => ({ ...x, [s.id]: { ...x[s.id], status: e.target.value } }))}>
                  <option value="">Mark as…</option>
                  <option value="submitted">Submitted</option>
                  <option value="acknowledged">Acknowledged</option>
                  <option value="rejected">Rejected</option>
                </select>
                <button className="btn-secondary btn-sm" onClick={() => save(s.id)} disabled={!edit[s.id]?.status}>Save</button>
              </td>
            </tr>))}
          </tbody>
        </table>
      )}
    </div>
  )
}
