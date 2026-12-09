import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

const STATUS_COLORS = {
  booked: '#6366f1', confirmed: '#3b82f6', departed: '#f59e0b',
  in_transit: '#8b5cf6', arrived: '#10b981', delivered: '#1a7a3c',
  delayed: '#ef4444', cancelled: '#6b7280',
}

export default function Logistics() {
  const [shipments, setShipments] = useState([])
  const [summary, setSummary] = useState({})
  const [consignments, setConsignments] = useState([])
  const [selected, setSelected] = useState(null)
  const [coldChain, setColdChain] = useState([])
  const [showNew, setShowNew] = useState(false)
  const [showStatus, setShowStatus] = useState(null)
  const [form, setForm] = useState({ consignment_id: '', carrier: '', flight_ref: '', booking_ref: '', dest_port: 'AMS', etd: '', eta: '' })
  const [statusForm, setStatusForm] = useState({ status: '', delay_reason: '' })

  const load = () => Promise.all([
    api.get('/logistics').then(r => setShipments(r.data)),
    api.get('/logistics/dashboard/summary').then(r => setSummary(r.data)),
    api.get('/traceability/consignments').then(r => setConsignments(r.data)),
  ])

  useEffect(() => { load() }, [])

  const selectShipment = async (s) => {
    setSelected(s)
    const r = await api.get(`/logistics/${s.id}/cold-chain`)
    setColdChain(r.data)
  }

  const createShipment = async () => {
    await api.post('/logistics', form)
    setShowNew(false)
    setForm({ consignment_id: '', carrier: '', flight_ref: '', booking_ref: '', dest_port: 'AMS', etd: '', eta: '' })
    load()
  }

  const updateStatus = async () => {
    await api.patch(`/logistics/${showStatus.id}/status`, statusForm)
    setShowStatus(null)
    load()
    if (selected?.id === showStatus.id) selectShipment({ ...showStatus, ...statusForm })
  }

  return (
    <div>
      <div className="page-header">
        <h1>Logistics — M8</h1>
        <button className="btn-primary" onClick={() => setShowNew(true)}>+ Shipment</button>
      </div>

      <div className="stat-grid" style={{ marginBottom: 24 }}>
        {[
          { label: 'In Transit', value: summary.in_transit, color: '#8b5cf6' },
          { label: 'Delayed', value: summary.delayed, color: '#ef4444' },
          { label: 'Upcoming', value: summary.upcoming, color: '#3b82f6' },
          { label: 'Delivered', value: summary.delivered, color: '#1a7a3c' },
        ].map(s => (
          <div className="stat-card" key={s.label}>
            <div className="value" style={{ color: s.color }}>{s.value ?? 0}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>Shipments</h3>
          {shipments.length === 0 ? <div className="empty-state">No shipments yet</div> : (
            <table className="table">
              <thead><tr><th>Consignment</th><th>Carrier</th><th>Dest</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {shipments.map(s => (
                  <tr key={s.id} onClick={() => selectShipment(s)} style={{ cursor: 'pointer', background: selected?.id === s.id ? 'var(--green-light)' : '' }}>
                    <td>{s.consignment_code}</td>
                    <td>{s.carrier || '—'}</td>
                    <td>{s.dest_port}</td>
                    <td><span style={{ background: STATUS_COLORS[s.status] + '22', color: STATUS_COLORS[s.status], padding: '2px 8px', borderRadius: 4, fontSize: 12, fontWeight: 700 }}>{s.status}</span></td>
                    <td><button className="btn-sm" onClick={e => { e.stopPropagation(); setShowStatus(s); setStatusForm({ status: s.status, delay_reason: s.delay_reason || '' }) }}>Update</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>
            {selected ? `Cold Chain — ${selected.consignment_code}` : 'Cold Chain Readings'}
          </h3>
          {!selected ? <div className="empty-state">Select a shipment</div> :
            coldChain.length === 0 ? <div className="empty-state">No readings logged</div> : (
              <table className="table">
                <thead><tr><th>Sensor</th><th>Temp °C</th><th>Humidity %</th><th>Time</th></tr></thead>
                <tbody>
                  {coldChain.map(r => (
                    <tr key={r.id}>
                      <td>{r.sensor_id}</td>
                      <td style={{ color: r.temp_c > 8 ? '#ef4444' : '#1a7a3c', fontWeight: 700 }}>{r.temp_c}</td>
                      <td>{r.humidity_pct ?? '—'}</td>
                      <td style={{ fontSize: 12 }}>{new Date(r.recorded_at).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </div>
      </div>

      {showNew && (
        <Modal title="New Shipment" onClose={() => setShowNew(false)}>
          <label>Consignment</label>
          <select value={form.consignment_id} onChange={e => setForm(f => ({ ...f, consignment_id: e.target.value }))}>
            <option value="">Select…</option>
            {consignments.map(c => <option key={c.id} value={c.id}>{c.consignment_code}</option>)}
          </select>
          <label>Carrier</label>
          <input value={form.carrier} onChange={e => setForm(f => ({ ...f, carrier: e.target.value }))} placeholder="e.g. Kenya Airways" />
          <label>Flight Ref</label>
          <input value={form.flight_ref} onChange={e => setForm(f => ({ ...f, flight_ref: e.target.value }))} />
          <label>Booking Ref</label>
          <input value={form.booking_ref} onChange={e => setForm(f => ({ ...f, booking_ref: e.target.value }))} />
          <label>Destination Port</label>
          <input value={form.dest_port} onChange={e => setForm(f => ({ ...f, dest_port: e.target.value }))} />
          <label>ETD</label>
          <input type="datetime-local" value={form.etd} onChange={e => setForm(f => ({ ...f, etd: e.target.value }))} />
          <label>ETA</label>
          <input type="datetime-local" value={form.eta} onChange={e => setForm(f => ({ ...f, eta: e.target.value }))} />
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={createShipment}>Create</button>
        </Modal>
      )}

      {showStatus && (
        <Modal title="Update Shipment Status" onClose={() => setShowStatus(null)}>
          <label>Status</label>
          <select value={statusForm.status} onChange={e => setStatusForm(f => ({ ...f, status: e.target.value }))}>
            {['booked','confirmed','departed','in_transit','arrived','delivered','delayed','cancelled'].map(s => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <label>Delay Reason (if delayed)</label>
          <input value={statusForm.delay_reason} onChange={e => setStatusForm(f => ({ ...f, delay_reason: e.target.value }))} />
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={updateStatus}>Save</button>
        </Modal>
      )}
    </div>
  )
}
