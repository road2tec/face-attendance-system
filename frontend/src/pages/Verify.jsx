import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Play, Square } from 'lucide-react'
import api, { errMsg } from '../api'
import { CameraPanel, statusText, useFrameLoop } from '../camera'
import CameraPicker, { useCameraChoice } from '../CameraPicker'
import { Badge, Banner, Field, PageHeader, Spinner, fmtTime, useLoad } from '../ui'

const kindOf = (s) => ({ verified: 'ok', marked: 'ok', already_marked: 'ok', unknown: 'bad', mismatch: 'bad', liveness_failed: 'bad', liveness: 'warn', confirming: 'warn', uncertain: 'warn' }[s] || 'neutral')

export default function Verify() {
  const loc = useLocation()
  const choice = useCameraChoice()
  const cam = useRef(null)
  const { data: list } = useLoad(async () => (await api.get('/students', { params: { face: 'enrolled', page_size: 200 } })).data.items)
  const { data: settings } = useLoad(async () => (await api.get('/settings')).data)
  const [mode, setMode] = useState(loc.state?.studentId ? 'one' : 'many')
  const [studentId, setStudentId] = useState(loc.state?.studentId || '')
  const [running, setRunning] = useState(false)
  const [pid, setPid] = useState(null)
  const [cs, setCs] = useState({})
  const [res, setRes] = useState(null)
  const [log, setLog] = useState([])
  const [error, setError] = useState('')
  const pidRef = useRef(null)
  const seen = useRef({})

  const stop = async () => {
    setRunning(false); setRes(null)
    if (pidRef.current) { api.delete(`/pipeline/${pidRef.current}`).catch(() => {}); pidRef.current = null; setPid(null) }
  }
  useEffect(() => () => { if (pidRef.current) api.delete(`/pipeline/${pidRef.current}`).catch(() => {}) }, [])

  const start = async () => {
    setError(''); seen.current = {}
    try {
      const r = await api.post('/pipeline/start', { mode: 'verify', student_id: mode === 'one' ? studentId : undefined })
      pidRef.current = r.data.pid; setPid(r.data.pid)
      if (!r.data.registered_students) setError('No students have a registered face yet.')
      setRunning(true)
    } catch (e) { setError(errMsg(e)) }
  }

  useFrameLoop(running && !!pid && cs.status === 'live', cam, async (blob) => {
    try {
      const r = await api.post(`/pipeline/${pidRef.current}/frame`, blob, { headers: { 'Content-Type': 'application/octet-stream' } })
      setRes(r.data)
      r.data.faces.forEach((f) => {
        if (['verified', 'unknown', 'mismatch', 'liveness_failed'].includes(f.status)) {
          const key = `${f.track_id}:${f.status}`
          if (!seen.current[key]) {
            seen.current[key] = 1
            setLog((l) => [{ t: new Date().toISOString(), name: f.label || '—', status: f.status, sim: f.similarity, roll: f.student?.roll_no }, ...l].slice(0, 12))
          }
        }
      })
    } catch (e) { if (e.response?.status === 404) { setRunning(false); setError(errMsg(e)) } }
  }, settings?.camera?.frame_interval_ms || 120, 640, 0.8)

  if (!list || !settings) return <Spinner />
  const faces = res?.faces || []
  const main = faces[0]
  return (
    <>
      <PageHeader title="Face Verification" subtitle="Test recognition without starting an attendance session" />
      {error && <div style={{ marginBottom: 12 }}><Banner kind="error">{error}</Banner></div>}
      <div className="grid g-att">
        <div className="card"><div className="card-body">
          <CameraPanel ref={cam} owner="verify" running={running} deviceId={choice.deviceId} faces={faces} resolution={settings.camera} onStatus={setCs} large
            hint={main?.liveness?.state === 'active' ? main.liveness.instruction : main?.message} />
          <div className="row" style={{ marginTop: 12 }}>
            {!running ? <button className="btn btn-primary" onClick={start} disabled={!choice.deviceId || (mode === 'one' && !studentId)}><Play size={16} /> Start verification</button>
              : <button className="btn" onClick={stop}><Square size={16} /> Stop camera</button>}
            <span className="muted small">{res ? `Detect ${res.timing_ms.detect} ms · Embed ${res.timing_ms.embed} ms` : ''}</span>
          </div>
        </div></div>
        <div className="stack">
          <div className="card"><div className="card-head"><h2>Mode</h2></div><div className="card-body stack">
            <div className="tabs" style={{ marginBottom: 0 }}>
              <button className={`tab ${mode === 'many' ? 'active' : ''}`} disabled={running} onClick={() => setMode('many')}>1:N identification</button>
              <button className={`tab ${mode === 'one' ? 'active' : ''}`} disabled={running} onClick={() => setMode('one')}>1:1 verification</button>
            </div>
            {mode === 'one' && <Field label="Student to verify"><select value={studentId} onChange={(e) => setStudentId(e.target.value)} disabled={running}>
              <option value="">Select a registered student…</option>{list.map((s) => <option key={s.id} value={s.id}>{s.roll_no} — {s.name}</option>)}</select></Field>}
            <CameraPicker choice={choice} disabled={running} />
          </div></div>

          <div className="card"><div className="card-head"><h2>Result</h2>{main && <Badge kind={kindOf(main.status)}>{statusText(main.status)}</Badge>}</div>
            <div className="card-body">
              {!main ? <div className="muted">{running ? (res?.message || 'Waiting for a face…') : 'Start verification to see results.'}</div> : (
                <>
                  <div className={`result-card ${['verified', 'marked', 'already_marked'].includes(main.status) ? 'result-ok' : ['unknown', 'mismatch', 'liveness_failed'].includes(main.status) ? 'result-bad' : 'result-warn'}`}>
                    <div style={{ fontWeight: 650, fontSize: 16 }}>{main.label || (main.status === 'unknown' ? 'Unknown Person' : 'Identifying…')}</div>
                    <div className="small" style={{ marginTop: 3 }}>{main.message}</div>
                  </div>
                  <dl className="kv" style={{ marginTop: 14 }}>
                    <dt>Registered name</dt><dd>{main.student?.name || '—'}</dd>
                    <dt>Roll number</dt><dd>{main.student?.roll_no || '—'}</dd>
                    <dt>PRN number</dt><dd>{main.student?.prn || '—'}</dd>
                    <dt>Similarity score</dt><dd className="mono">{main.similarity != null ? main.similarity.toFixed(3) : '—'}{main.second_similarity != null && <span className="muted small"> (next best {main.second_similarity.toFixed(3)})</span>}</dd>
                    <dt>Liveness</dt><dd>{{ idle: 'Not started', active: `Challenge ${main.liveness.step}/${main.liveness.total}`, passed: 'Passed', failed: 'Failed' }[main.liveness.state]}</dd>
                    <dt>Verification</dt><dd>{statusText(main.status)}</dd>
                    <dt>Timestamp</dt><dd>{main.verified_at ? new Date(main.verified_at).toLocaleString() : '—'}</dd>
                  </dl>
                </>
              )}
              {faces.length > 1 && <div className="muted small" style={{ marginTop: 10 }}>{faces.length} faces in view — each is verified independently.</div>}
            </div>
          </div>
          <div className="card"><div className="card-head"><h2>Session log</h2></div><div className="card-body" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {log.length ? log.map((l, i) => <div className="list-item" key={i}><div><div style={{ fontWeight: 550 }}>{l.name}</div><div className="muted small">{fmtTime(l.t)} {l.roll && `· ${l.roll}`}</div></div><Badge kind={kindOf(l.status)}>{statusText(l.status)}</Badge></div>)
              : <div className="muted" style={{ padding: 12 }}>No results yet.</div>}
          </div></div>
        </div>
      </div>
    </>
  )
}
