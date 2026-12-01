import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import api from './api'

/** One browser tab = one client id. Only a single module may own the camera at any time. */
export const CLIENT_ID = Math.random().toString(36).slice(2, 10)
let active = null // { owner, stream, hb }

export const prefs = {
  get deviceId() { try { return localStorage.getItem('cam.deviceId') || '' } catch { return '' } },
  set deviceId(v) { try { localStorage.setItem('cam.deviceId', v || '') } catch { /* ignore */ } },
}

export async function listCameras() {
  if (!navigator.mediaDevices?.enumerateDevices) return { cameras: [], error: 'Camera access requires localhost or HTTPS and a modern browser.' }
  let devs = await navigator.mediaDevices.enumerateDevices()
  let cams = devs.filter((d) => d.kind === 'videoinput')
  if (cams.length && !cams[0].label && !active) {
    try { // labels are only exposed after permission has been granted once
      const s = await navigator.mediaDevices.getUserMedia({ video: true })
      s.getTracks().forEach((t) => t.stop())
      devs = await navigator.mediaDevices.enumerateDevices()
      cams = devs.filter((d) => d.kind === 'videoinput')
    } catch (e) { return { cameras: cams, error: permissionMessage(e) } }
  }
  return { cameras: cams.map((c, i) => ({ deviceId: c.deviceId, label: c.label || `Camera ${i + 1}` })), error: null }
}

export function permissionMessage(e) {
  const n = e?.name
  if (n === 'NotAllowedError') return 'Camera permission was denied. Allow camera access in the browser address bar and retry.'
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'The selected camera was not found. Reconnect it or choose another camera.'
  if (n === 'NotReadableError') return 'The camera is in use by another application. Close it (Zoom, Teams, other browser tabs) and retry.'
  return e?.message || 'Unable to access the camera.'
}

export async function releaseCamera(owner) {
  if (!active || (owner && active.owner !== owner)) return
  clearInterval(active.hb)
  active.stream.getTracks().forEach((t) => t.stop())
  const o = active.owner
  active = null
  try { await api.post('/camera/unlock', { owner: o, label: CLIENT_ID }) } catch { /* ignore */ }
}

export async function acquireCamera(owner, { deviceId, width = 640, height = 480 } = {}) {
  if (active && active.owner !== owner) throw new Error(`The camera is currently used by "${active.owner}". Stop it first.`)
  if (active) await releaseCamera(owner)
  await api.post('/camera/lock', { owner, label: CLIENT_ID }).catch((e) => {
    if (e.response?.status === 409) throw new Error(e.response.data.detail)
  })
  let stream
  try {
    const video = { width: { ideal: width }, height: { ideal: height } }
    if (deviceId) video.deviceId = { exact: deviceId }
    stream = await navigator.mediaDevices.getUserMedia({ video, audio: false })
  } catch (e) {
    await api.post('/camera/unlock', { owner, label: CLIENT_ID }).catch(() => {})
    throw new Error(permissionMessage(e))
  }
  const hb = setInterval(() => api.post('/camera/lock', { owner, label: CLIENT_ID }).catch(() => {}), 8000)
  active = { owner, stream, hb }
  return stream
}

const COLORS = {
  verified: '#16a34a', marked: '#16a34a', already_marked: '#0e7490', liveness: '#d97706', confirming: '#d97706', scanning: '#3b82f6',
  unknown: '#dc2626', uncertain: '#d97706', liveness_failed: '#dc2626', mismatch: '#dc2626', not_in_class: '#7c3aed',
}
const STATUS_TEXT = {
  verified: 'Verified', marked: 'Present', already_marked: 'Already marked', liveness: 'Liveness check', confirming: 'Confirming', scanning: 'Verifying…',
  unknown: 'Unknown Person', uncertain: 'Uncertain', liveness_failed: 'Liveness failed', mismatch: 'Not the selected student', not_in_class: 'Not in this class',
}
export const statusText = (s) => STATUS_TEXT[s] || s

/**
 * Live camera view with an overlay for detected faces. Handles permission errors, device removal (auto-reconnect)
 * and releases the camera when it stops or the page is left.
 * ref API: capture({maxWidth, quality}) -> Promise<Blob|null>
 */
