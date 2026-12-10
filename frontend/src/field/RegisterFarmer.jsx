// Register a farmer, their farm and one plot (GPS point or walked boundary), with consent.
// Needs a connection: the farmer must exist on the server before records can be linked to them.
import { useEffect, useRef, useState } from 'react'
import api from '../api/client'
import { useField } from './context'
import { Input, Select, Screen } from './common'
import { polygonAreaHa, toGeoJSON, centroid, acceptFix, currentPosition } from './geo'

export default function RegisterFarmer() {
  const { t, online } = useField()
  const [form, setForm] = useState({ language: 'sw' })
  const [points, setPoints] = useState([])
  const [walking, setWalking] = useState(false)
  const [point, setPoint] = useState(null)
  const [consent, setConsent] = useState(false)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const watch = useRef(null)
  const set = (k) => (v) => { setForm((f) => ({ ...f, [k]: v })); setMsg(null) }

  useEffect(() => () => { if (watch.current !== null) navigator.geolocation?.clearWatch(watch.current) }, [])

  const startWalk = () => {
    if (!navigator.geolocation) return setMsg({ error: 'GPS' })
    setPoints([]); setWalking(true)
    watch.current = navigator.geolocation.watchPosition((p) => {
      const fix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }
      setPoints((pts) => (acceptFix(pts, fix) ? [...pts, { lat: fix.lat, lng: fix.lng }] : pts))
    }, () => {}, { enableHighAccuracy: true, maximumAge: 0 })
  }
  const finishWalk = () => {
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current)
    watch.current = null; setWalking(false)
  }
  const polygon = points.length >= 3 ? points : null
  const area = polygon ? +polygonAreaHa(polygon).toFixed(2) : (form.area_ha ? Number(form.area_ha) : null)

  if (!online) return <Screen title={t.register}><div className="field-error">{t.needsOnline}</div></Screen>

  const submit = async () => {
    if (!form.name?.trim()) return setMsg({ error: t.required })
    if (area !== null && area >= 4 && !polygon) return setMsg({ error: t.needsPolygon })
    if (!consent) return setMsg({ error: t.required })
    setBusy(true)
    try {
      const { data: farmer } = await api.post('/farmers', { name: form.name.trim(), ...(form.phone ? { phone: form.phone.trim() } : {}), language: form.language })
      const { data: farm } = await api.post('/farms', { farmer_id: farmer.id, name: form.farm_name?.trim() || `${form.name.trim()} Farm`, village: form.village || null, county: form.county || null })
      const where = polygon ? centroid(polygon) : point
      await api.post(`/farms/${farm.id}/plots`, { name: form.plot_name?.trim() || 'Plot 1', area_ha: area, lat: where?.lat ?? null, lng: where?.lng ?? null,
        boundary_geojson: polygon ? toGeoJSON(polygon) : null })
      await api.post(`/farmers/${farmer.id}/consent`, { scope: 'records' })
      setMsg({ ok: t.registered }); setForm({ language: 'sw' }); setPoints([]); setPoint(null); setConsent(false)
    } catch (e) {
      setMsg({ error: e?.response?.data?.error || e.message })
    } finally { setBusy(false) }
  }

  return (
    <Screen title={t.register}>
      <Input label={t.farmerName} value={form.name} onChange={set('name')} required />
      <Input label={t.phone} inputMode="tel" value={form.phone} onChange={set('phone')} />
      <Select label="Language / Lugha" value={form.language} onChange={set('language')} options={[{ value: 'sw', label: 'Kiswahili' }, { value: 'en', label: 'English' }]} />
      <Input label={t.village} value={form.village} onChange={set('village')} />
      <Input label={t.county} value={form.county} onChange={set('county')} />
      <Input label={t.plotName} value={form.plot_name} onChange={set('plot_name')} />
      <Input label={t.plotArea} type="number" inputMode="decimal" min="0" step="0.01" value={polygon ? area : form.area_ha} onChange={set('area_ha')} disabled={!!polygon} />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <button type="button" className="field-btn" onClick={async () => { const p = await currentPosition(); setPoint(p); setMsg(p ? null : { error: 'GPS' }) }}>{t.gpsPoint}</button>
        {walking
          ? <button type="button" className="field-btn field-btn-primary" onClick={finishWalk}>{t.finish} ({points.length})</button>
          : <button type="button" className="field-btn" onClick={startWalk}>{t.walk}</button>}
      </div>
      {point && !polygon && <div className="field-note">{point.lat}, {point.lng} (±{Math.round(point.accuracy)} m)</div>}
      {polygon && <div className="field-note">{points.length} {t.points} · {t.area} {area} ha</div>}
      <label className="field-note" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ width: 24, height: 24 }} />
        {t.consent}
      </label>
      {msg?.error && <div className="field-error" role="alert">{msg.error}</div>}
      {msg?.ok && <div className="field-ok" role="status">{msg.ok}</div>}
      <button className="field-btn field-btn-primary" type="button" onClick={submit} disabled={busy || walking}>{t.registerBtn}</button>
    </Screen>
  )
}
