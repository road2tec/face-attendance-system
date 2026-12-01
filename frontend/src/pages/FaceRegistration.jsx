import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { CheckCircle2, Circle, Loader2, Play, Square } from 'lucide-react'
import api, { errMsg } from '../api'
import { CameraPanel, useFrameLoop } from '../camera'
import CameraPicker, { useCameraChoice } from '../CameraPicker'
import { Banner, Field, Modal, PageHeader, Spinner, useLoad, useToast } from '../ui'

export default function FaceRegistration() {
  const { id: paramId } = useParams()
  const nav = useNavigate()
  const toast = useToast()
  const choice = useCameraChoice()
  const cam = useRef(null)
  const [studentId, setStudentId] = useState(paramId || '')
  const { data: list } = useLoad(async () => (await api.get('/students', { params: { page_size: 200 } })).data.items)
  const { data: settings } = useLoad(async () => (await api.get('/settings')).data)
  const student = (list || []).find((s) => s.id === studentId)
  const [running, setRunning] = useState(false)
  const [enrol, setEnrol] = useState(null) // progress object from server
  const [msg, setMsg] = useState('')
  const [box, setBox] = useState(null)
  const [camState, setCamState] = useState({})
  const [finishing, setFinishing] = useState(false)
  const [dup, setDup] = useState(null)
  const [reason, setReason] = useState('')
  const [done, setDone] = useState(null)
  const [error, setError] = useState('')
  const eid = useRef(null)

  useEffect(() => { if (paramId) setStudentId(paramId) }, [paramId])
  useEffect(() => () => { if (eid.current) api.delete(`/enroll/${eid.current}`).catch(() => {}) }, [])

  const begin = async () => {
    setError(''); setDone(null); setMsg('')
    try {
      const r = await api.post('/enroll/start', { student_id: studentId })
      eid.current = r.data.id
      setEnrol(r.data)
      setRunning(true)
    } catch (e) { setError(errMsg(e)) }
  }
  const stop = async () => {
    setRunning(false); setBox(null)
    if (eid.current) { await api.delete(`/enroll/${eid.current}`).catch(() => {}); eid.current = null }
    setEnrol(null); setMsg('')
  }

  const finish = async (override = false) => {
    setFinishing(true)
    try {
      const r = await api.post(`/enroll/${eid.current}/finish`, { override_duplicate: override, reason })
      setDone(r.data); setDup(null); setRunning(false); setBox(null); eid.current = null
      toast.success('Face registered successfully')
    } catch (e) {
      if (e.response?.status === 409 && e.response.data?.detail?.code === 'duplicate_face') setDup(e.response.data.detail)
      else { toast.error(errMsg(e)); setRunning(true) }
    } finally { setFinishing(false) }
  }

  const complete = enrol && enrol.accepted >= enrol.target
  useEffect(() => { if (complete && running && !finishing) { setRunning(false); finish() } }, [complete]) // eslint-disable-line

  useFrameLoop(running && !complete && !!eid.current && camState.status === 'live', cam, async (blob) => {
    try {
      const r = await api.post(`/enroll/${eid.current}/frame`, blob, { headers: { 'Content-Type': 'application/octet-stream' } })
      setEnrol(r.data); setMsg(r.data.message); setBox(r.data.box)
    } catch (e) { setMsg(errMsg(e)); if (e.response?.status === 404) { setRunning(false); setError(errMsg(e)) } }
  }, 150, 640, 0.85)

  if (!list || !settings) return <Spinner />
  const pct = enrol ? Math.round((100 * enrol.accepted) / enrol.target) : 0
  return (
    <>
      <PageHeader title="Face Registration" subtitle="Guided capture of facial samples for recognition" />
      {error && <div style={{ marginBottom: 12 }}><Banner kind="error">{error}</Banner></div>}
      {done && (
        <div style={{ marginBottom: 14 }}>
          <Banner kind="success">
            <b>Registration complete.</b> {done.samples} embeddings stored for {student?.name}. Clothing, hairstyle or background changes do not require re-registration.
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn btn-sm btn-primary" onClick={() => nav('/verify', { state: { studentId } })}>Verify now</button>
              <button className="btn btn-sm" onClick={() => nav('/students/new')}>Register another student</button>
            </div>
          </Banner>
        </div>
      )}
      <div className="grid g-att">
        <div className="card">
          <div className="card-body">
            <CameraPanel ref={cam} owner="registration" running={running} deviceId={choice.deviceId} boxes={box ? [box] : null}
              resolution={settings.camera} onStatus={setCamState} large hint={running && enrol ? (complete ? 'All samples captured' : enrol.instruction) : null} />
            {running && enrol && (
              <div style={{ marginTop: 12 }}>
                <div className="row-between small" style={{ marginBottom: 5 }}><span>{enrol.accepted} of {enrol.target} samples</span><span className="muted">{pct}%</span></div>
                <div className="progress"><div style={{ width: `${pct}%` }} /></div>
                <div className="muted" style={{ marginTop: 8, minHeight: 20 }}>{msg}</div>
              </div>
            )}
          </div>
        </div>
        <div className="stack">
          <div className="card">
            <div className="card-head"><h2>Student</h2></div>
            <div className="card-body stack">
              <Field label="Select student">
                <select value={studentId} onChange={(e) => { setStudentId(e.target.value); setDone(null) }} disabled={running}>
                  <option value="">Choose a student…</option>
                  {list.map((s) => <option key={s.id} value={s.id}>{s.roll_no} — {s.name}{s.face_enrolled ? ' (registered)' : ''}</option>)}
                </select>
              </Field>
              <CameraPicker choice={choice} disabled={running} />
              {student && !student.consent?.given && <Banner kind="warn">Biometric consent is not recorded for this student. Record consent on the student profile before capturing the face.</Banner>}
              {student?.face_enrolled && !running && <Banner kind="info">This student already has a face profile. Registering again replaces it.</Banner>}
              {!running ? (
                <button className="btn btn-primary btn-lg" disabled={!studentId || !student?.consent?.given || !choice.deviceId} onClick={begin}><Play size={16} /> Start face registration</button>
              ) : (
                <button className="btn btn-lg" onClick={stop}><Square size={16} /> Cancel</button>
              )}
              {finishing && <div className="row muted"><Loader2 size={16} className="spin" /> Saving face profile…</div>}
            </div>
          </div>
          <div className="card">
            <div className="card-head"><h2>Capture steps</h2></div>
            <div className="card-body steps">
              {(enrol?.steps || [{ key: 'straight', label: 'Look straight at the camera', need: 4 }, { key: 'left', label: 'Turn your face slightly left', need: 3 }, { key: 'right', label: 'Turn your face slightly right', need: 3 },
                { key: 'up', label: 'Look slightly upward', need: 2 }, { key: 'down', label: 'Look slightly downward', need: 2 }, { key: 'natural', label: 'Maintain a natural expression', need: 2 }, { key: 'closer', label: 'Move slightly closer to the camera', need: 2 }]).map((st, i) => {
                const cur = enrol && i === enrol.step && !complete
                const dn = enrol && (i < enrol.step || complete)
                return <div key={st.key} className={`step ${cur ? 'cur' : ''} ${dn ? 'done' : ''}`}>{dn ? <CheckCircle2 size={16} /> : <Circle size={16} />}<span style={{ flex: 1 }}>{st.label}</span>
                  <span className="small">{cur ? `${enrol.step_done}/${st.need}` : st.need}</span></div>
              })}
            </div>
          </div>
          <Banner kind="info">Rejected automatically: no face, multiple faces, blur, dark or overexposed frames, small or partly covered faces, extreme rotation and repeated samples.</Banner>
        </div>
      </div>

      {dup && (
        <Modal title="Possible duplicate registration" onClose={() => setDup(null)} footer={
          <><button className="btn" onClick={() => { setDup(null); stop() }}>Discard registration</button>
            <button className="btn btn-danger" disabled={reason.trim().length < 5 || finishing} onClick={() => finish(true)}>Administrator approves: register separately</button></>}>
          <Banner kind="warn">{dup.message}</Banner>
          <dl className="kv" style={{ margin: '14px 0' }}>
            <dt>Matched student</dt><dd>{dup.match.name}</dd><dt>Roll / PRN</dt><dd>{dup.match.roll_no} / {dup.match.prn}</dd><dt>Similarity</dt><dd>{dup.match.similarity}</dd>
          </dl>
          <Field label="Administrator justification (required, audited)"><textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Verified identical twins with ID cards" /></Field>
        </Modal>
      )}
    </>
  )
}
