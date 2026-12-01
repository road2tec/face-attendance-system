import { useState } from 'react'
import api, { errMsg } from '../api'
import { useAuth } from '../auth'
import { Badge, Field, PageHeader, fmtDateTime, useToast } from '../ui'

export default function Profile() {
  const { user, refresh, logout } = useAuth()
  const toast = useToast()
  const [name, setName] = useState(user.name)
  const [pw, setPw] = useState({ current_password: '', new_password: '', confirm: '' })
  const saveName = async (e) => { e.preventDefault(); try { await api.put('/auth/profile', { name }); await refresh(); toast.success('Profile updated') } catch (er) { toast.error(errMsg(er)) } }
  const savePw = async (e) => {
    e.preventDefault()
    if (pw.new_password !== pw.confirm) return toast.error('New passwords do not match')
    try { await api.post('/auth/password', { current_password: pw.current_password, new_password: pw.new_password }); toast.success('Password changed. Please sign in again.'); setTimeout(logout, 1200) } catch (er) { toast.error(errMsg(er)) }
  }
  return (
    <>
      <PageHeader title="My Profile" subtitle={user.email} />
      <div className="grid g2">
        <form className="card" onSubmit={saveName}>
          <div className="card-head"><h2>Account</h2><Badge kind="info">{user.role}</Badge></div>
          <div className="card-body stack">
            <Field label="Full name"><input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} /></Field>
            <Field label="Email"><input value={user.email} disabled /></Field>
            <Field label="Last sign-in"><input value={fmtDateTime(user.last_login)} disabled /></Field>
            <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }}>Save</button>
          </div>
        </form>
        <form className="card" onSubmit={savePw}>
          <div className="card-head"><h2>Change password</h2></div>
          <div className="card-body stack">
            <Field label="Current password"><input type="password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} required autoComplete="current-password" /></Field>
            <Field label="New password" hint="At least 8 characters"><input type="password" minLength={8} value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} required autoComplete="new-password" /></Field>
            <Field label="Confirm new password"><input type="password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} required autoComplete="new-password" /></Field>
            <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }}>Update password</button>
          </div>
        </form>
      </div>
    </>
  )
}
