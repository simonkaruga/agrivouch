// Scan a lot's QR code (or type its code) to see the lot on the phone.
import { useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { useField } from './context'
import { useCache, Input, Screen, cropLabel } from './common'

export function findLot(lots = [], raw) {
  const s = String(raw ?? '').trim()
  if (!s) return null
  const passport = s.match(/\/v\/([A-Z2-7]{10})\b/i)?.[1]?.toUpperCase()
  return lots.find((l) => (passport && l.passport_code === passport) || l.lot_code?.toUpperCase() === s.toUpperCase()
    || l.passport_code === s.toUpperCase()) ?? null
}

export default function ScanQr() {
  const { t } = useField()
  const cache = useCache()
  const [code, setCode] = useState('')
  const [lot, setLot] = useState(undefined)
  const [camera, setCamera] = useState(false)
  const [camError, setCamError] = useState('')
  const video = useRef(null)
  const stream = useRef(null)

  const stop = () => { stream.current?.getTracks().forEach((tr) => tr.stop()); stream.current = null; setCamera(false) }
  useEffect(() => stop, [])
  const open = (value) => setLot(findLot(cache?.lots, value))

  const start = async () => {
    setCamError('')
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
      setCamera(true)
      requestAnimationFrame(function scan() {
        const v = video.current
        if (!stream.current || !v) return
        if (v.readyState === v.HAVE_ENOUGH_DATA) {
          if (!v.srcObject) v.srcObject = stream.current
          const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight
          const ctx = c.getContext('2d'); ctx.drawImage(v, 0, 0)
          const hit = jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height)
          if (hit?.data) { setCode(hit.data); open(hit.data); stop(); return }
        } else if (!v.srcObject) { v.srcObject = stream.current; v.play?.() }
        requestAnimationFrame(scan)
      })
    } catch { setCamError(t.cameraOff); stop() }
  }

  if (!cache) return null
  return (
    <Screen title={t.scan}>
      {!camera && <button type="button" className="field-btn field-btn-primary" onClick={start}>📷 {t.scan}</button>}
      {camera && <><video ref={video} playsInline muted style={{ width: '100%', borderRadius: 12 }} /><button type="button" className="field-btn" onClick={stop}>{t.back}</button></>}
      {camError && <div className="field-error">{camError}</div>}
      <Input label={t.lotCode} value={code} onChange={(v) => { setCode(v); setLot(undefined) }} />
      <button type="button" className="field-btn" onClick={() => open(code)}>{t.open}</button>
      {lot === null && <div className="field-error">{t.notOnPhone}</div>}
      {lot && (
        <div className="field-status" style={{ display: 'block' }}>
          <div style={{ fontSize: 20, fontWeight: 700 }}>{lot.lot_code}</div>
          <div>{cropLabel(lot.crop)} · {t.destination}: {lot.destination}</div>
          <div>{t.status}: {lot.status}</div>
        </div>
      )}
    </Screen>
  )
}
