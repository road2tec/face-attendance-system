import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, KeyRound, Play, Square } from 'lucide-react'
import api, { errMsg } from '../../api'
import { CameraPanel, useFrameLoop } from '../../camera'
import CameraPicker, { useCameraChoice } from '../../CameraPicker'
import { Badge, Banner, Empty, Field, PageHeader, Spinner, useLoad } from '../../ui'

export default function MarkAttendance() {
  const choice = useCameraChoice()
  const cam = useRef(null)
  const { data: d, reload } = useLoad(async () => (await api.get('/student/overview')).data)
  const [sid, setSid] = useState('')
  const [code, setCode] = useState('')
  const [running, setRunning] = useState(false)
  const [pid, setPid] = useState(null)
  const [cs, setCs] = useState({})
  const [res, setRes] = useState(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const pidRef = useRef(null)

  const stop = () => {
    setRunning(false)
    if (pidRef.current) { api.delete(`/pipeline/${pidRef.current}`).catch(() => {}); pidRef.current = null; setPid(null) }
  }
  useEffect(() => () => { if (pidRef.current) api.delete(`/pipeline/${pidRef.current}`).catch(() => {}) }, [])

  const open = (d?.active_sessions || []).filter((x) => x.self_mark && !x.already_marked)
  useEffect(() => { if (!sid && open.length) setSid(open[0].id) }, [open, sid])

  const start = async (e) => {
    e.preventDefault()
    setError(''); setDone(false); setRes(null)
    try {
      const r = await api.post('/student/mark/start', { session_id: sid, code: code.trim() })
      pidRef.current = r.data.pid; setPid(r.data.pid); setRunning(true)
    } catch (er) { setError(errMsg(er)) }
  }

  useFrameLoop(running && !!pid && cs.status === 'live', cam, async (blob) => {
    try {
      const r = await api.post(`/pipeline/${pidRef.current}/frame`, blob, { headers: { 'Content-Type': 'application/octet-stream' } })
      setRes(r.data)
      if (r.data.faces.some((f) => ['marked', 'already_marked'].includes(f.status))) { setDone(true); stop(); reload() }
    } catch (er) { if (er.response?.status === 404) { stop(); setError(errMsg(er)) } }
  }, 120, 640, 0.8)

  if (!d) return <Spinner />
  const s = d.student
  const face = res?.faces?.[0]
  const live = face?.liveness?.state === 'active'
  return (
    <>
      <PageHeader title="Mark Attendance" subtitle="Verify your face to mark yourself present" />
      {error && <div style={{ marginBottom: 12 }}><Banner kind="error">{error}</Banner></div>}
      {done && <div style={{ marginBottom: 12 }}><Banner kind="success"><b>Attendance marked.</b> Your attendance is saved permanently.</Banner></div>}
      {!s.consent || !s.face_enrolled ? (
        <Banner kind="warn">{!s.consent ? 'Biometric consent is not recorded.' : 'Your face is not registered yet.'} Ask your teacher to complete this, or to mark you manually.</Banner>
      ) : (
        <div className="grid g-att">
          <div className="card"><div className="card-body">
            <CameraPanel ref={cam} owner="student-mark" running={running} deviceId={choice.deviceId} faces={face ? [face] : []} resolution={{ width: 640, height: 480 }} onStatus={setCs} large
              hint={live ? face.liveness.instruction : face?.message || res?.message} />
            {running && <div className="row-between" style={{ marginTop: 10 }}><span className="small muted">{face ? face.message || '' : 'Look at the camera'}</span><button className="btn btn-sm" onClick={stop}><Square size={14} /> Cancel</button></div>}
          </div></div>
          <div className="stack">
            <form className="card" onSubmit={start}>
              <div className="card-head"><h2>Session</h2></div>
              <div className="card-body stack">
                {open.length ? (<>
                  <Field label="Open session"><select value={sid} onChange={(e) => setSid(e.target.value)} disabled={running}>{open.map((x) => <option key={x.id} value={x.id}>{x.subject} — {x.title}</option>)}</select></Field>
                  <Field label="Session code" hint="Shown on your teacher's screen. It proves you are in the classroom."><input inputMode="numeric" maxLength={8} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} disabled={running} placeholder="6-digit code" /></Field>
                  <CameraPicker choice={choice} disabled={running} />
                  <button className="btn btn-primary btn-lg" disabled={running || code.length < 4 || !choice.deviceId}><Play size={16} /> Start verification</button>
                </>) : <Empty title="No session open for self-marking" text="Your teacher must start a session and enable self-marking." icon={KeyRound} />}
              </div>
            </form>
            {face && <div className="card"><div className="card-head"><h2>Status</h2><Badge kind={face.status === 'marked' ? 'ok' : face.status === 'mismatch' || face.status === 'liveness_failed' ? 'bad' : 'warn'}>{face.status.replace(/_/g, ' ')}</Badge></div>
              <div className="card-body small"><div style={{ fontWeight: 600, marginBottom: 4 }}>{face.message}</div>
                {face.similarity != null && <div className="muted">Similarity {face.similarity.toFixed(3)}</div>}
                {live && <div className="muted">Challenge {face.liveness.step} of {face.liveness.total}</div>}</div></div>}
            <Banner kind="info">Only your own face can mark your attendance. Look at the camera, then follow the on-screen challenge (blink or turn your head).</Banner>
          </div>
        </div>
      )}
      {done && <div className="row" style={{ marginTop: 12 }}><CheckCircle2 size={16} /> <span className="muted small">Done.</span></div>}
    </>
  )
}
