import { farmDay, farmDayShift } from '../../lib/date'
import { useState } from 'react'
import { download } from '../../lib/download'

const today = () => farmDay()
const yearAgo = () => farmDayShift(new Date(), { years: -1 })

/** Audit pack download: one PDF with farms, consents, sprays and verdicts, lots, recall drill and ledger proof. */
export default function AuditPack({ farms }) {
  const [f, setF] = useState({ from: yearAgo(), to: today(), farm_id: '' })
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true); setError(''); setDone(null)
    try {
      const qs = new URLSearchParams({ from: f.from, to: f.to, ...(f.farm_id ? { farm_id: f.farm_id } : {}) })
      setDone(await download(`/certification/audit-pack?${qs}`, 'audit-pack.pdf'))
    } catch (e) { setError(e.response?.status === 403 ? 'Your role cannot generate audit packs.' : 'Could not generate the audit pack') }
    finally { setBusy(false) }
  }
  return (
    <div className="card" style={{ marginBottom: 20 }}>
      <h3 style={{ marginTop: 0 }}>Audit pack</h3>
      <p style={{ fontSize: 13, color: 'var(--gray-600)', marginTop: 0 }}>
        Everything an auditor asks for, in one PDF, with proof that the records have not been altered. Each pack's fingerprint is logged so an auditor can confirm the file came from you.
      </p>
      <div className="form-row" style={{ alignItems: 'flex-end' }}>
        <div className="form-group"><label htmlFor="ap-from">From</label><input id="ap-from" type="date" value={f.from} onChange={e => setF(s => ({ ...s, from: e.target.value }))} /></div>
        <div className="form-group"><label htmlFor="ap-to">To</label><input id="ap-to" type="date" value={f.to} onChange={e => setF(s => ({ ...s, to: e.target.value }))} /></div>
        <div className="form-group">
          <label htmlFor="ap-farm">Farm</label>
          <select id="ap-farm" value={f.farm_id} onChange={e => setF(s => ({ ...s, farm_id: e.target.value }))}>
            <option value="">All farms</option>
            {farms.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </div>
        <div className="form-group"><button className="btn-primary" onClick={go} disabled={busy}>{busy ? 'Generating…' : 'Download PDF'}</button></div>
      </div>
      {error && <div className="alert-banner error">{error}</div>}
      {done && <div className="alert-banner success">Downloaded {done.name}.{done.sha256 && <> Fingerprint (SHA-256): <code style={{ wordBreak: 'break-all' }}>{done.sha256}</code></>}</div>}
    </div>
  )
}
