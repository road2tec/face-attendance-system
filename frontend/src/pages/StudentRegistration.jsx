import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ScanFace, Save } from 'lucide-react'
import api, { errMsg } from '../api'
import { Banner, Field, Modal, PageHeader, Spinner, useLoad, useToast } from '../ui'

export default function StudentRegistration() {
  const nav = useNavigate()
  const toast = useToast()
  const { data: depts } = useLoad(async () => (await api.get('/departments')).data)
  const [dept, setDept] = useState('')
  const { data: classes } = useLoad(async () => (dept ? (await api.get('/classes', { params: { department_id: dept } })).data : []), [dept])
  const [f, setF] = useState({ name: '', roll_no: '', prn: '', class_id: '', email: '', consent: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [cred, setCred] = useState(null)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const cls = (classes || []).find((c) => c.id === f.class_id)

  const submit = async (startFace) => {
    setBusy(true)
    setError('')
    try {
      const r = await api.post('/students', f)
      toast.success('Student registered')
      let login = null
      try { login = (await api.post(`/students/${r.data.id}/login`)).data } catch { /* login can be created later from the profile */ }
      setCred({ login, id: r.data.id, startFace })
      setF({ name: '', roll_no: '', prn: '', class_id: '', email: '', consent: false })
    } catch (e) { setError(errMsg(e)) } finally { setBusy(false) }
  }
  const valid = f.name.trim().length >= 2 && f.roll_no && f.prn.length >= 3 && f.class_id && /\S+@\S+\.\S+/.test(f.email)

  const closeCred = () => { const c = cred; setCred(null); if (c.startFace) nav(`/face-registration/${c.id}`) }
  if (!depts) return <Spinner />
  return (
    <>
      {cred && (
        <Modal title="Student registered" onClose={closeCred} footer={<button className="btn btn-primary" onClick={closeCred}>{cred.startFace ? 'Continue to face registration' : 'Done'}</button>}>
          {cred.login ? (<>
            <Banner kind="warn">Student portal login created. Give these details to the student now; the password is shown only once.</Banner>
            <dl className="kv" style={{ marginTop: 14 }}><dt>Login email</dt><dd>{cred.login.email}</dd><dt>Temporary password</dt><dd className="mono" style={{ userSelect: 'all' }}>{cred.login.password}</dd></dl>
          </>) : <Banner kind="info">Student saved. Create the portal login later from the student profile.</Banner>}
        </Modal>
      )}
      <PageHeader title="Student Registration" subtitle="Enter the student's details, then capture the face profile" />
      {!depts.length && <Banner kind="warn">No departments exist yet. Create a department and class under <b>Departments &amp; Classes</b> first.</Banner>}
      <div className="grid g-main" style={{ marginTop: 12 }}>
        <form className="card" onSubmit={(e) => { e.preventDefault(); submit(true) }}>
          <div className="card-head"><h2>Student details</h2></div>
          <div className="card-body">
            {error && <div style={{ marginBottom: 14 }}><Banner kind="error">{error}</Banner></div>}
            <div className="form-grid">
              <Field label="Full name"><input value={f.name} onChange={set('name')} required /></Field>
              <Field label="Email address"><input type="email" value={f.email} onChange={set('email')} required /></Field>
              <Field label="Roll number"><input value={f.roll_no} onChange={set('roll_no')} required /></Field>
              <Field label="PRN number"><input value={f.prn} onChange={set('prn')} required /></Field>
              <Field label="Department">
                <select value={dept} onChange={(e) => { setDept(e.target.value); setF({ ...f, class_id: '' }) }} required>
                  <option value="">Select department</option>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </Field>
              <Field label="Class / division" hint={cls ? `${cls.year} · ${cls.name} · Division ${cls.division}` : 'Academic year, class and division come from the selected class'}>
                <select value={f.class_id} onChange={set('class_id')} required disabled={!dept}>
                  <option value="">Select class</option>{(classes || []).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </Field>
              <Field label="Registration date"><input value={new Date().toLocaleDateString()} disabled /></Field>
              <div className="full">
                <label className="check" style={{ background: 'var(--slate-50)', padding: 12, border: '1px solid var(--slate-200)', borderRadius: 6 }}>
                  <input type="checkbox" checked={f.consent} onChange={set('consent')} />
                  <span><b>Biometric consent.</b> The student agrees that facial features (numerical embeddings, stored encrypted) are collected solely for attendance
                    verification at this institution, and may withdraw consent at any time, which erases the face profile. Students who decline are marked manually.</span>
                </label>
              </div>
            </div>
          </div>
          <div className="card-body row" style={{ borderTop: '1px solid var(--slate-200)', justifyContent: 'flex-end' }}>
            <button type="button" className="btn" disabled={!valid || busy} onClick={() => submit(false)}><Save size={16} /> Save without face</button>
            <button className="btn btn-primary" disabled={!valid || !f.consent || busy}><ScanFace size={16} /> Start face registration</button>
          </div>
        </form>
        <div className="stack">
          <div className="card"><div className="card-head"><h2>How registration works</h2></div>
            <div className="card-body muted" style={{ lineHeight: 1.6 }}>
              <p>1. Save the student record (consent required for face capture).</p>
              <p>2. The camera guides the student through ~18 poses: straight, left, right, up, down, natural, closer.</p>
              <p>3. Blurred, dark, partial, multi-face or repeated frames are rejected automatically.</p>
              <p>4. Face embeddings are encrypted and stored; the student can then be verified immediately.</p>
              <p style={{ marginTop: 8 }}>Clothing and background are never used for identification, so a new outfit does not require re-registration.</p>
            </div></div>
        </div>
      </div>
    </>
  )
}
