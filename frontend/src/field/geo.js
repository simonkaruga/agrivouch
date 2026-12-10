// Plot geometry from phone GPS. Area uses the shoelace formula on an equirectangular projection
// around the polygon's mean latitude, accurate to well under 1% at farm scale.
const R = 6371008.8 // mean Earth radius, metres

export function polygonAreaHa(points) {
  if (!points || points.length < 3) return 0
  const lat0 = (points.reduce((s, p) => s + p.lat, 0) / points.length) * Math.PI / 180
  const xy = points.map((p) => [R * (p.lng * Math.PI / 180) * Math.cos(lat0), R * (p.lat * Math.PI / 180)])
  let twice = 0
  for (let i = 0; i < xy.length; i++) {
    const [x1, y1] = xy[i]; const [x2, y2] = xy[(i + 1) % xy.length]
    twice += x1 * y2 - x2 * y1
  }
  return Math.abs(twice) / 2 / 10_000
}

export function distanceM(a, b) {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad; const dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

export const centroid = (points) => ({
  lat: +(points.reduce((s, p) => s + p.lat, 0) / points.length).toFixed(6),
  lng: +(points.reduce((s, p) => s + p.lng, 0) / points.length).toFixed(6),
})

/** Closed GeoJSON polygon with coordinates rounded to 6 decimals (EUDR precision). */
export const toGeoJSON = (points) => {
  const ring = points.map((p) => [+p.lng.toFixed(6), +p.lat.toFixed(6)])
  return { type: 'Polygon', coordinates: [[...ring, ring[0]]] }
}

/** Keep a GPS fix only if it is accurate enough and at least minStep metres from the last kept point. */
export function acceptFix(points, fix, { maxAccuracyM = 25, minStepM = 5 } = {}) {
  if (fix.accuracy > maxAccuracyM) return false
  const last = points[points.length - 1]
  return !last || distanceM(last, fix) >= minStepM
}

/** One-off position, resolving null instead of failing when GPS is unavailable or slow. */
export function currentPosition(timeout = 8000) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null)
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), accuracy: p.coords.accuracy }),
      () => resolve(null), { enableHighAccuracy: true, timeout, maximumAge: 60_000 })
  })
}
