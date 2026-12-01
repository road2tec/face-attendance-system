import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Play, Square, UserCheck, UserX, Percent, Users, RotateCcw, Hand, KeyRound, RefreshCw } from 'lucide-react'
import api, { errMsg } from '../api'
import { CameraPanel, statusText, useFrameLoop } from '../camera'
import CameraPicker, { useCameraChoice } from '../CameraPicker'
import { Badge, Banner, Empty, Field, PageHeader, Spinner, Stat, fmtTime, useConfirm, useLoad, useToast } from '../ui'

export default function LiveAttendance() {
  const toast = useToast()
  const confirm = useConfirm()
  const choice = useCameraChoice()
  const cam = useRef(null)
  const { data: depts } = useLoad(async () => (await api.get('/departments')).data)
  const { data: settings } = useLoad(async () => (await api.get('/settings')).data)
  const [dept, setDept] = useState('')
  const [cls, setCls] = useState('')
  const [sub, setSub] = useState('')
  const [title, setTitle] = useState('')
  const { data: classes } = useLoad(async () => (dept ? (await api.get('/classes', { params: { department_id: dept } })).data : []), [dept])
  const { data: subjects } = useLoad(async () => (cls ? (await api.get('/subjects', { params: { class_id: cls } })).data : []), [cls])
  const { data: active, reload: reloadActive } = useLoad(async () => (await api.get('/attendance/sessions', { params: { status: 'active' } })).data)
  const [session, setSession] = useState(null)       // active session being run here
  const [detail, setDetail] = useState(null)
  const [running, setRunning] = useState(false)
  const [pid, setPid] = useState(null)
  const [cs, setCs] = useState({})
  const [res, setRes] = useState(null)
  const [error, setError] = useState('')
  const [feed, setFeed] = useState([])
  const pidRef = useRef(null)
  const lastMarked = useRef(0)
  const seen = useRef({})

  const loadDetail = useCallback(async (sid) => {
    try { setDetail((await api.get(`/attendance/sessions/${sid}`)).data) } catch (e) { setError(errMsg(e)) }
  }, [])

  useEffect(() => {
    if (!session) return undefined
    loadDetail(session.id)
    const t = setInterval(() => loadDetail(session.id), 4000)
    return () => clearInterval(t)
  }, [session, loadDetail])

  useEffect(() => () => { if (pidRef.current) api.delete(`/pipeline/${pidRef.current}`).catch(() => {}) }, [])

  const openPipeline = async (s) => {
    const r = await api.post('/pipeline/start', { mode: 'attendance', session_id: s.id })
    pidRef.current = r.data.pid; setPid(r.data.pid); seen.current = {}
    if (!r.data.registered_students) setError('No students have a registered face yet. Use manual attendance or register faces first.')
    setRunning(true)
  }

  const start = async () => {
    setError('')
    try {
      const r = await api.post('/attendance/sessions', { class_id: cls, subject_id: sub, title })
      setSession(r.data); await openPipeline(r.data); reloadActive(); toast.success('Attendance session started')
    } catch (e) { setError(errMsg(e)) }
  }
  const resume = async (s) => {
    setError('')
    try { setSession(s); await openPipeline(s) } catch (e) { setError(errMsg(e)) }
  }
  const pauseCamera = async () => {
    setRunning(false); setRes(null)
    if (pidRef.current) { api.delete(`/pipeline/${pidRef.current}`).catch(() => {}); pidRef.current = null; setPid(null) }
  }
  const stopSession = async () => {
    if (!(await confirm({ title: 'Stop attendance session?', message: `${detail?.stats.present ?? 0} of ${detail?.stats.total ?? 0} students are marked present. Students not marked will be recorded as absent / not marked in reports.`, confirmText: 'Stop session', danger: true }))) return
    await pauseCamera()
    try { await api.post(`/attendance/sessions/${session.id}/stop`); toast.success('Session stopped'); } catch (e) { toast.error(errMsg(e)) }
    await loadDetail(session.id); setSession(null); reloadActive()
  }

  useFrameLoop(running && !!pid && cs.status === 'live', cam, async (blob) => {
    try {
      const r = await api.post(`/pipeline/${pidRef.current}/frame`, blob, { headers: { 'Content-Type': 'application/octet-stream' } })
      setRes(r.data)
      let changed = false
      r.data.faces.forEach((f) => {
        if (['marked', 'already_marked', 'not_in_class', 'liveness_failed', 'unknown'].includes(f.status)) {
          const key = `${f.track_id}:${f.status}`
          if (!seen.current[key]) {
            seen.current[key] = 1
            setFeed((l) => [{ t: new Date().toISOString(), name: f.label || 'Unknown Person', status: f.status, roll: f.student?.roll_no, sim: f.similarity }, ...l].slice(0, 15))
            if (f.status === 'marked') changed = true
          }
        }
      })
      if (changed && Date.now() - lastMarked.current > 300) { lastMarked.current = Date.now(); loadDetail(session.id) }
    } catch (e) {
      if (e.response?.status === 404) { setRunning(false); setError('Recognition session was reset (server restarted?). Press Resume camera.') }
    }
  }, settings?.camera?.frame_interval_ms || 120, 640, 0.8)

  const toggleSelf = async (enabled) => {
    try { await api.post(`/attendance/sessions/${session.id}/self-mark`, { enabled }); toast.success(enabled ? 'Self-marking opened for students' : 'Self-marking closed'); loadDetail(session.id) } catch (e) { toast.error(errMsg(e)) }
  }
  const newCode = async () => {
    try { await api.post(`/attendance/sessions/${session.id}/self-mark/new-code`); loadDetail(session.id) } catch (e) { toast.error(errMsg(e)) }
  }

  const manual = async (st) => {
    const reason = await confirm({ title: `Mark ${st.name} present manually`, message: 'Use for students without biometric consent, camera failures or failed liveness after human verification.', reason: true, confirmText: 'Mark present' })
    if (!reason) return
    try { await api.post(`/attendance/sessions/${session.id}/manual`, { student_id: st.student_id, reason }); toast.success(`${st.name} marked present`); loadDetail(session.id) } catch (e) { toast.error(errMsg(e)) }
  }
  const revoke = async (st) => {
    const reason = await confirm({ title: `Remove attendance for ${st.name}`, message: 'The record is deleted and the correction is written to the audit log.', reason: true, danger: true, confirmText: 'Remove record' })
    if (!reason) return
    try { await api.post(`/attendance/records/${st.record_id}/revoke`, { reason }); toast.success('Attendance record removed'); loadDetail(session.id) } catch (e) { toast.error(errMsg(e)) }
  }

  if (!depts || !settings || !active) return <Spinner />
  const faces = res?.faces || []
  const live = faces.find((f) => f.liveness?.state === 'active')
  const st = detail?.stats
  const hint = live ? live.liveness.instruction : faces.find((f) => f.message && !['marked', 'already_marked'].includes(f.status))?.message || res?.message

  return (
    <>
      <PageHeader title="Live Attendance" subtitle={session ? `${detail?.session.subject_name || ''} · ${detail?.session.class_label || ''}` : 'Select a class and subject to begin'}>
        {session && (<>
          {running ? <button className="btn" onClick={pauseCamera}><Square size={16} /> Pause camera</button>
            : <button className="btn" onClick={() => resume(session)}><Play size={16} /> Resume camera</button>}
          <button className="btn btn-danger" onClick={stopSession}><Square size={16} /> Stop attendance</button>
        </>)}
      </PageHeader>
      {error && <div style={{ marginBottom: 12 }}><Banner kind="error">{error}</Banner></div>}

      {!session && (
        <div className="grid g-main">
          <div className="card"><div className="card-head"><h2>Start a session</h2></div><div className="card-body">
            <div className="form-grid">
              <Field label="Department"><select value={dept} onChange={(e) => { setDept(e.target.value); setCls(''); setSub('') }}><option value="">Select…</option>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
              <Field label="Class (academic year · division)"><select value={cls} onChange={(e) => { setCls(e.target.value); setSub('') }} disabled={!dept}><option value="">Select…</option>{(classes || []).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
              <Field label="Subject"><select value={sub} onChange={(e) => setSub(e.target.value)} disabled={!cls}><option value="">Select…</option>{(subjects || []).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.code})</option>)}</select></Field>
              <Field label="Attendance session" hint="e.g. Lecture 3, Lab batch A. Defaults to subject and time."><input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} /></Field>
              <div className="full"><CameraPicker choice={choice} /></div>
            </div>
            <div className="row" style={{ marginTop: 16 }}>
              <button className="btn btn-primary btn-lg" disabled={!sub || !choice.deviceId} onClick={start}><Play size={16} /> Start attendance</button>
            </div>
          </div></div>
          <div className="card"><div className="card-head"><h2>Active sessions</h2></div><div className="card-body" style={{ paddingTop: 6 }}>
            {active.length ? active.map((s) => (
              <div className="list-item" key={s.id}>
                <div><div style={{ fontWeight: 600 }}>{s.subject_name}</div><div className="muted small">{s.class_label} · {s.present_count}/{s.roster_count} present</div></div>
                <button className="btn btn-sm btn-primary" onClick={() => resume(s)} disabled={!choice.deviceId}><RotateCcw size={14} /> Resume</button>
              </div>)) : <Empty title="No active sessions" icon={Users} />}
          </div></div>
        </div>
      )}

      {session && (
        <>
          <div className="grid g4" style={{ marginBottom: 16 }}>
            <Stat label="Present" value={st?.present ?? '—'} icon={UserCheck} tone="ok" />
            <Stat label="Absent / not marked" value={st?.absent ?? '—'} icon={UserX} tone={st?.absent ? 'bad' : undefined} />
            <Stat label="Attendance" value={st ? `${st.percentage}%` : '—'} icon={Percent} />
            <Stat label="Class strength" value={st?.total ?? '—'} icon={Users} />
          </div>
          <div className="grid g-att">
            <div className="card"><div className="card-body">
              <CameraPanel ref={cam} owner="attendance" running={running} deviceId={choice.deviceId} faces={faces} resolution={settings.camera} onStatus={setCs} large hint={hint} />
              <div className="row-between" style={{ marginTop: 10 }}>
                <span className="small muted">{cs.status === 'live' ? `${cs.label || 'Camera'} · ${cs.settings?.width}×${cs.settings?.height}` : 'Camera not streaming'}</span>
                <span className="small muted">{res ? `${faces.length} face(s) · ${res.timing_ms.detect + res.timing_ms.embed} ms/frame` : ''}</span>
              </div>
              {settings.liveness.required && <div style={{ marginTop: 10 }}><Banner kind="info">Each student first matches identity, then completes a random liveness challenge (blink or head turn) before attendance is recorded.</Banner></div>}
            </div></div>

            <div className="stack">
              <div className="card"><div className="card-head"><h2>Verified students</h2></div><div className="card-body" style={{ paddingTop: 4, paddingBottom: 4 }}>
                {detail?.recent.length ? detail.recent.map((r, i) => (
                  <div className="list-item" key={i}><div><div style={{ fontWeight: 600 }}>{r.name}</div><div className="muted small">{fmtTime(r.time)}{r.similarity ? ` · similarity ${r.similarity.toFixed(3)}` : ''}</div></div>
                    <Badge kind={r.method === 'face' ? 'ok' : 'warn'}>{r.method === 'face' ? 'Present' : 'Manual'}</Badge></div>
                )) : <div className="muted" style={{ padding: 14 }}>Waiting for the first verified student…</div>}
              </div></div>
              <div className="card"><div className="card-head"><h2>Camera events</h2></div><div className="card-body" style={{ paddingTop: 4, paddingBottom: 4, maxHeight: 220, overflowY: 'auto' }}>
                {feed.length ? feed.map((l, i) => (
                  <div className="list-item" key={i}><div><div style={{ fontWeight: 550 }}>{l.name}</div><div className="muted small">{fmtTime(l.t)}{l.roll ? ` · ${l.roll}` : ''}</div></div>
                    <Badge kind={l.status === 'marked' ? 'ok' : l.status === 'already_marked' ? 'info' : 'bad'}>{statusText(l.status)}</Badge></div>)) : <div className="muted" style={{ padding: 12 }}>No events yet.</div>}
              </div></div>
              <div className="card"><div className="card-head"><h2>Student self-marking</h2>
                <label className="check" style={{ alignItems: 'center' }}><input type="checkbox" checked={!!detail?.session.self_mark} onChange={(e) => toggleSelf(e.target.checked)} /> Open</label></div>
                <div className="card-body">
                  {detail?.session.self_mark ? (<>
                    <div className="muted small" style={{ marginBottom: 8 }}>Students in this class can mark themselves from the Student panel after entering this code. Read it out in the classroom only.</div>
                    <div className="code-box" aria-label="Session code">{detail.session.self_code}</div>
                    <button className="btn btn-sm" style={{ marginTop: 10 }} onClick={newCode}><RefreshCw size={13} /> New code</button>
                  </>) : <div className="muted small"><KeyRound size={13} /> Closed. Students cannot mark themselves; use this camera or manual marking.</div>}
                </div></div>
              {detail?.review_queue?.length > 0 && (
                <div className="card"><div className="card-head"><h2>Needs manual review</h2></div><div className="card-body" style={{ paddingTop: 4 }}>
                  <div className="muted small" style={{ marginBottom: 6 }}>Liveness could not be established. Failed biometric checks are not proof of absence. Review these students and mark manually if present.</div>
                  {detail.review_queue.map((q) => <div className="list-item" key={q.student_id}><div><div style={{ fontWeight: 550 }}>{q.name}</div><div className="muted small">{q.count} failed attempt(s)</div></div>
                    <button className="btn btn-sm" onClick={() => manual({ student_id: q.student_id, name: q.name })}><Hand size={13} /> Mark manually</button></div>)}
                </div></div>
              )}
            </div>
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <div className="card-head"><h2>Class roster</h2><span className="muted small">{st?.present}/{st?.total} present</span></div>
            <div className="table-wrap"><table>
              <thead><tr><th>Roll</th><th>Name</th><th>PRN</th><th>Face profile</th><th>Status</th><th>Time</th><th /></tr></thead>
              <tbody>{(detail?.students || []).map((s) => (
                <tr key={s.student_id}>
                  <td className="mono">{s.roll_no}</td><td style={{ fontWeight: 550 }}>{s.name}</td><td className="mono">{s.prn}</td>
                  <td>{s.face_enrolled ? <Badge kind="ok">Registered</Badge> : <Badge kind="warn">None</Badge>}</td>
                  <td>{s.present ? <Badge kind="ok">Present ({s.method})</Badge> : <Badge>Not marked</Badge>}</td>
                  <td className="mono">{s.present ? fmtTime(s.time) : '—'}</td>
                  <td style={{ textAlign: 'right' }}>{s.present ? <button className="btn btn-sm" onClick={() => revoke(s)}>Remove</button> : <button className="btn btn-sm" onClick={() => manual(s)}>Mark manually</button>}</td>
                </tr>))}</tbody>
            </table>{detail && !detail.students.length && <Empty title="No students in this class" text="Register students for this class first." />}</div>
          </div>
        </>
      )}
      {!session && detail && <div style={{ marginTop: 16 }}><Link to="/history">View attendance history</Link></div>}
    </>
  )
}
