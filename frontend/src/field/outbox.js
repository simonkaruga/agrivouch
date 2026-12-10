// Offline outbox for the field app (IndexedDB). Each record gets a client UUID that is also its
// server id, so a replayed sync can never create a second copy.
import { openDB, deleteDB } from 'idb'

const DB = 'agrivouch-field'
let dbp = null
const db = () => (dbp ||= openDB(DB, 1, {
  upgrade(d) {
    const s = d.createObjectStore('outbox', { keyPath: 'id' })
    s.createIndex('status', 'status')
    d.createObjectStore('meta', { keyPath: 'key' })
  },
}))

export async function add(kind, record, photoBlob = null, meta = {}) {
  const id = crypto.randomUUID()
  const item = {
    id, kind, status: 'pending', error: null, created_at: new Date().toISOString(), photoBlob, meta,
    record: { ...record, id, captured_at: record.captured_at ?? new Date().toISOString() },
  }
  await (await db()).put('outbox', item)
  return item
}
export const get = async (id) => (await db()).get('outbox', id)
export const all = async () => (await (await db()).getAll('outbox')).sort((a, b) => a.created_at.localeCompare(b.created_at))
export const pending = async () => (await (await db()).getAllFromIndex('outbox', 'status', 'pending')).sort((a, b) => a.created_at.localeCompare(b.created_at))
export async function mark(id, status, error = null, extra = {}) {
  const d = await db()
  const item = await d.get('outbox', id)
  if (!item) return null
  const next = { ...item, ...extra, status, error, updated_at: new Date().toISOString() }
  if (status === 'synced') next.photoBlob = null // the server has it now
  await d.put('outbox', next)
  return next
}
export async function remove(id) { await (await db()).delete('outbox', id) }
export const getMeta = async (key) => (await (await db()).get('meta', key))?.value ?? null
export async function setMeta(key, value) { await (await db()).put('meta', { key, value }) }

// Test helpers: drop the connection (as a reload would) or wipe everything.
export async function _close() { if (dbp) (await dbp).close(); dbp = null }
export async function _reset() { await _close(); await deleteDB(DB) }
