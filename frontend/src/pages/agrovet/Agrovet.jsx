import { useEffect, useState } from 'react'
import api from '../../api/client'
import Modal from '../../components/Modal'

const SCAN_BG = { green: '#f0fdf4', red: '#fef2f2', amber: '#fffbeb' }
const SCAN_BORDER = { green: '#1a7a3c', red: '#ef4444', amber: '#f59e0b' }
const SCAN_ICON = { green: '✅', red: '🚫', amber: '⚠️' }
const REASON_BG = { critical: '#fee2e2', high: '#fee2e2', info: '#f0fdf4', default: '#fef3c7' }

export default function Agrovet() {
  const [tab, setTab] = useState('products')
  const [products, setProducts] = useState([])
  const [orders, setOrders] = useState([])
  const [farmers, setFarmers] = useState([])
  const [cycles, setCycles] = useState([])
  const [dashboard, setDashboard] = useState({})
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [showProduct, setShowProduct] = useState(false)
  const [showOrder, setShowOrder] = useState(false)
  const [productForm, setProductForm] = useState({ supplier_name: '', trade_name: '', active_ingredient: '', category: 'pesticide', pcpb_reg_no: '', price_kes: '', unit: 'litre', county: '' })
  const [orderForm, setOrderForm] = useState({ farmer_id: '', product_id: '', quantity: '', unit: '', notes: '' })
  const [scanForm, setScanForm] = useState({ pcpb_reg_no: '', crop_cycle_id: '' })
  const [scanResult, setScanResult] = useState(null)
  const [scanLoading, setScanLoading] = useState(false)

  const loadProducts = () => {
    const params = new URLSearchParams()
    if (search) params.set('search', search)
    if (category) params.set('category', category)
    return api.get(`/agrovet/products?${params}`).then(r => setProducts(r.data))
  }

  const load = () => Promise.all([
    loadProducts(),
    api.get('/agrovet/orders').then(r => setOrders(r.data)),
    api.get('/agrovet/dashboard').then(r => setDashboard(r.data)),
    api.get('/farmers').then(r => setFarmers(r.data)),
    api.get('/farm-ops/cycles').then(r => setCycles(r.data)),
  ])

  useEffect(() => { load() }, [])
  useEffect(() => { loadProducts() }, [search, category])

  const createProduct = async () => { await api.post('/agrovet/products', productForm); setShowProduct(false); load() }
  const createOrder = async () => { await api.post('/agrovet/orders', orderForm); setShowOrder(false); load() }
  const updateOrderStatus = async (id, status) => { await api.patch(`/agrovet/orders/${id}/status`, { status }); load() }

  const runScan = async () => {
    setScanLoading(true); setScanResult(null)
    try { const r = await api.post('/agrovet/scan', scanForm); setScanResult(r.data) }
    catch (e) { setScanResult({ error: e.response?.data?.error || 'Scan failed' }) }
    finally { setScanLoading(false) }
  }

  const STATUS_NEXT = { pending: 'confirmed', confirmed: 'dispatched', dispatched: 'delivered' }
  const STATUS_COLOR = { pending: '#f59e0b', confirmed: '#3b82f6', dispatched: '#8b5cf6', delivered: '#1a7a3c', cancelled: '#6b7280' }

  return (
    <div>
      <div className="page-header">
        <h1>Agrovet — M23</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn-primary" onClick={() => setShowProduct(true)}>+ Product</button>
          <button className="btn-secondary" onClick={() => setShowOrder(true)}>+ Order</button>
        </div>
      </div>

      <div className="stat-grid" style={{ marginBottom: 24 }}>
        {[
          { label: 'Pending Orders', value: dashboard.pending_orders },
          { label: 'Confirmed', value: dashboard.confirmed_orders },
          { label: 'Delivered', value: dashboard.delivered_orders },
          { label: 'Total Spend (KES)', value: dashboard.total_spend_kes ? Number(dashboard.total_spend_kes).toLocaleString() : 0 },
        ].map(s => (
          <div className="stat-card" key={s.label}>
            <div className="value">{s.value ?? 0}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {['products', 'orders', 'scan'].map(t => (
          <button key={t} onClick={() => setTab(t)} className={tab === t ? 'btn-primary' : 'btn-secondary'}>
            {t === 'scan' ? '🔍 Pre-Spray Scan' : t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      {tab === 'products' && (
        <div className="card">
          <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search products…" style={{ flex: 1 }} />
            <select value={category} onChange={e => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {['pesticide','fertiliser','seed','equipment','other'].map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          {products.length === 0 ? <div className="empty-state">No products found</div> : (
            <table className="table">
              <thead><tr><th>Trade Name</th><th>Active Ingredient</th><th>Category</th><th>PCPB Reg</th><th>Price (KES)</th><th>County</th></tr></thead>
              <tbody>
                {products.map(p => (
                  <tr key={p.id}>
                    <td style={{ fontWeight: 600 }}>{p.trade_name}</td>
                    <td style={{ fontSize: 12 }}>{p.active_ingredient || '—'}</td>
                    <td><span className="badge">{p.category}</span></td>
                    <td style={{ fontSize: 12 }}>{p.pcpb_reg_no || '—'}</td>
                    <td>{p.price_kes ? `${Number(p.price_kes).toLocaleString()} / ${p.unit}` : '—'}</td>
                    <td style={{ fontSize: 12 }}>{p.county || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'orders' && (
        <div className="card">
          {orders.length === 0 ? <div className="empty-state">No orders yet</div> : (
            <table className="table">
              <thead><tr><th>Farmer</th><th>Product</th><th>Supplier</th><th>Qty</th><th>Total (KES)</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {orders.map(o => (
                  <tr key={o.id}>
                    <td>{o.farmer_name || '—'}</td>
                    <td style={{ fontWeight: 600 }}>{o.trade_name}</td>
                    <td style={{ fontSize: 12 }}>{o.supplier_name}</td>
                    <td>{o.quantity} {o.unit}</td>
                    <td>{o.total_kes ? Number(o.total_kes).toLocaleString() : '—'}</td>
                    <td>
                      <span style={{ background: STATUS_COLOR[o.status] + '22', color: STATUS_COLOR[o.status], padding: '2px 8px', borderRadius: 4, fontSize: 12, fontWeight: 700 }}>
                        {o.status}
                      </span>
                    </td>
                    <td>
                      {STATUS_NEXT[o.status] && (
                        <button className="btn-sm" onClick={() => updateOrderStatus(o.id, STATUS_NEXT[o.status])}>
                          → {STATUS_NEXT[o.status]}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'scan' && (
        <div style={{ maxWidth: 560 }}>
          <div className="card">
            <h3 style={{ marginBottom: 8, fontSize: 15 }}>Pre-Spray Product Gate</h3>
            <p style={{ fontSize: 13, color: 'var(--gray-500)', marginBottom: 16 }}>
              Enter the PCPB registration number from the product label and select the crop cycle for an instant green / amber / red clearance.
            </p>
            <label>PCPB Registration No.</label>
            <input
              value={scanForm.pcpb_reg_no}
              onChange={e => setScanForm(f => ({ ...f, pcpb_reg_no: e.target.value }))}
              placeholder="e.g. PCPB-001"
            />
            <label>Crop Cycle (optional — needed for PHI check)</label>
            <select value={scanForm.crop_cycle_id} onChange={e => setScanForm(f => ({ ...f, crop_cycle_id: e.target.value }))}>
              <option value="">Select…</option>
              {cycles.map(c => (
                <option key={c.id} value={c.id}>
                  {c.farm_name} — {c.crop} → {c.destination} ({c.plot_name})
                </option>
              ))}
            </select>
            <button
              className="btn-primary"
              style={{ marginTop: 12 }}
              disabled={scanLoading || !scanForm.pcpb_reg_no}
              onClick={runScan}
            >
              {scanLoading ? 'Scanning…' : 'Scan Product'}
            </button>
          </div>

          {scanResult && !scanResult.error && (
            <div style={{
              marginTop: 16, padding: '16px 20px', borderRadius: 8,
              border: `2px solid ${SCAN_BORDER[scanResult.colour]}`,
              background: SCAN_BG[scanResult.colour],
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                <span style={{ fontSize: 28 }}>{SCAN_ICON[scanResult.colour]}</span>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 16 }}>{scanResult.product.trade_name}</div>
                  <div style={{ fontSize: 12, color: 'var(--gray-500)' }}>
                    {scanResult.product.active_ingredient} · {scanResult.product.pcpb_reg_no}
                    {scanResult.crop && ` · ${scanResult.crop} → ${scanResult.destination}`}
                  </div>
                </div>
              </div>
              {scanResult.reasons.map((r, i) => (
                <div key={i} style={{
                  fontSize: 13, marginBottom: 6, padding: '6px 10px', borderRadius: 4,
                  background: REASON_BG[r.severity] || REASON_BG.default,
                }}>
                  {r.message_en}
                </div>
              ))}
            </div>
          )}
          {scanResult?.error && (
            <div style={{ marginTop: 12, color: '#ef4444', fontSize: 13 }}>{scanResult.error}</div>
          )}
        </div>
      )}

      {showProduct && (
        <Modal title="Add Product" onClose={() => setShowProduct(false)}>
          {[['supplier_name','Supplier Name'],['trade_name','Trade Name'],['active_ingredient','Active Ingredient'],['pcpb_reg_no','PCPB Reg No'],['price_kes','Price (KES)'],['unit','Unit'],['county','County']].map(([k,l]) => (
            <div key={k}><label>{l}</label><input value={productForm[k]} onChange={e => setProductForm(f => ({ ...f, [k]: e.target.value }))} /></div>
          ))}
          <label>Category</label>
          <select value={productForm.category} onChange={e => setProductForm(f => ({ ...f, category: e.target.value }))}>
            {['pesticide','fertiliser','seed','equipment','other'].map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={createProduct}>Add</button>
        </Modal>
      )}

      {showOrder && (
        <Modal title="Place Order" onClose={() => setShowOrder(false)}>
          <label>Farmer</label>
          <select value={orderForm.farmer_id} onChange={e => setOrderForm(f => ({ ...f, farmer_id: e.target.value }))}>
            <option value="">Select…</option>
            {farmers.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <label>Product</label>
          <select value={orderForm.product_id} onChange={e => setOrderForm(f => ({ ...f, product_id: e.target.value }))}>
            <option value="">Select…</option>
            {products.map(p => <option key={p.id} value={p.id}>{p.trade_name} — {p.supplier_name}</option>)}
          </select>
          <label>Quantity</label>
          <input type="number" value={orderForm.quantity} onChange={e => setOrderForm(f => ({ ...f, quantity: e.target.value }))} />
          <label>Unit</label>
          <input value={orderForm.unit} onChange={e => setOrderForm(f => ({ ...f, unit: e.target.value }))} placeholder="kg / litre / pack" />
          <label>Notes</label>
          <textarea value={orderForm.notes} onChange={e => setOrderForm(f => ({ ...f, notes: e.target.value }))} rows={2} />
          <button className="btn-primary" style={{ marginTop: 12 }} onClick={createOrder}>Order</button>
        </Modal>
      )}
    </div>
  )
}
