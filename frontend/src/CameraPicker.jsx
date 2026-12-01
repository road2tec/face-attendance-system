import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { prefs, useCameras } from './camera'

/** Camera selector with auto-detection. Remembers the last choice. Returns the selected deviceId via onChange. */
export function useCameraChoice() {
  const cams = useCameras()
  const [deviceId, setDeviceId] = useState(prefs.deviceId)
  useEffect(() => {
    if (cams.cameras.length && !cams.cameras.some((c) => c.deviceId === deviceId)) {
      // default to an external camera (anything not obviously built-in) if present, otherwise the first one
      const ext = cams.cameras.find((c) => !/integrated|built-?in|front|facetime/i.test(c.label)) || cams.cameras[0]
      setDeviceId(ext.deviceId)
    }
  }, [cams.cameras, deviceId])
  const choose = (v) => { setDeviceId(v); prefs.deviceId = v }
  return { ...cams, deviceId, choose }
}

export default function CameraPicker({ choice, disabled }) {
  const { cameras, error, loading, deviceId, choose, refresh } = choice
  return (
    <div className="field">
      <label>Camera</label>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <select value={deviceId} onChange={(e) => choose(e.target.value)} disabled={disabled || !cameras.length}>
          {!cameras.length && <option value="">{loading ? 'Detecting cameras…' : 'No camera detected'}</option>}
          {cameras.map((c) => <option key={c.deviceId} value={c.deviceId}>{c.label}</option>)}
        </select>
        <button type="button" className="btn btn-sm" title="Re-scan cameras" onClick={refresh} disabled={disabled}><RefreshCw size={14} /></button>
      </div>
      {error && <div className="field-error">{error}</div>}
    </div>
  )
}
