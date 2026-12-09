import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import api from '../api/client'
import { useLang } from '../lib/lang'

const LABEL = { RELEASE: 'Release', TEST_FIRST: 'Test first', HOLD: 'Hold' }
const COMPONENTS = [['spray', 'Spray records', 40], ['lab', 'Lab tests', 20], ['intake', 'Packhouse intake', 15], ['records', 'GPS / photo evidence', 15], ['consent', 'Farmer consent', 10]]

/** Vouched Release for a lot (packing) or consignment (shipping): decision, score breakdown, blockers, actions. */
export default function ReleasePanel({ kind, id }) {
  const base = kind === 'lot' ? `/traceability/lots/${id}` : `/traceability/consignments/${id}`
  const [lang] = useLang()
  const [r, setR] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [saved, setSaved] = useState(null)
  const [drill, setDrill] = useState(null)
  const [passport, setPassport] = useState(null)

  const load = () => api.get(`${base}/release`).then(({ data }) => setR(data)).catch((e) => setError(e.response?.data?.error || 'Could not load release decision'))
  useEffect(() => { load() }, [base])
  useEffect(() => {
    if (kind !== 'lot') return
    api.get(`/traceability/lots/${id}`).then(async ({ data }) => {
      if (!data?.passport_url) return
      const url = `${window.location.origin}${data.passport_url}`
      setPassport({ path: data.passport_url, url, qr: await QRCode.toDataURL(url, { margin: 1, width: 160 }).catch(() => null) })
    }).catch(() => {})
  }, [kind, id])

  const record = async () => {
    setBusy('record'); setError('')
    try { const { data } = await api.post(`${base}/release`); setSaved(data); load() }
    catch (e) { setError(e.response?.data?.error || 'Could not record decision') }
    finally { setBusy('') }
  }
  const recall = async () => {
    setBusy('recall'); setError('')
    try { const { data } = await api.post(`/traceability/lots/${id}/mock-recall`); setDrill(data) }
    catch (e) { setError(e.response?.data?.error || 'Mock recall failed') }
    finally { setBusy('') }
  }

  if (error && !r) return <div className="alert-banner error">{error}</div>
  if (!r) return <div className="spinner" />
  return (
    <div>
      {error && <div className="alert-banner error">{error}</div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', marginBottom: 12 }}>
        <span className={`decision decision-${r.decision}`} title={LABEL[r.decision]}>{r.decision}</span>
        <span style={{ fontSize: 15 }}>Vouch Score <strong style={{ fontSize: 22 }}>{r.score}</strong>/100</span>
        {r.verified === false && <span className="badge-unverified">Unverified rules</span>}
        {r.rulePackVersion && <span style={{ fontSize: 12, color: 'var(--gray-600)' }}>Rule pack {r.rulePackVersion}</span>}
      </div>

      {r.blockers.length > 0 && (
        <div className="alert-banner error">
          <strong>Why it is held</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {r.blockers.map((b, i) => <li key={i}>{b.lot_code ? `${b.lot_code}: ` : ''}{lang === 'sw' ? b.message_sw : b.message_en}</li>)}
          </ul>
        </div>
      )}

      {r.components && (
        <div style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
          {COMPONENTS.map(([k, label, w]) => (
            <div key={k}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}><span>{label} <span style={{ color: 'var(--gray-400)' }}>({w}%)</span></span><span>{r.components[k]}</span></div>
              <div className="bar"><span style={{ width: `${r.components[k]}%`, background: r.components[k] >= 80 ? 'var(--green)' : r.components[k] >= 50 ? 'var(--amber)' : 'var(--red)' }} /></div>
            </div>
          ))}
        </div>
      )}
      {r.lots && (
        <table style={{ marginBottom: 16 }}>
          <thead><tr><th>Lot</th><th>Decision</th><th>Score</th></tr></thead>
          <tbody>{r.lots.map((l) => <tr key={l.lot_id}><td style={{ fontFamily: 'monospace' }}>{l.lot_code}</td><td><span className={`decision decision-${l.decision}`} style={{ fontSize: 12 }}>{l.decision}</span></td><td>{l.score}</td></tr>)}</tbody>
        </table>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn-primary btn-sm" onClick={record} disabled={!!busy}>{busy === 'record' ? 'Recording…' : 'Record decision'}</button>
        {kind === 'lot' && <button className="btn-secondary btn-sm" onClick={recall} disabled={!!busy}>{busy === 'recall' ? 'Tracing…' : 'Run mock recall'}</button>}
      </div>
      {saved && <div className="alert-banner success" style={{ marginTop: 12 }}>Decision {saved.decision} recorded and written to the ledger.</div>}

      {drill && (
        <div className="card" style={{ marginTop: 12, background: 'var(--gray-50)' }}>
          <strong>Mock recall: {drill.farms.length} farm(s) and {drill.consignments.length} consignment(s) found in {drill.elapsed_ms} ms</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13 }}>
            {drill.farms.map((f) => <li key={f.farm_id}>{f.farm_name} ({f.county}) — {f.farmer_name}{f.farmer_phone ? `, ${f.farmer_phone}` : ''}</li>)}
            {drill.consignments.map((c) => <li key={c.id}>→ {c.consignment_code} {c.flight_ref ? `(${c.flight_ref})` : ''}</li>)}
          </ul>
        </div>
      )}

      {passport && (
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 16 }}>
          {passport.qr && <img src={passport.qr} alt="Passport QR code" width={96} height={96} />}
          <div style={{ fontSize: 13 }}>
            <a href={passport.path} target="_blank" rel="noreferrer">Open public passport</a>
            <div style={{ color: 'var(--gray-600)', wordBreak: 'break-all' }}>{passport.url}</div>
          </div>
        </div>
      )}
    </div>
  )
}
