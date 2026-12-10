import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'
import { farmDateTime } from '../../lib/date'

const CHANNEL = { sms: 'SMS', ussd: 'USSD', whatsapp: 'WhatsApp' }
const STATUS_BADGE = { sent: 'badge-pass', received: 'badge-info', logged: 'badge-gray', queued: 'badge-warn', failed: 'badge-fail' }

function Details({ farmer }) {
  if (!farmer) return <div className="spinner" />
  return (
    <table>
      <tbody>
        <tr><th>Phone</th><td>{farmer.phone || '—'}</td></tr>
        <tr><th>National ID</th><td>{farmer.national_id || '—'}</td></tr>
        <tr><th>Location</th><td>{farmer.location_name || '—'}</td></tr>
        <tr><th>Language</th><td>{farmer.language === 'sw' ? 'Swahili' : 'English'}</td></tr>
        <tr><th>Farms</th><td>{(farmer.farms || []).filter(f => f && f.id).map(f => f.name).join(', ') || '—'}</td></tr>
      </tbody>
    </table>
  )
}

function Messages({ farmerId }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api.get(`/farmers/${farmerId}/messages`)
      .then(r => setRows(r.data))
      .catch(err => setError(err.response?.data?.error || 'Could not load messages'))
  }, [farmerId])
  if (error) return <div className="alert-banner error">{error}</div>
  if (!rows) return <div className="spinner" />
  if (!rows.length) return <div className="empty-state">No messages yet</div>
  return (
    <table>
      <thead><tr><th>When</th><th>Channel</th><th>Direction</th><th>Status</th><th>Message</th></tr></thead>
      <tbody>
        {rows.map(m => (
          <tr key={m.id}>
            <td style={{ whiteSpace: 'nowrap', fontSize: 13 }}>{farmDateTime(m.created_at)}</td>
            <td>{CHANNEL[m.channel] || m.channel}</td>
            <td>{m.direction === 'in' ? 'From farmer' : 'To farmer'}</td>
            <td><span className={`badge ${STATUS_BADGE[m.status] || 'badge-gray'}`} title={m.error || undefined}>{m.status}</span></td>
            <td style={{ fontSize: 13 }}>
              {m.body}
              {m.channel === 'ussd' && m.template && <div style={{ color: 'var(--gray-400)' }}>Reply: {m.template}</div>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default function FarmerDetail({ farmerId, name, onClose }) {
  const [tab, setTab] = useState('details')
  const [farmer, setFarmer] = useState(null)
  useEffect(() => { api.get(`/farmers/${farmerId}`).then(r => setFarmer(r.data)).catch(() => setFarmer({})) }, [farmerId])
  const tabs = [['details', 'Details'], ['messages', 'Messages']]
  return (
    <Modal title={name} onClose={onClose}>
      <div role="tablist" style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {tabs.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k}
            className={tab === k ? 'btn-primary' : 'btn-secondary'} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>
      <div role="tabpanel" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
        {tab === 'details' ? <Details farmer={farmer} /> : <Messages farmerId={farmerId} />}
      </div>
    </Modal>
  )
}
