import { useState } from 'react'
import { Link, useSearchParams, useNavigate } from 'react-router-dom'
import { Pencil, ScanFace, Search, Trash2, UserPlus, Users } from 'lucide-react'
import api, { errMsg } from '../api'
import { useAuth } from '../auth'
import { Badge, Empty, Pager, PageHeader, Spinner, useConfirm, useDebounced, useLoad, useToast } from '../ui'

export default function Students() {
  const [sp, setSp] = useSearchParams()
  const nav = useNavigate()
  const toast = useToast()
  const confirm = useConfirm()
  const { isAdmin } = useAuth()
  const [q, setQ] = useState('')
  const [dept, setDept] = useState('')
  const [cls, setCls] = useState('')
  const [face, setFace] = useState(sp.get('face') || '')
  const [page, setPage] = useState(1)
  const dq = useDebounced(q)
  const { data: depts } = useLoad(async () => (await api.get('/departments')).data)
  const { data: classes } = useLoad(async () => (await api.get('/classes', { params: dept ? { department_id: dept } : {} })).data, [dept])
  const { data, loading, error, reload } = useLoad(async () =>
    (await api.get('/students', { params: { q: dq || undefined, department_id: dept || undefined, class_id: cls || undefined, face: face || undefined, page, page_size: 25 } })).data,
  [dq, dept, cls, face, page])

  const remove = async (s) => {
    if (!(await confirm({ title: 'Delete student?', message: `${s.name} (${s.roll_no}) and the face profile will be permanently deleted.`, danger: true, confirmText: 'Delete' }))) return
    try { await api.delete(`/students/${s.id}`); toast.success('Student deleted'); reload() } catch (e) { toast.error(errMsg(e)) }
  }

  return (
    <>
      <PageHeader title="Student Management" subtitle="Search, filter and manage student records and face profiles">
        <Link to="/students/new" className="btn btn-primary"><UserPlus size={16} /> Register student</Link>
      </PageHeader>
      <div className="card">
        <div className="toolbar">
          <div className="search"><Search size={16} /><input placeholder="Search name, roll, PRN, email" value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} /></div>
          <div className="field"><label>Department</label>
            <select value={dept} onChange={(e) => { setDept(e.target.value); setCls(''); setPage(1) }}><option value="">All</option>{(depts || []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
          <div className="field"><label>Class</label>
            <select value={cls} onChange={(e) => { setCls(e.target.value); setPage(1) }}><option value="">All</option>{(classes || []).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></div>
          <div className="field"><label>Face profile</label>
            <select value={face} onChange={(e) => { setFace(e.target.value); setSp(e.target.value ? { face: e.target.value } : {}); setPage(1) }}>
              <option value="">All</option><option value="enrolled">Registered</option><option value="pending">Not registered</option></select></div>
        </div>
        {loading && !data ? <Spinner /> : error ? <div className="card-body"><Badge kind="bad">{errMsg(error)}</Badge></div> : !data.items.length ? (
          <Empty title="No students found" text="Adjust the filters or register a new student." icon={Users} />
        ) : (
          <>
            <div className="table-wrap"><table>
              <thead><tr><th>Roll</th><th>Name</th><th>PRN</th><th>Class</th><th>Department</th><th>Face profile</th><th>Consent</th><th style={{ width: 150 }} /></tr></thead>
              <tbody>{data.items.map((s) => (
                <tr key={s.id}>
                  <td className="mono">{s.roll_no}</td>
                  <td><Link to={`/students/${s.id}`} style={{ fontWeight: 600 }}>{s.name}</Link><div className="muted small">{s.email}</div></td>
                  <td className="mono">{s.prn}</td><td>{s.class_label}</td><td>{s.department_name}</td>
                  <td>{s.face_enrolled ? <Badge kind="ok">{s.face.samples} samples</Badge> : <Badge kind="warn">Not registered</Badge>}</td>
                  <td>{s.consent?.given ? <Badge kind="ok">Given</Badge> : <Badge>Not given</Badge>}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button className="icon-btn" title="Register / update face" onClick={() => nav(`/face-registration/${s.id}`)}><ScanFace size={17} /></button>
                    <button className="icon-btn" title="View / edit" onClick={() => nav(`/students/${s.id}`)}><Pencil size={16} /></button>
                    {isAdmin && <button className="icon-btn" title="Delete" onClick={() => remove(s)}><Trash2 size={16} /></button>}
                  </td>
                </tr>))}</tbody>
            </table></div>
            <Pager page={data.page} pageSize={data.page_size} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
    </>
  )
}
