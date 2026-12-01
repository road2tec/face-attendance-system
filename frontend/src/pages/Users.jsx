import { useState } from 'react'
import { Plus } from 'lucide-react'
import api, { errMsg } from '../api'
import { Badge, Field, Modal, PageHeader, Spinner, fmtDateTime, useLoad, useToast } from '../ui'

export default function UsersPage() {
  const toast = useToast()
  const { data: users, reload } = useLoad(async () => (await api.get('/users')).data)
  const [dlg, setDlg] = useState(null)
  const save = async (e) => {
    e.preventDefault()
    try {
      if (dlg.id) await api.put(`/users/${dlg.id}`, { name: dlg.name, role: dlg.role, active: dlg.active, password: dlg.password || undefined })
      else await api.post('/users', dlg)
      toast.success('User saved'); setDlg(null); reload()
    } catch (er) { toast.error(errMsg(er)) }
  }
  if (!users) return <Spinner />
  return (
    <>
      <PageHeader title="User Management" subtitle="Administrator and teacher accounts. Student logins are created from each student's profile.">
        <button className="btn btn-primary" onClick={() => setDlg({ name: '', email: '', role: 'teacher', password: '' })}><Plus size={16} /> Add user</button>
      </PageHeader>
      <div className="card">
        <div className="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last sign-in</th><th /></tr></thead>
          <tbody>{users.map((u) => <tr key={u.id}><td style={{ fontWeight: 550 }}>{u.name}</td><td>{u.email}</td><td style={{ textTransform: 'capitalize' }}>{u.role}</td>
            <td>{u.active ? <Badge kind="ok">Active</Badge> : <Badge kind="bad">Disabled</Badge>}</td><td className="mono">{fmtDateTime(u.last_login)}</td>
            <td style={{ textAlign: 'right' }}><button className="btn btn-sm" onClick={() => setDlg({ ...u, password: '' })}>Edit</button></td></tr>)}</tbody></table></div>
      </div>
      {dlg && (
        <Modal title={dlg.id ? 'Edit user' : 'Add user'} onClose={() => setDlg(null)} footer={<><button className="btn" onClick={() => setDlg(null)}>Cancel</button><button className="btn btn-primary" form="user-form">Save</button></>}>
          <form id="user-form" onSubmit={save} className="stack">
            <Field label="Name"><input value={dlg.name} onChange={(e) => setDlg({ ...dlg, name: e.target.value })} required /></Field>
            <Field label="Email"><input type="email" value={dlg.email} disabled={!!dlg.id} onChange={(e) => setDlg({ ...dlg, email: e.target.value })} required /></Field>
            <Field label="Role"><select value={dlg.role} onChange={(e) => setDlg({ ...dlg, role: e.target.value })}><option value="teacher">Teacher</option><option value="admin">Administrator</option></select></Field>
            <Field label={dlg.id ? 'New password (leave blank to keep)' : 'Password (min 8 characters)'}><input type="password" minLength={8} value={dlg.password} onChange={(e) => setDlg({ ...dlg, password: e.target.value })} required={!dlg.id} autoComplete="new-password" /></Field>
            {dlg.id && <label className="check"><input type="checkbox" checked={dlg.active} onChange={(e) => setDlg({ ...dlg, active: e.target.checked })} /> Account active</label>}
          </form>
        </Modal>
      )}
    </>
  )
}
