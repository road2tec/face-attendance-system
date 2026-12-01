import { useEffect, useRef, useState } from 'react'
import { Play, Square } from 'lucide-react'
import api, { errMsg } from '../api'
import { useAuth } from '../auth'
import { CameraPanel } from '../camera'
import CameraPicker, { useCameraChoice } from '../CameraPicker'
import { Badge, Banner, PageHeader, Spinner, useLoad, useToast } from '../ui'

const RES = [[320, 240], [640, 480], [800, 600], [1280, 720]]

export default function CameraSettings() {
  const toast = useToast()
  const { isAdmin } = useAuth()
  const choice = useCameraChoice()
  const cam = useRef(null)
  const { data: settings, reload } = useLoad(async () => (await api.get('/settings')).data)
  const { data: status } = useLoad(async () => (await api.get('/camera/status')).data)
  const [running, setRunning] = useState(false)
  const [cs, setCs] = useState({})
  const [res, setRes] = useState('640x480')
  const [interval, setIntervalMs] = useState(120)
  useEffect(() => { if (settings) { setRes(`${settings.camera.width}x${settings.camera.height}`); setIntervalMs(settings.camera.frame_interval_ms) } }, [settings])
  if (!settings) return <Spinner />
  const [w, h] = res.split('x').map(Number)
  const save = async () => {
    try { await api.put('/settings', { camera: { width: w, height: h, frame_interval_ms: Number(interval) } }); toast.success('Camera settings saved'); reload() } catch (e) { toast.error(errMsg(e)) }
  }
  return (
    <>
      <PageHeader title="Camera Settings" subtitle="Detect, select and test the webcam used for registration and attendance" />
      <div className="grid g-att">
        <div className="card"><div className="card-body">
          <CameraPanel ref={cam} owner="settings" running={running} deviceId={choice.deviceId} resolution={{ width: w, height: h }} onStatus={setCs} large />
          <div className="row" style={{ marginTop: 12 }}>
            {!running ? <button className="btn btn-primary" disabled={!choice.deviceId} onClick={() => setRunning(true)}><Play size={16} /> Start preview</button>
              : <button className="btn" onClick={() => setRunning(false)}><Square size={16} /> Stop preview</button>}
            <Badge kind={cs.status === 'live' ? 'ok' : cs.status === 'error' || cs.status === 'disconnected' ? 'bad' : 'neutral'}>{{ live: 'Connected', connecting: 'Connecting…', error: 'Error', disconnected: 'Disconnected', idle: 'Not started' }[cs.status || 'idle']}</Badge>
            {cs.status === 'live' && <span className="muted small">{cs.label} · delivering {cs.settings?.width}×{cs.settings?.height} @ {Math.round(cs.settings?.frameRate || 0)} fps</span>}
          </div>
        </div></div>
        <div className="stack">
          <div className="card"><div className="card-head"><h2>Devices</h2></div><div className="card-body stack">
            <CameraPicker choice={choice} disabled={running} />
            <div className="muted small">{choice.cameras.length} camera(s) detected. An external USB webcam is preferred automatically; switch here at any time. The choice is remembered on this computer.</div>
            {choice.cameras.length === 0 && !choice.loading && <Banner kind="warn">No camera found. Plug in the USB webcam, allow camera access in the browser and press the refresh button.</Banner>}
          </div></div>
          <div className="card"><div className="card-head"><h2>Capture settings</h2></div><div className="card-body stack">
            <div className="field"><label>Resolution</label><select value={res} onChange={(e) => setRes(e.target.value)} disabled={!isAdmin}>{RES.map(([a, b]) => <option key={a} value={`${a}x${b}`}>{a} × {b}</option>)}</select>
              <div className="hint">Frames are downscaled to 640 px wide for recognition; 640×480 is recommended.</div></div>
            <div className="field"><label>Frame interval (ms)</label><input type="number" min={50} max={1000} step={10} value={interval} onChange={(e) => setIntervalMs(e.target.value)} disabled={!isAdmin} />
              <div className="hint">Pause between processed frames. Lower = more responsive, higher CPU use.</div></div>
            {isAdmin ? <button className="btn btn-primary" onClick={save}>Save settings</button> : <div className="muted small">Only administrators can change these defaults.</div>}
          </div></div>
          <div className="card"><div className="card-head"><h2>Status</h2></div><div className="card-body">
            <dl className="kv"><dt>Camera lock</dt><dd>{status?.in_use ? `In use by ${status.owner}` : 'Free'}</dd><dt>Streaming</dt><dd>{status?.streaming ? 'Yes' : 'No'}</dd><dt>Active pipelines</dt><dd>{status?.active_pipelines ?? 0}</dd></dl>
            <div className="muted small" style={{ marginTop: 8 }}>Only one module (registration, verification or attendance) can hold the camera at a time. It is released automatically when you stop or leave the page.</div>
          </div></div>
        </div>
      </div>
    </>
  )
}
