import { useState } from 'react'
import { BookOpen, Pencil, Plus, Trash2 } from 'lucide-react'
import api, { errMsg } from '../api'
import { useAuth } from '../auth'
import { Empty, Field, Modal, PageHeader, Spinner, useConfirm, useLoad, useToast } from '../ui'

export default function Subjects() {
  const { isAdmin } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [classFilter, setClassFilter] = useState('')
  const { data: classes } = useLoad(async () => (await api.get('/classes')).data)
  const { data: subjects, reload } = useLoad(async () => (await api.get('/subjects', { params: classFilter ? { class_id: classFilter } : {} })).data, [classFilter])
  const { data: users } = useLoad(async () => (isAdmin ? (await api.get('/users')).data : []), [isAdmin])
  const [dlg, setDlg] = useState(null)
  const [f, setF] = useState({})
  const [err, setErr] = useState('')
  const open = (item) => { setErr(''); setDlg({ item }); setF(item ? { name: item.name, code: item.code, class_id: item.class_id, teacher_id: item.teacher_id || '' } : { name: '', code: '', class_id: classFilter || classes?.[0]?.id || '', teacher_id: '' }) }
  const save = async (e) => {
    e.preventDefault()
    const body = { name: f.name, code: f.code, class_id: f.class_id, teacher_id: f.teacher_id || null }
    try { if (dlg.item) await api.put(`/subjects/${dlg.item.id}`, body); else await api.post('/subjects', body); toast.success('Saved'); setDlg(null); reload() } catch (er) { setErr(errMsg(er)) }
  }
  const del = async (s) => {
    if (!(await confirm({ title: 'Delete subject?', message: `"${s.name}" will be removed.`, danger: true, confirmText: 'Delete' }))) return
    try { await api.delete(`/subjects/${s.id}`); toast.success('Deleted'); reload() } catch (er) { toast.error(errMsg(er)) }
  }
  if (!classes || !subjects) return <Spinner />
  return (
    <>
      <PageHeader title="Subject Management" subtitle="Subjects taught to each class">
        {isAdmin && <button className="btn btn-primary" disabled={!classes.length} onClick={() => open(null)}><Plus size={16} /> Add subject</button>}
      </PageHeader>
      <div className="card">
        <div className="toolbar"><Field label="Class"><select value={classFilter} onChange={(e) => setClassFilter(e.target.value)}><option value="">All classes</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.department_name} · {c.label}</option>)}</select></Field></div>
        {subjects.length ? <div className="table-wrap"><table><thead><tr><th>Code</th><th>Subject</th><th>Class</th><th>Teacher</th><th /></tr></thead>
          <tbody>{subjects.map((s) => <tr key={s.id}><td className="mono">{s.code}</td><td style={{ fontWeight: 550 }}>{s.name}</td><td>{s.class_label}</td><td>{s.teacher_name || <span className="muted">—</span>}</td>
            <td style={{ textAlign: 'right' }}>{isAdmin && <><button className="icon-btn" onClick={() => open(s)}><Pencil size={16} /></button><button className="icon-btn" onClick={() => del(s)}><Trash2 size={16} /></button></>}</td></tr>)}</tbody></table></div>
          : <Empty title="No subjects" text={classes.length ? 'Add subjects so attendance sessions can be started.' : 'Create a class first under Departments & Classes.'} icon={BookOpen} />}
      </div>
      {dlg && (
        <Modal title={dlg.item ? 'Edit subject' : 'Add subject'} onClose={() => setDlg(null)} footer={<><button className="btn" onClick={() => setDlg(null)}>Cancel</button><button className="btn btn-primary" form="sub-form">Save</button></>}>
          <form id="sub-form" onSubmit={save} className="stack">
            {err && <div className="field-error">{err}</div>}
            <Field label="Subject name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></Field>
            <Field label="Subject code"><input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} required /></Field>
            <Field label="Class"><select value={f.class_id} onChange={(e) => setF({ ...f, class_id: e.target.value })} required>{classes.map((c) => <option key={c.id} value={c.id}>{c.department_name} · {c.label}</option>)}</select></Field>
            <Field label="Teacher (optional)"><select value={f.teacher_id} onChange={(e) => setF({ ...f, teacher_id: e.target.value })}><option value="">Not assigned</option>{(users || []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
          </form>
        </Modal>
      )}
    </>
  )
}
