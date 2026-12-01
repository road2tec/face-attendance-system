import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { KeyRound, ScanFace, ShieldOff, Trash2 } from 'lucide-react'
import api, { errMsg } from '../api'
import { useAuth } from '../auth'
import { Badge, Banner, Field, Modal, PageHeader, Spinner, fmtDateTime, useConfirm, useLoad, useToast } from '../ui'

export default function StudentProfile() {
  const { id } = useParams()
  const nav = useNavigate()
  const toast = useToast()
  const confirm = useConfirm()
  const { isAdmin } = useAuth()
  const { data: s, loading, error, reload } = useLoad(async () => (await api.get(`/students/${id}`)).data, [id])
  const { data: classes } = useLoad(async () => (await api.get('/classes')).data)
  const { data: hist } = useLoad(async () => (await api.get('/attendance/records', { params: { student_id: id, page_size: 10 } })).data, [id])
  const { data: audit } = useLoad(async () => (await api.get('/attendance/audit', { params: { target: s?.roll_no, limit: 15 } })).data, [s?.roll_no])
  const [f, setF] = useState(null)
  const [photo, setPhoto] = useState(null)
  const [cred, setCred] = useState(null)
  const { data: login, reload: reloadLogin } = useLoad(async () => (await api.get(`/students/${id}/login`)).data, [id])
  useEffect(() => {
    if (s) { setF({ name: s.name, roll_no: s.roll_no, prn: s.prn, email: s.email, class_id: s.class_id }); api.get(`/students/${id}/photo`).then((r) => setPhoto(r.data.photo)).catch(() => {}) }
  }, [s, id])
  if (loading && !s) return <Spinner />
  if (error) return <Banner kind="error">{errMsg(error)}</Banner>
  if (!f) return <Spinner />

  const save = async (e) => {
    e.preventDefault()
    try { await api.put(`/students/${id}`, { ...f, consent: !!s.consent?.given }); toast.success('Student updated'); reload() } catch (er) { toast.error(errMsg(er)) }
  }
  const consent = async (given) => {
    if (!given && !(await confirm({ title: 'Withdraw biometric consent?', message: 'The stored face profile will be permanently erased. The student will need manual attendance.', danger: true, confirmText: 'Withdraw & erase' }))) return
    try { await api.put(`/students/${id}/consent`, { given }); toast.success(given ? 'Consent recorded' : 'Consent withdrawn and face profile erased'); reload() } catch (er) { toast.error(errMsg(er)) }
  }
  const delFace = async () => {
    if (!(await confirm({ title: 'Delete face profile?', message: 'All stored embeddings for this student are permanently removed. Attendance records are kept.', danger: true, confirmText: 'Delete profile' }))) return
    try { await api.delete(`/students/${id}/face`); toast.success('Face profile deleted'); reload() } catch (er) { toast.error(errMsg(er)) }
  }
  const makeLogin = async () => {
    if (login?.exists && !(await confirm({ title: 'Reset student password?', message: 'A new temporary password replaces the old one.', confirmText: 'Reset' }))) return
    try { setCred((await api.post(`/students/${id}/login`)).data); reloadLogin() } catch (er) { toast.error(errMsg(er)) }
  }
  const setStatus = async (status) => { try { await api.put(`/students/${id}/status`, { status }); toast.success('Status updated'); reload() } catch (er) { toast.error(errMsg(er)) } }

  return (
    <>
      <PageHeader title={s.name} subtitle={`${s.roll_no} · PRN ${s.prn} · ${s.class_label} · ${s.department_name}`}>
        <button className="btn btn-primary" onClick={() => nav(`/face-registration/${id}`)}><ScanFace size={16} /> {s.face_enrolled ? 'Re-register face' : 'Register face'}</button>
        <button className="btn" onClick={() => nav('/verify', { state: { studentId: id } })}>Verify face</button>
      </PageHeader>
      <div className="grid g2">
        <form className="card" onSubmit={save}>
          <div className="card-head"><h2>Student details</h2>{s.status === 'inactive' && <Badge kind="bad">Inactive</Badge>}</div>
          <div className="card-body form-grid">
            <Field label="Full name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
            <Field label="Email"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></Field>
            <Field label="Roll number"><input value={f.roll_no} onChange={(e) => setF({ ...f, roll_no: e.target.value })} required /></Field>
            <Field label="PRN"><input value={f.prn} onChange={(e) => setF({ ...f, prn: e.target.value })} required /></Field>
            <Field label="Class" ><select value={f.class_id} onChange={(e) => setF({ ...f, class_id: e.target.value })}>{(classes || []).map((c) => <option key={c.id} value={c.id}>{c.department_name} · {c.label}</option>)}</select></Field>
            <Field label="Registered on"><input disabled value={fmtDateTime(s.registered_at)} /></Field>
          </div>
          <div className="card-body row" style={{ borderTop: '1px solid var(--slate-200)', justifyContent: 'flex-end' }}>
            {isAdmin && <button type="button" className="btn" onClick={() => setStatus(s.status === 'inactive' ? 'active' : 'inactive')}>{s.status === 'inactive' ? 'Mark active' : 'Mark inactive'}</button>}
            <button className="btn btn-primary">Save changes</button>
          </div>
        </form>

        <div className="stack">
          <div className="card">
            <div className="card-head"><h2>Face profile &amp; consent</h2></div>
            <div className="card-body">
              <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
                {photo ? <img className="photo" src={photo} alt="Profile" /> : <div className="photo" style={{ display: 'grid', placeItems: 'center' }}><ScanFace color="#94a3b8" /></div>}
                <dl className="kv" style={{ flex: 1 }}>
                  <dt>Face profile</dt><dd>{s.face_enrolled ? <Badge kind="ok">{s.face.samples} embeddings</Badge> : <Badge kind="warn">Not registered</Badge>}</dd>
                  <dt>Registered</dt><dd>{s.face?.enrolled_at ? `${fmtDateTime(s.face.enrolled_at)} by ${s.face.enrolled_by}` : '—'}</dd>
                  <dt>Biometric consent</dt><dd>{s.consent?.given ? <Badge kind="ok">Given {fmtDateTime(s.consent.at)}</Badge> : <Badge>Not given</Badge>}</dd>
                  <dt>Attendance</dt><dd>{s.attendance.sessions ? `${s.attendance.present}/${s.attendance.sessions} sessions (${s.attendance.percentage}%)` : 'No sessions yet'}</dd>
                </dl>
              </div>
              <div className="row" style={{ marginTop: 14 }}>
                {s.consent?.given ? <button className="btn btn-sm" onClick={() => consent(false)}><ShieldOff size={14} /> Withdraw consent</button> : <button className="btn btn-sm" onClick={() => consent(true)}>Record consent</button>}
                {isAdmin && s.face_enrolled && <button className="btn btn-sm btn-danger" onClick={delFace}><Trash2 size={14} /> Delete face profile</button>}
              </div>
              {!s.consent?.given && <div style={{ marginTop: 12 }}><Banner kind="info">Without biometric consent this student is marked using the manual attendance option on the Live Attendance page.</Banner></div>}
            </div>
          </div>
          <div className="card">
            <div className="card-head"><h2>Student portal login</h2>{login?.exists ? <Badge kind="ok">Active</Badge> : <Badge>None</Badge>}</div>
            <div className="card-body row-between"><span className="muted small">Login email: {s.email}</span>
              <button className="btn btn-sm" onClick={makeLogin}><KeyRound size={14} /> {login?.exists ? 'Reset password' : 'Create login'}</button></div>
          </div>
          <div className="card">
            <div className="card-head"><h2>Recent attendance</h2><Link to={`/history?student=${id}`} className="small">View all</Link></div>
            <div className="card-body" style={{ paddingTop: 4, paddingBottom: 4 }}>
              {hist?.items.length ? hist.items.map((r) => (
                <div className="list-item" key={r.id}><div><div style={{ fontWeight: 550 }}>{r.subject}</div><div className="muted small">{r.date} · {new Date(r.time).toLocaleTimeString()}</div></div><Badge kind={r.method === 'face' ? 'info' : 'warn'}>{r.method}</Badge></div>
              )) : <div className="muted" style={{ padding: 14 }}>No attendance records.</div>}
            </div>
          </div>
        </div>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Audit history</h2></div>
        <div className="table-wrap"><table><thead><tr><th>When</th><th>Action</th><th>By</th><th>Details</th></tr></thead>
          <tbody>{(audit || []).map((a) => <tr key={a.id}><td className="mono">{fmtDateTime(a.at)}</td><td>{a.action.replace(/_/g, ' ')}</td><td>{a.user}</td><td className="muted small">{Object.keys(a.detail || {}).length ? JSON.stringify(a.detail) : ''}</td></tr>)}
            {!audit?.length && <tr><td colSpan={4} className="muted">No audit entries.</td></tr>}</tbody></table></div>
      </div>
      {cred && (
        <Modal title="Student login" onClose={() => setCred(null)} footer={<button className="btn btn-primary" onClick={() => setCred(null)}>Done</button>}>
          <Banner kind="warn">Give these details to the student now; the password is shown only once.</Banner>
          <dl className="kv" style={{ marginTop: 14 }}><dt>Login email</dt><dd>{cred.email}</dd><dt>Temporary password</dt><dd className="mono" style={{ userSelect: 'all' }}>{cred.password}</dd></dl>
        </Modal>
      )}
    </>
  )
}
