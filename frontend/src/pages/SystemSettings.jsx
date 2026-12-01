import { useEffect, useState } from 'react'
import api, { errMsg } from '../api'
import { useAuth } from '../auth'
import { Banner, Field, PageHeader, Spinner, useLoad, useToast } from '../ui'

const REC = [
  ['similarity_threshold', 'Similarity threshold', 'Cosine similarity needed to accept an identity. Initial 0.70; calibrate with scripts/calibrate.py. Lowering it increases the risk of false acceptance.', 0.01],
  ['ambiguity_margin', 'Ambiguity margin', 'Best identity must beat the second-best by this margin, otherwise the face is rejected as uncertain.', 0.01],
  ['duplicate_threshold', 'Duplicate-registration threshold', 'A new face scoring at least this against another student requires administrator review.', 0.01],
  ['confirm_frames', 'Confirmation frames', 'Consecutive frames that must agree on the same identity.', 1],
  ['min_face_px', 'Minimum face size (px)', 'Smaller faces are rejected with “move closer”.', 5],
  ['min_blur_var', 'Minimum sharpness', 'Laplacian variance of the aligned face; lower values accept blurrier faces.', 1],
  ['min_brightness', 'Minimum brightness', 'Mean grey level (0–255) below which lighting is considered insufficient.', 1],
  ['max_brightness', 'Maximum brightness', 'Above this the face is considered overexposed.', 1],
]

export default function SystemSettings() {
  const { isAdmin } = useAuth()
  const toast = useToast()
  const { data: s, reload } = useLoad(async () => (await api.get('/settings')).data)
  const [f, setF] = useState(null)
  const [tab, setTab] = useState('recognition')
  useEffect(() => { if (s) setF(JSON.parse(JSON.stringify(s))) }, [s])
  if (!f) return <Spinner />
  const ro = !isAdmin
  const setRec = (k, v) => setF({ ...f, recognition: { ...f.recognition, [k]: v === '' ? '' : Number(v) } })
  const save = async () => {
    try { await api.put('/settings', { institution: f.institution, recognition: f.recognition, liveness: f.liveness, attendance: f.attendance }); toast.success('Settings saved'); reload() } catch (e) { toast.error(errMsg(e)) }
  }
  return (
    <>
      <PageHeader title="System Settings" subtitle="Institution details, recognition thresholds, liveness and users">
        {isAdmin && <button className="btn btn-primary" onClick={save}>Save changes</button>}
      </PageHeader>
      {ro && <div style={{ marginBottom: 12 }}><Banner kind="info">Settings are read-only for teachers. Contact an administrator to change them.</Banner></div>}
      <div className="tabs">
        {[['recognition', 'Recognition'], ['liveness', 'Liveness'], ['institution', 'Institution'], ['attendance', 'Attendance']].map(([k, l]) => <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab === 'recognition' && (
        <div className="card"><div className="card-body">
          <Banner kind="warn">Do not lower the threshold to make faces “recognise”. Calibrate with genuine and impostor samples (README → Calibration) and prioritise a low false-acceptance rate.</Banner>
          <div className="form-grid" style={{ marginTop: 16 }}>
            {REC.map(([k, label, hint, step]) => <Field key={k} label={label} hint={hint}><input type="number" step={step} value={f.recognition[k]} disabled={ro} onChange={(e) => setRec(k, e.target.value)} /></Field>)}
          </div>
        </div></div>
      )}
      {tab === 'liveness' && (
        <div className="card"><div className="card-body stack">
          <label className="check"><input type="checkbox" checked={f.liveness.required} disabled={ro} onChange={(e) => setF({ ...f, liveness: { ...f.liveness, required: e.target.checked } })} />
            <span><b>Require liveness before marking attendance.</b> Random blink / head-turn challenges plus a 3D parallax check. Turning this off removes anti-spoofing protection.</span></label>
          <div className="form-grid">
            <Field label="Challenges per attempt" hint="1–3 randomly chosen, at least one head turn"><input type="number" min={1} max={3} value={f.liveness.challenges_required} disabled={ro} onChange={(e) => setF({ ...f, liveness: { ...f.liveness, challenges_required: Number(e.target.value) } })} /></Field>
            <Field label="Time per challenge (s)"><input type="number" min={5} max={30} value={f.liveness.challenge_timeout_s} disabled={ro} onChange={(e) => setF({ ...f, liveness: { ...f.liveness, challenge_timeout_s: Number(e.target.value) } })} /></Field>
            <Field label="Head-turn threshold" hint="Landmark yaw ratio that counts as a turn"><input type="number" step={0.01} value={f.liveness.turn_yaw_threshold} disabled={ro} onChange={(e) => setF({ ...f, liveness: { ...f.liveness, turn_yaw_threshold: Number(e.target.value) } })} /></Field>
            <Field label="3D parallax minimum" hint="Flat photos/screens produce a residual near zero"><input type="number" step={0.005} value={f.liveness.depth_residual_min} disabled={ro} onChange={(e) => setF({ ...f, liveness: { ...f.liveness, depth_residual_min: Number(e.target.value) } })} /></Field>
          </div>
          <Banner kind="info">Limitation: webcam-only liveness is a deterrent, not a guarantee. A high-quality replayed video performing the requested action, a 3D mask or a deepfake may still pass. Use teacher supervision for high-stakes sessions.</Banner>
        </div></div>
      )}
      {tab === 'institution' && (
        <div className="card"><div className="card-body form-grid">
          <Field label="Institution name"><input value={f.institution.name} disabled={ro} onChange={(e) => setF({ ...f, institution: { ...f.institution, name: e.target.value } })} /></Field>
          <Field label="Logo text (2–4 letters)"><input maxLength={4} value={f.institution.logo_text} disabled={ro} onChange={(e) => setF({ ...f, institution: { ...f.institution, logo_text: e.target.value } })} /></Field>
          <Field label="Address (printed on reports)"><input value={f.institution.address} disabled={ro} onChange={(e) => setF({ ...f, institution: { ...f.institution, address: e.target.value } })} /></Field>
          <Field label="Contact email"><input value={f.institution.email} disabled={ro} onChange={(e) => setF({ ...f, institution: { ...f.institution, email: e.target.value } })} /></Field>
        </div></div>
      )}
      {tab === 'attendance' && (
        <div className="card"><div className="card-body form-grid">
          <Field label="Low attendance threshold (%)" hint="Students below this are flagged in reports"><input type="number" min={1} max={100} value={f.attendance.low_attendance_percent} disabled={ro} onChange={(e) => setF({ ...f, attendance: { ...f.attendance, low_attendance_percent: Number(e.target.value) } })} /></Field>
        </div></div>
      )}
    </>
  )
}
