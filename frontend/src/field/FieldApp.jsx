// The field app at /field: installable, works offline, big buttons, English and Swahili.
import { useCallback, useEffect, useState } from 'react'
import { Routes, Route, Link } from 'react-router-dom'
import api from '../api/client'
import { useAuth } from '../context/AuthContext'
import { hasPermission } from '@shared/auth/permissions.js'
import { useLang } from '../lib/lang'
import { farmDateTime } from '../lib/date'
import { strings } from './strings'
import * as outbox from './outbox'
import { syncNow } from './sync'
import { FieldContext } from './context'
import Spray from './Spray'
import Scouting from './Scouting'
import Harvest from './Harvest'
import Delivery from './Delivery'
import Intake from './Intake'
import RegisterFarmer from './RegisterFarmer'
import ScanQr from './ScanQr'

function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))
  useEffect(() => {
    const on = () => setOnline(true); const off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  return online
}

function useInstall() {
  useEffect(() => {
    if (!document.querySelector('link[rel="manifest"]')) {
      const l = document.createElement('link'); l.rel = 'manifest'; l.href = '/field.webmanifest'; document.head.appendChild(l)
    }
    if (import.meta.env.MODE !== 'test' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/field-sw.js', { scope: '/field' }).catch(() => {})
    }
  }, [])
}

export function PinLogin({ t, onDone, onCancel }) {
  const { pinLogin } = useAuth()
  const [phone, setPhone] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const submit = async (e) => {
    e.preventDefault(); setError('')
    try { await pinLogin(phone.trim(), pin); onDone?.() } catch { setError(t.signInFailed) }
  }
  return (
    <form className="field-card" onSubmit={submit}>
      <label className="field-label" htmlFor="field-phone">{t.phone}</label>
      <input id="field-phone" className="field-input" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required />
      <label className="field-label" htmlFor="field-pin">{t.pin}</label>
      <input id="field-pin" className="field-input" inputMode="numeric" type="password" pattern="\d{4,6}" value={pin} onChange={(e) => setPin(e.target.value)} required />
      {error && <div className="field-error" role="alert">{error}</div>}
      <button className="field-btn field-btn-primary" type="submit">{t.signIn}</button>
      {onCancel && <button className="field-btn" type="button" onClick={onCancel}>{t.back}</button>}
    </form>
  )
}

const KIND_LABEL = { applications: 'spray', scouting: 'scouting', harvests: 'harvest', deliveries: 'delivery', intakes: 'intake' }

// [path, label key, icon, permission the API checks for that record (null: anyone signed in)]
const TILES = [
  ['spray', 'spray', '🧪', 'farmops.write'], ['scouting', 'scouting', '🔍', 'farmops.write'], ['harvest', 'harvest', '🧺', 'farmops.write'],
  ['delivery', 'delivery', '🚚', 'packhouse.write'], ['intake', 'intake', '📦', 'packhouse.write'],
  ['register', 'register', '👩‍🌾', 'registry.write'], ['scan', 'scan', '📷', null],
]

function Home({ t, role, pendingCount, othersCount, refused, onDismiss, lastSync, onSync, syncing }) {
  return (
    <>
      <div className="field-status">
        <div><span className="field-muted">{t.pending}</span> <strong data-testid="pending-count">{pendingCount}</strong></div>
        <div><span className="field-muted">{t.lastSync}</span>{' '}
          <span data-testid="last-sync">{lastSync ? `${farmDateTime(lastSync.at)}${lastSync.ok ? '' : ` · ${t.syncFailed}`}` : t.never}</span></div>
      </div>
      <button className="field-btn field-btn-primary field-btn-wide" onClick={onSync} disabled={syncing}>{syncing ? t.syncing : `⟳ ${t.sync}`}</button>
      {othersCount > 0 && <div className="field-note">{t.otherOfficers} <strong data-testid="others-count">{othersCount}</strong></div>}
      {refused.length > 0 && (
        <div className="field-error" role="alert">
          <strong>{t.notAccepted}</strong>
          <ul className="field-list">
            {refused.map((it) => (
              <li key={it.id}>{t[KIND_LABEL[it.kind]] ?? it.kind} · {farmDateTime(it.created_at)}: {it.error}{' '}
                <button type="button" className="field-link" onClick={() => onDismiss(it.id)}>{t.dismiss}</button></li>
            ))}
          </ul>
        </div>
      )}
      <nav className="field-tiles">
        {TILES.filter(([, , , perm]) => !perm || hasPermission(role, perm)).map(([path, key, icon]) => (
          <Link key={path} to={`/field/${path}`} className="field-tile"><span aria-hidden="true">{icon}</span>{t[key]}</Link>
        ))}
      </nav>
    </>
  )
}

export default function FieldApp() {
  const { user, logout } = useAuth()
  const [lang, setLang] = useLang()
  const t = strings(lang)
  const online = useOnline()
  const [pendingCount, setPendingCount] = useState(0)
  const [othersCount, setOthersCount] = useState(0)
  const [refused, setRefused] = useState([])
  const [lastSync, setLastSync] = useState(null)
  const [syncing, setSyncing] = useState(false)
  const [switching, setSwitching] = useState(false)
  useInstall()

  const refresh = useCallback(async () => {
    // Read everything first, then update together, so the screen never shows a half-refreshed state.
    const id = user?.id
    const [mine, everyone, refusedItems, last] = await Promise.all([outbox.pending(id), outbox.pending(), outbox.rejected(id), outbox.getMeta('lastSync')])
    setPendingCount(mine.length)
    setOthersCount(everyone.length - mine.length)
    setRefused(refusedItems)
    setLastSync(last)
  }, [user?.id])
  const onDismiss = async (itemId) => { await outbox.remove(itemId); refresh() }
  useEffect(() => { refresh() }, [refresh, user])

  const onSync = async () => {
    setSyncing(true)
    try { await syncNow(api, user) } finally { setSyncing(false); refresh() }
  }

  if (!user || switching) {
    return (
      <div className="field-app">
        <header className="field-header"><strong>{t.title}</strong>
          <button className="field-link" onClick={() => setLang(lang === 'sw' ? 'en' : 'sw')}>{t.language}</button></header>
        <PinLogin t={t} onDone={() => setSwitching(false)} onCancel={user ? () => setSwitching(false) : null} />
      </div>
    )
  }

  const ctx = { t, lang, online, refresh, user }
  return (
    <FieldContext.Provider value={ctx}>
      <div className="field-app">
        <header className="field-header">
          <div>
            <span className={`field-dot ${online ? 'on' : 'off'}`} title={online ? t.online : t.offline} aria-label={online ? t.online : t.offline} />
            <strong>{user.name}</strong>
          </div>
          <div className="field-header-actions">
            <button className="field-link" onClick={() => setLang(lang === 'sw' ? 'en' : 'sw')}>{t.language}</button>
            <button className="field-link" onClick={() => setSwitching(true)}>{t.switchOfficer}</button>
            <button className="field-link" onClick={logout}>{t.signOut}</button>
          </div>
        </header>
        <main className="field-main">
          <Routes>
            <Route index element={<Home t={t} role={user?.role} pendingCount={pendingCount} othersCount={othersCount} refused={refused} onDismiss={onDismiss} lastSync={lastSync} onSync={onSync} syncing={syncing} />} />
            <Route path="spray" element={<Spray />} />
            <Route path="scouting" element={<Scouting />} />
            <Route path="harvest" element={<Harvest />} />
            <Route path="delivery" element={<Delivery />} />
            <Route path="intake" element={<Intake />} />
            <Route path="register" element={<RegisterFarmer />} />
            <Route path="scan" element={<ScanQr />} />
          </Routes>
        </main>
      </div>
    </FieldContext.Provider>
  )
}
