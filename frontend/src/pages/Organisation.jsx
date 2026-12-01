import { useState } from 'react'
import { Building2, Layers, Pencil, Plus, Trash2 } from 'lucide-react'
import api, { errMsg } from '../api'
import { useAuth } from '../auth'
import { Empty, Field, Modal, PageHeader, Spinner, useConfirm, useLoad, useToast } from '../ui'

export default function Organisation() {
  const { isAdmin } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const { data: depts, reload: rd } = useLoad(async () => (await api.get('/departments')).data)
  const { data: classes, reload: rc } = useLoad(async () => (await api.get('/classes')).data)
  const [dlg, setDlg] = useState(null) // {kind, item}
  const [f, setF] = useState({})
  const [err, setErr] = useState('')

  const open = (kind, item) => {
    setErr('')
    setDlg({ kind, item })
    setF(item ? { ...item } : kind === 'dept' ? { name: '', code: '' } : { department_id: depts?.[0]?.id || '', year: '', name: '', division: '' })
  }
  const save = async (e) => {
    e.preventDefault()
    const base = dlg.kind === 'dept' ? '/departments' : '/classes'
    const body = dlg.kind === 'dept' ? { name: f.name, code: f.code } : { department_id: f.department_id, year: f.year, name: f.name, division: f.division }
    try {
      if (dlg.item) await api.put(`${base}/${dlg.item.id}`, body); else await api.post(base, body)
      toast.success('Saved'); setDlg(null); rd(); rc()
    } catch (er) { setErr(errMsg(er)) }
  }
  const del = async (kind, it) => {
    if (!(await confirm({ title: `Delete ${kind === 'dept' ? 'department' : 'class'}?`, message: `"${it.name}" will be removed.`, danger: true, confirmText: 'Delete' }))) return
    try { await api.delete(`${kind === 'dept' ? '/departments' : '/classes'}/${it.id}`); toast.success('Deleted'); rd(); rc() } catch (er) { toast.error(errMsg(er)) }
  }
  if (!depts || !classes) return <Spinner />
  return (
    <>
      <PageHeader title="Departments & Classes" subtitle="Academic structure used by students, subjects and attendance sessions" />
      {!isAdmin && <div className="muted" style={{ marginBottom: 10 }}>Only administrators can modify the academic structure.</div>}
      <div className="stack">
        <div className="card">
          <div className="card-head"><h2>Departments</h2>{isAdmin && <button className="btn btn-sm btn-primary" onClick={() => open('dept')}><Plus size={14} /> Add department</button>}</div>
          {depts.length ? <div className="table-wrap"><table><thead><tr><th>Code</th><th>Name</th><th className="num">Classes</th><th className="num">Students</th><th /></tr></thead>
            <tbody>{depts.map((d) => <tr key={d.id}><td className="mono">{d.code}</td><td style={{ fontWeight: 550 }}>{d.name}</td><td className="num">{d.class_count}</td><td className="num">{d.student_count}</td>
              <td style={{ textAlign: 'right' }}>{isAdmin && <><button className="icon-btn" onClick={() => open('dept', d)}><Pencil size={16} /></button><button className="icon-btn" onClick={() => del('dept', d)}><Trash2 size={16} /></button></>}</td></tr>)}</tbody></table></div>
            : <Empty title="No departments yet" text="Add the first department to begin." icon={Building2} />}
        </div>
        <div className="card">
          <div className="card-head"><h2>Classes &amp; divisions</h2>{isAdmin && <button className="btn btn-sm btn-primary" disabled={!depts.length} onClick={() => open('class')}><Plus size={14} /> Add class</button>}</div>
          {classes.length ? <div className="table-wrap"><table><thead><tr><th>Department</th><th>Academic year</th><th>Class</th><th>Division</th><th className="num">Students</th><th /></tr></thead>
            <tbody>{classes.map((c) => <tr key={c.id}><td>{c.department_name}</td><td>{c.year}</td><td style={{ fontWeight: 550 }}>{c.name}</td><td>{c.division}</td><td className="num">{c.student_count}</td>
              <td style={{ textAlign: 'right' }}>{isAdmin && <><button className="icon-btn" onClick={() => open('class', c)}><Pencil size={16} /></button><button className="icon-btn" onClick={() => del('class', c)}><Trash2 size={16} /></button></>}</td></tr>)}</tbody></table></div>
            : <Empty title="No classes yet" text={depts.length ? 'Add a class to this department.' : 'Create a department first.'} icon={Layers} />}
        </div>
      </div>
      {dlg && (
        <Modal title={`${dlg.item ? 'Edit' : 'Add'} ${dlg.kind === 'dept' ? 'department' : 'class'}`} onClose={() => setDlg(null)}
          footer={<><button className="btn" onClick={() => setDlg(null)}>Cancel</button><button className="btn btn-primary" form="org-form">Save</button></>}>
          <form id="org-form" onSubmit={save} className="stack">
            {err && <div className="field-error">{err}</div>}
            {dlg.kind === 'dept' ? (<>
              <Field label="Department name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></Field>
              <Field label="Code" hint="Short code, e.g. AIDS, COMP"><input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} required maxLength={12} /></Field>
            </>) : (<>
              <Field label="Department"><select value={f.department_id} onChange={(e) => setF({ ...f, department_id: e.target.value })} required>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
              <Field label="Academic year" hint="e.g. First Year, Second Year, 2026-27"><input value={f.year} onChange={(e) => setF({ ...f, year: e.target.value })} required /></Field>
              <Field label="Class name" hint="e.g. TE-AIDS"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
              <Field label="Division"><input value={f.division} onChange={(e) => setF({ ...f, division: e.target.value })} required maxLength={10} /></Field>
            </>)}
          </form>
        </Modal>
      )}
    </>
  )
}
