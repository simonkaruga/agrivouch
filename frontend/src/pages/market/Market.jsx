import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts'

export default function Market() {
  const [tab, setTab] = useState('contracts')
  const [contracts, setContracts] = useState([])
  const [payments, setPayments] = useState([])
  const [prices, setPrices] = useState([])
  const [farmers, setFarmers] = useState([])
  const [dashboard, setDashboard] = useState({})
  const [showContract, setShowContract] = useState(false)
  const [showPayment, setShowPayment] = useState(false)
  const [contractForm, setContractForm] = useState({ buyer_name: '', buyer_country: '', crop: 'french_beans', grade: 'Grade A', price_per_kg: '', currency: 'USD', quantity_kg: '', delivery_start: '', delivery_end: '' })
  const [paymentForm, setPaymentForm] = useState({ farmer_id: '', amount: '', method: 'mpesa', mpesa_ref: '' })

  const load = () => Promise.all([
    api.get('/market/contracts').then(r => setContracts(r.data)),
    api.get('/market/payments').then(r => setPayments(r.data)),
    api.get('/market/prices').then(r => setPrices(r.data)),
    api.get('/market/dashboard').then(r => setDashboard(r.data)),
    api.get('/farmers').then(r => setFarmers(r.data)),
  ])

  useEffect(() => { load() }, [])

  const createContract = async () => {
    await api.post('/market/contracts', contractForm)
    setShowContract(false)
    load()
  }

  const createPayment = async () => {
    await api.post('/market/payments', paymentForm)
    setShowPayment(false)
    load()
  }

  const markPaid = async (id) => {
    await api.patch(`/market/payments/${id}/status`, { status: 'completed' })
    load()
  }

  const priceChartData = [...prices].reverse().slice(0, 30)

  return (
    <div>
      <div className="page-header">
        <h1>Market & Payments — M9</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn-primary" onClick={() => setShowContract(true)}>+ Contract</button>
          <button className="btn-secondary" onClick={() => setShowPayment(true)}>+ Payment</button>
        </div>
      </div>

      <div className="stat-grid" style={{ marginBottom: 24 }}>
        {[
          { label: 'Active Contracts', value: dashboard.active_contracts },
          { label: 'Contracted (kg)', value: dashboard.contracted_kg ? Number(dashboard.contracted_kg).toLocaleString() : 0 },
          { label: 'Pending Payments', value: dashboard.pending_payments },
          { label: 'Pending (KES)', value: dashboard.pending_amount ? `${Number(dashboard.pending_amount).toLocaleString()}` : 0 },
        ].map(s => (
          <div className="stat-card" key={s.label}>
            <div className="value">{s.value ?? 0}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {['contracts', 'payments', 'prices'].map(t => (
          <button key={t} onClick={() => setTab(t)}
            className={tab === t ? 'btn-primary' : 'btn-secondary'}
            style={{ textTransform: 'capitalize' }}>{t}</button>
        ))}
      </div>

      {tab === 'contracts' && (
        <div className="card">
          {contracts.length === 0 ? <div className="empty-state">No contracts yet</div> : (
            <table className="table">
              <thead><tr><th>Buyer</th><th>Country</th><th>Crop</th><th>Grade</th><th>Price/kg</th><th>Qty (kg)</th><th>Status</th></tr></thead>
              <tbody>
                {contracts.map(c => (
                  <tr key={c.id}>
                    <td>{c.buyer_name}</td>
                    <td>{c.buyer_country}</td>
                    <td>{c.crop}</td>
                    <td>{c.grade}</td>
                    <td>{c.currency} {c.price_per_kg}</td>
                    <td>{c.quantity_kg ? Number(c.quantity_kg).toLocaleString() : '—'}</td>
                    <td><span className={`badge badge-${c.status === 'active' ? 'pass' : 'warn'}`}>{c.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'payments' && (
        <div className="card">
          {payments.length === 0 ? <div className="empty-state">No payments yet</div> : (
            <table className="table">
              <thead><tr><th>Farmer</th><th>Amount (KES)</th><th>Method</th><th>M-Pesa Ref</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {payments.map(p => (
                  <tr key={p.id}>
                    <td>{p.farmer_name}</td>
                    <td>{Number(p.amount).toLocaleString()}</td>
                    <td>{p.method}</td>
                    <td>{p.mpesa_ref || '—'}</td>
                    <td><span className={`badge badge-${p.status === 'completed' ? 'pass' : 'warn'}`}>{p.status}</span></td>
                    <td>{p.status === 'pending' && <button className="btn-sm" onClick={() => markPaid(p.id)}>Mark Paid</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'prices' && (
        <div className="card">
          <h3 style={{ marginBottom: 16, fontSize: 15 }}>Price Index (USD/kg)</h3>
          {priceChartData.length === 0 ? <div className="empty-state">No price data yet</div> : (
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={priceChartData}>
                <XAxis dataKey="recorded_at" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Line type="monotone" dataKey="price_usd" stroke="#1a7a3c" dot={false} strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      )}

      {showContract && (
        <Modal title="New Contract" onClose={() => setShowContract(false)}>
          {[['buyer_name','Buyer Name'],['buyer_country','Buyer Country'],['grade','Grade'],['price_per_kg','Price/kg'],['quantity_kg','Quantity (kg)']].map(([k,l]) => (
            <div key={k}><label>{l}</label><input value={contractForm[k]} onChange={e => setContractForm(f => ({ ...f, [k]: e.target.value }))} /></div>
          ))}
          <label>Crop</label>
          <select value={contractForm.crop} onChange={e => setContractForm(f => ({ ...f, crop: e.target.value }))}>
            {['french_beans','snow_peas','avocado','coffee'].map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <label>Currency</label>
          <select value={contractForm.currency} onChange={e => setContractForm(f => ({ ...f, currency: e.target.value }))}>
            {['USD','EUR','GBP','KES'].map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <label>Delivery Start</label><input type="date" value={contractForm.delivery_start} onChange={e => setContractForm(f => ({ ...f, delivery_start: e.target.value }))} />
          <label>Delivery End</label><input type="date" value={contractForm.delivery_end} onChange={e => setContractForm(f => ({ ...f, delivery_end: e.target.value }))} />
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={createContract}>Create</button>
        </Modal>
      )}

      {showPayment && (
        <Modal title="New Payment" onClose={() => setShowPayment(false)}>
          <label>Farmer</label>
          <select value={paymentForm.farmer_id} onChange={e => setPaymentForm(f => ({ ...f, farmer_id: e.target.value }))}>
            <option value="">Select…</option>
            {farmers.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <label>Amount (KES)</label>
          <input type="number" value={paymentForm.amount} onChange={e => setPaymentForm(f => ({ ...f, amount: e.target.value }))} />
          <label>Method</label>
          <select value={paymentForm.method} onChange={e => setPaymentForm(f => ({ ...f, method: e.target.value }))}>
            {['mpesa','bank','cash','other'].map(m => <option key={m} value={m}>{m}</option>)}
          </select>
          <label>M-Pesa Ref</label>
          <input value={paymentForm.mpesa_ref} onChange={e => setPaymentForm(f => ({ ...f, mpesa_ref: e.target.value }))} />
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={createPayment}>Create</button>
        </Modal>
      )}
    </div>
  )
}
