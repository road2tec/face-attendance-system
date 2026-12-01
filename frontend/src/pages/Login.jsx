import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Eye, Loader2, Lock, ScanFace, ShieldCheck } from 'lucide-react'
import { useAuth } from '../auth'
import { errMsg } from '../api'
import { Banner, Field } from '../ui'
import { ThemeSwitcher } from '../theme'

export default function Login() {
  const { login } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try { await login(email, password) } catch (err) { setError(errMsg(err, 'Sign-in failed')) } finally { setBusy(false) }
  }

  return (
    <div className="login-wrap">
      <div className="login-side">
        <div className="blob b1" style={{ opacity: .35 }} /><div className="blob b2" style={{ opacity: .28 }} />
        <div className="brand" style={{ padding: 0, border: 0 }}>
          <div className="brand-mark">FA</div>
          <div><div className="brand-name">Face Recognition Attendance</div><div className="brand-sub">Institutional attendance management</div></div>
        </div>
        <div>
          <span className="glass-badge"><ScanFace size={15} /> Admin · Teacher · Student</span>
          <h2 style={{ marginTop: 16 }}>Contactless, verified attendance for every lecture.</h2>
          <ul>
            <li><ScanFace size={18} style={{ flex: 'none', marginTop: 2 }} /> FaceNet identity matching with open-set rejection</li>
            <li><Eye size={18} style={{ flex: 'none', marginTop: 2 }} /> Randomised liveness challenges before attendance is recorded</li>
            <li><Lock size={18} style={{ flex: 'none', marginTop: 2 }} /> Encrypted face profiles, audit trail and manual review</li>
          </ul>
        </div>
        <div className="small" style={{ color: 'rgb(255 255 255 / .55)' }}>Final-year engineering project · Runs entirely on this computer</div>
      </div>
      <div className="login-form">
        <div className="login-top row" style={{ gap: 8 }}>
          <Link to="/" className="btn btn-sm"><ArrowLeft size={14} /> Home</Link>
          <ThemeSwitcher />
        </div>
        <form className="login-card" onSubmit={submit}>
          <div className="tile" style={{ width: 46, height: 46 }}><ShieldCheck size={23} /></div>
          <div><h1>Sign in</h1><p className="muted" style={{ marginTop: 4 }}>Administrators, teachers and students</p></div>
          {error && <Banner kind="error">{error}</Banner>}
          <Field label="Email"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus autoComplete="username" /></Field>
          <Field label="Password"><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></Field>
          <button className="btn btn-primary btn-lg" disabled={busy}>{busy ? <><Loader2 size={16} className="spin" /> Signing in…</> : 'Sign in'}</button>
          <p className="muted small">Students: use the email registered with your institution and the password your teacher gave you.</p>
        </form>
      </div>
    </div>
  )
}
