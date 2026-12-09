import { NavLink, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

const links = [
  { to: '/',              label: 'Dashboard',     icon: '📊' },
  { to: '/farmers',       label: 'Farmers',       icon: '👨\u200d🌾' },
  { to: '/farms',         label: 'Farms',         icon: '🌱' },
  { to: '/farm-ops',      label: 'Farm Ops',      icon: '🧪' },
  { to: '/compliance',    label: 'Compliance',    icon: '✅' },
  { to: '/certification', label: 'Certification', icon: '🏅' },
  { to: '/quality',       label: 'Quality & Lab', icon: '🔬' },
  { to: '/traceability',  label: 'Traceability',  icon: '🔍' },
  { to: '/packhouse',     label: 'Packhouse',     icon: '📦' },
  { to: '/export-docs',   label: 'Export Docs',   icon: '📄' },
  { to: '/logistics',     label: 'Logistics',     icon: '✈️' },
  { to: '/market',        label: 'Market & Pay',  icon: '💰' },
  { to: '/finance',       label: 'Finance',       icon: '🏦' },
  { to: '/analytics',     label: 'Analytics',     icon: '📈' },
  { to: '/ai',            label: 'AI Assistant',  icon: '🤖' },
  { to: '/rejection',     label: 'Rejections',    icon: '⚠️' },
  { to: '/shock-radar',   label: 'Shock Radar',   icon: '🚨' },
  { to: '/food-safety',   label: 'Food Safety',   icon: '💧' },
  { to: '/workers',       label: 'Workers',       icon: '👷' },
  { to: '/training',      label: 'Training',      icon: '📚' },
  { to: '/weather',       label: 'Weather',       icon: '🌦️' },
  { to: '/agrovet',       label: 'Agrovet',       icon: '🧴' },
  { to: '/production',    label: 'Production Plan', icon: '📅' },
  { to: '/esg',           label: 'ESG',           icon: '🌍' },
  { to: '/open-api',      label: 'Open API',      icon: '🔌', roles: ['admin', 'exporter_manager'] },
  { to: '/admin',         label: 'Admin',         icon: '⚙️', roles: ['admin'] },
]

export default function Sidebar() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  const handleLogout = () => { logout(); navigate('/login') }

  return (
    <aside style={{
      width: 220, minHeight: '100vh', background: '#145c2d', color: '#fff',
      display: 'flex', flexDirection: 'column', flexShrink: 0
    }}>
      <div style={{ padding: '24px 20px 16px', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
        <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: '-0.5px' }}>🌿 Agrivouch</div>
        <div style={{ fontSize: 11, opacity: 0.7, marginTop: 2 }}>Vouched farm to destination</div>
      </div>

      <nav style={{ flex: 1, padding: '12px 0', overflowY: 'auto' }}>
        {links
          .filter(l => !l.roles || l.roles.includes(user?.role))
          .map(l => (
            <NavLink key={l.to} to={l.to} end={l.to === '/'}
              style={({ isActive }) => ({
                display: 'flex', alignItems: 'center', gap: 10,
                padding: '9px 20px', fontSize: 13, fontWeight: 600,
                color: isActive ? '#fff' : 'rgba(255,255,255,0.7)',
                background: isActive ? 'rgba(255,255,255,0.15)' : 'transparent',
                textDecoration: 'none', borderLeft: isActive ? '3px solid #fff' : '3px solid transparent',
                transition: 'all 0.15s'
              })}>
              <span>{l.icon}</span> {l.label}
            </NavLink>
          ))}
      </nav>

      <div style={{ padding: '16px 20px', borderTop: '1px solid rgba(255,255,255,0.1)' }}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 2 }}>{user?.name}</div>
        <div style={{ fontSize: 11, opacity: 0.6, marginBottom: 12, textTransform: 'capitalize' }}>{user?.role?.replace('_', ' ')}</div>
        <button onClick={handleLogout} style={{
          width: '100%', background: 'rgba(255,255,255,0.15)', color: '#fff',
          border: 'none', borderRadius: 6, padding: '8px', fontSize: 13, cursor: 'pointer'
        }}>Sign out</button>
      </div>
    </aside>
  )
}
