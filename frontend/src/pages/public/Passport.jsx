import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import api from '../../api/client'

const DECISION = {
  RELEASE: { label: 'Released for export', bg: 'var(--green-light)', fg: 'var(--green-dark)', icon: '✓' },
  TEST_FIRST: { label: 'Held for residue testing', bg: 'var(--amber-light)', fg: 'var(--amber)', icon: '⏳' },
  HOLD: { label: 'On hold', bg: 'var(--red-light)', fg: 'var(--red)', icon: '!' },
}
const crop = (c) => String(c || '').replace(/_/g, ' ')
const date = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

const wrap = { maxWidth: 480, margin: '0 auto', padding: '24px 16px 48px', fontFamily: 'system-ui, -apple-system, sans-serif', color: 'var(--gray-800)' }
const card = { background: 'var(--white)', borderRadius: 12, boxShadow: 'var(--shadow-md)', padding: 20, marginBottom: 16 }
const label = { fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.6, color: 'var(--gray-600)', marginBottom: 6 }

export default function Passport() {
  const { code } = useParams()
  const [state, setState] = useState({ loading: true })

  useEffect(() => {
    let live = true
    api.get(`/public/v/${encodeURIComponent(code)}`)
      .then(({ data }) => live && setState({ data }))
      .catch((e) => live && setState({ error: e.response?.status === 404 ? 'notfound' : 'failed' }))
    return () => { live = false }
  }, [code])

  const brand = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 20 }}>
      <span style={{ fontWeight: 800, color: 'var(--green)', fontSize: 20, letterSpacing: 1 }}>AGRIVOUCH</span>
      <span style={{ fontSize: 13, color: 'var(--gray-600)' }}>Vouched Lot passport</span>
    </div>
  )

  if (state.loading) return <div style={wrap}>{brand}<p>Loading…</p></div>
  if (state.error) {
    return (
      <div style={wrap}>{brand}
        <div style={card}>
          <h1 style={{ fontSize: 20, margin: '0 0 8px' }}>{state.error === 'notfound' ? 'Passport not found' : 'Could not load this passport'}</h1>
          <p style={{ color: 'var(--gray-600)', margin: 0 }}>
            {state.error === 'notfound' ? 'Check the code on the label or scan the QR code again.' : 'Please try again in a moment.'}
          </p>
        </div>
      </div>
    )
  }

  const p = state.data
  const d = p.release ? DECISION[p.release.decision] : null
  return (
    <div style={wrap}>
      {brand}
      <div style={card}>
        <div style={label}>Lot</div>
        <h1 style={{ fontSize: 26, margin: '0 0 4px' }}>{p.lot_code}</h1>
        <div style={{ textTransform: 'capitalize', color: 'var(--gray-600)' }}>
          {crop(p.crop)} · for {p.destination}{p.destination_country ? ` (${p.destination_country})` : ''}
        </div>
      </div>

      <div style={{ ...card, background: d?.bg ?? 'var(--gray-100)' }}>
        <div style={label}>Release decision</div>
        {d ? (
          <>
            <div style={{ fontSize: 20, fontWeight: 700, color: d.fg }}>{d.icon} {d.label}</div>
            <div style={{ fontSize: 13, color: 'var(--gray-600)', marginTop: 4 }}>Decided {date(p.release.decided_at)}</div>
          </>
        ) : <div style={{ fontWeight: 600 }}>Not yet decided</div>}
        {p.vouch_score !== null && p.vouch_score !== undefined && (
          <div style={{ marginTop: 10, fontSize: 14 }}>Vouch Score <strong>{p.vouch_score}</strong>/100</div>
        )}
      </div>

      <div style={card}>
        <div style={label}>Grown by</div>
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {p.origin.map((o, i) => (
            <li key={i} style={{ padding: '8px 0', borderTop: i ? '1px solid var(--gray-200)' : 'none' }}>
              {o.farmer_name ? <><strong>{o.farmer_name}</strong>{o.farm_name ? `, ${o.farm_name}` : ''} — </> : 'A smallholder farm in '}
              {o.county} County, Kenya
            </li>
          ))}
          {!p.origin.length && <li>Origin not yet linked.</li>}
        </ul>
      </div>

      <div style={card}>
        <div style={label}>Proof</div>
        <div style={{ fontWeight: 600, color: p.ledger.verified ? 'var(--green-dark)' : 'var(--red)' }}>
          {p.ledger.verified ? '✓ Records verified: history has not been altered' : '! Record history could not be verified'}
        </div>
        <div style={{ fontSize: 13, color: 'var(--gray-600)', marginTop: 4 }}>{p.ledger.events} recorded events for this lot</div>
        <div style={{ fontSize: 13, color: 'var(--gray-600)', marginTop: 12 }}>Issued by {p.issued_by}</div>
      </div>
    </div>
  )
}