export const CameraPanel = forwardRef(function CameraPanel({ owner, running, deviceId, faces = [], resolution, onStatus, boxes, hint, large }, ref) {
  const video = useRef(null)
  const canvas = useRef(null)
  const grab = useRef(document.createElement('canvas'))
  const [state, setState] = useState({ status: 'idle', error: '' })
  const retry = useRef(null)
  const statusCb = useRef(onStatus)
  statusCb.current = onStatus

  const set = useCallback((s) => { setState(s); statusCb.current?.(s) }, [])

  const start = useCallback(async () => {
    set({ status: 'connecting', error: '' })
    try {
      const stream = await acquireCamera(owner, { deviceId: deviceId || undefined, width: resolution?.width, height: resolution?.height })
      const v = video.current
      if (!v) { await releaseCamera(owner); return }
      v.srcObject = stream
      await v.play().catch(() => {})
      const track = stream.getVideoTracks()[0]
      track.addEventListener('ended', () => {
        set({ status: 'disconnected', error: 'Camera disconnected. Reconnect the camera; it will resume automatically.' })
        releaseCamera(owner)
        clearTimeout(retry.current)
        retry.current = setTimeout(start, 3000)
      })
      set({ status: 'live', error: '', label: track.label, settings: track.getSettings() })
    } catch (e) {
      set({ status: 'error', error: e.message })
    }
  }, [owner, deviceId, resolution?.width, resolution?.height, set])

  useEffect(() => {
    if (!running) return undefined
    start()
    return () => {
      clearTimeout(retry.current)
      if (video.current) video.current.srcObject = null
      releaseCamera(owner)
      set({ status: 'idle', error: '' })
    }
  }, [running, start, owner, set])

  useEffect(() => () => { clearTimeout(retry.current); releaseCamera(owner) }, [owner])

  useImperativeHandle(ref, () => ({
    capture: ({ maxWidth = 640, quality = 0.8 } = {}) => new Promise((resolve) => {
      const v = video.current
      if (!v || !v.videoWidth) return resolve(null)
      const s = Math.min(1, maxWidth / v.videoWidth)
      const c = grab.current
      c.width = Math.round(v.videoWidth * s)
      c.height = Math.round(v.videoHeight * s)
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height)
      c.toBlob((b) => resolve(b), 'image/jpeg', quality)
    }),
  }))

  // overlay (mirrored preview: x is flipped; text is drawn upright)
  useEffect(() => {
    const c = canvas.current, v = video.current
    if (!c || !v) return
    const W = (c.width = c.clientWidth), H = (c.height = c.clientHeight)
    const ctx = c.getContext('2d')
    ctx.clearRect(0, 0, W, H)
    const vw = v.videoWidth || 4, vh = v.videoHeight || 3
    const scale = Math.max(W / vw, H / vh) // object-fit: cover
    const ox = (W - vw * scale) / 2, oy = (H - vh * scale) / 2
    const items = boxes ? boxes.map((b) => ({ box: b, status: 'scanning', label: '' })) : faces
    items.forEach((f) => {
      const [x1, y1, x2, y2] = f.box
      const px1 = ox + (1 - x2) * vw * scale, px2 = ox + (1 - x1) * vw * scale
      const py1 = oy + y1 * vh * scale, py2 = oy + y2 * vh * scale
      const col = COLORS[f.status] || '#3b82f6'
      ctx.strokeStyle = col
      ctx.lineWidth = 2.5
      ctx.strokeRect(px1, py1, px2 - px1, py2 - py1)
      const text = f.label ? `${f.label}${f.student ? '' : ''}` : statusText(f.status) || ''
      const sub = f.label ? statusText(f.status) : ''
      if (text) {
        ctx.font = '600 13px Inter, Segoe UI, sans-serif'
        const tw = Math.max(ctx.measureText(text).width, ctx.measureText(sub).width) + 14
        const th = sub ? 38 : 22
        const ty = py1 - th - 2 < 0 ? py2 + 2 : py1 - th - 2
        ctx.fillStyle = col
        ctx.fillRect(px1, ty, tw, th)
        ctx.fillStyle = '#fff'
        ctx.fillText(text, px1 + 7, ty + 15)
        if (sub) { ctx.font = '500 11px Inter, Segoe UI, sans-serif'; ctx.fillText(sub, px1 + 7, ty + 31) }
      }
    })
  }, [faces, boxes, state.status])

  return (
    <div className={`camera ${large ? 'camera-large' : ''}`}>
      <video ref={video} playsInline muted className="camera-video" />
      <canvas ref={canvas} className="camera-overlay" />
      {state.status !== 'live' && (
        <div className="camera-msg">
          <div className="camera-msg-title">
            {state.status === 'connecting' ? 'Starting camera…' : state.status === 'error' || state.status === 'disconnected' ? 'Camera unavailable' : 'Camera is off'}
          </div>
          <div className="camera-msg-body">{state.error || 'Press Start to open the selected camera.'}</div>
        </div>
      )}
      {state.status === 'live' && <span className="camera-badge"><i /> LIVE</span>}
      {hint && state.status === 'live' && <div className="camera-hint">{hint}</div>}
    </div>
  )
})

/** Sequential frame loop: capture -> send -> wait -> next. Never overlaps requests. */
export function useFrameLoop(enabled, camRef, send, intervalMs = 120, maxWidth = 640, quality = 0.8) {
  const sendRef = useRef(send)
  sendRef.current = send
  useEffect(() => {
    if (!enabled) return undefined
    let stop = false
    let timer
    const tick = async () => {
      if (stop) return
      const blob = await camRef.current?.capture({ maxWidth, quality })
      if (blob && !stop) {
        try { await sendRef.current(blob) } catch { /* handled by caller */ }
      }
      if (!stop) timer = setTimeout(tick, intervalMs)
    }
    timer = setTimeout(tick, 400)
    return () => { stop = true; clearTimeout(timer) }
  }, [enabled, camRef, intervalMs, maxWidth, quality])
}

export function useCameras() {
  const [state, setState] = useState({ cameras: [], error: null, loading: true })
  const refresh = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }))
    const r = await listCameras()
    setState({ ...r, loading: false })
  }, [])
  useEffect(() => {
    refresh()
    const h = () => refresh()
    navigator.mediaDevices?.addEventListener?.('devicechange', h)
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', h)
  }, [refresh])
  return { ...state, refresh }
}
