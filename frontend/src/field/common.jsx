// Building blocks shared by the field screens.
import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import * as outbox from './outbox'
import { compressPhoto } from './photo'
import { useField } from './context'

/** The offline cache of rules, products, cycles and lots (null while loading, {} if never synced). */
const signedIn = () => { try { return JSON.parse(localStorage.getItem('user')) ?? {} } catch { return {} } }

/** The offline rule cache, or {} (no cache) when it was downloaded for another organisation. */
export function useCache() {
  const [cache, setCache] = useState(null)
  const { user } = useField()
  useEffect(() => {
    outbox.getMeta('fieldCache').then((c) => setCache(c && (!c.owner || c.owner.org_id === user?.org_id) ? c : {}))
  }, [user?.org_id])
  return cache
}

export const nowLocal = () => {
  const d = new Date(); d.setSeconds(0, 0)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
export const toIso = (local) => (local ? new Date(local).toISOString() : new Date().toISOString())
export const cropLabel = (c) => String(c ?? '').replace(/_/g, ' ')

export function Field({ label, children, required }) {
  const id = useId()
  return (
    <div className="field-group">
      <label className="field-label" htmlFor={id}>{label}{required ? ' *' : ''}</label>
      {children(id)}
    </div>
  )
}

export function Select({ label, value, onChange, options, required, placeholder }) {
  const { t } = useField()
  return (
    <Field label={label} required={required}>
      {(id) => (
        <select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value)} required={required}>
          <option value="">{placeholder ?? t.choose}</option>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )}
    </Field>
  )
}

export function Input({ label, value, onChange, required, ...rest }) {
  return (
    <Field label={label} required={required}>
      {(id) => <input id={id} className="field-input" value={value ?? ''} onChange={(e) => onChange(e.target.value)} required={required} {...rest} />}
    </Field>
  )
}

export const cycleOptions = (cycles = []) => cycles.map((c) => ({
  value: c.id, label: `${c.farmer_name} · ${cropLabel(c.crop)} · ${c.plot_name}${c.destination ? ` → ${c.destination_country || c.destination}` : ''}`,
}))

export function PhotoInput({ onChange }) {
  const { t } = useField()
  const [name, setName] = useState('')
  return (
    <Field label={t.photo}>
      {(id) => (
        <>
          <input id={id} type="file" accept="image/*" capture="environment" className="field-input"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (!f) return onChange(null)
              setName(f.name)
              try { onChange(await compressPhoto(f)) } catch { onChange(null) }
            }} />
          {name && <span className="field-note">{name}</span>}
        </>
      )}
    </Field>
  )
}

/** A save button that locks while its async handler runs (GPS can take seconds), so a second tap cannot queue a duplicate. */
export function SaveButton({ onSave, label, busyLabel, className = 'field-btn field-btn-primary', disabled }) {
  const [busy, setBusy] = useState(false)
  const run = async () => {
    if (busy) return
    setBusy(true)
    try { await onSave() } finally { setBusy(false) }
  }
  return <button className={className} type="button" onClick={run} disabled={busy || disabled}>{busy ? busyLabel : label}</button>
}

export function Screen({ title, children }) {
  const { t } = useField()
  return (
    <div className="field-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, fontSize: 22 }}>{title}</h2>
        <Link className="field-btn" to="/field">{t.back}</Link>
      </div>
      {children}
    </div>
  )
}

/** Queue a record; returns the outbox item. */
export async function queue(kind, record, { photo = null, meta = {}, refresh } = {}) {
  const item = await outbox.add(kind, record, photo, meta, signedIn())
  await refresh?.()
  return item
}
