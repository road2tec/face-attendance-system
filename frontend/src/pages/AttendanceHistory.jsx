import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { History } from 'lucide-react'
import api, { errMsg } from '../api'
import { Badge, Empty, Field, Pager, PageHeader, Spinner, daysAgo, fmtTime, today, useLoad } from '../ui'

export default function AttendanceHistory() {
  const [sp] = useSearchParams()
  const [f, setF] = useState({ date_from: daysAgo(30), date_to: today(), class_id: '', subject_id: '', method: '', student_id: sp.get('student') || '' })
  const [page, setPage] = useState(1)
  const { data: classes } = useLoad(async () => (await api.get('/classes')).data)
  const { data: subjects } = useLoad(async () => (await api.get('/subjects', { params: f.class_id ? { class_id: f.class_id } : {} })).data, [f.class_id])
  const { data, loading, error } = useLoad(async () => (await api.get('/attendance/records', { params: { ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), page, page_size: 50 } })).data, [f, page])
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value, ...(k === 'class_id' ? { subject_id: '' } : {}) }); setPage(1) }
  return (
    <>
      <PageHeader title="Attendance History" subtitle="All verified and manually recorded attendance" />
      <div className="card">
        <div className="toolbar">
          <Field label="From"><input type="date" value={f.date_from} onChange={set('date_from')} /></Field>
          <Field label="To"><input type="date" value={f.date_to} onChange={set('date_to')} /></Field>
          <Field label="Class"><select value={f.class_id} onChange={set('class_id')}><option value="">All</option>{(classes || []).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
          <Field label="Subject"><select value={f.subject_id} onChange={set('subject_id')}><option value="">All</option>{(subjects || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <Field label="Method"><select value={f.method} onChange={set('method')}><option value="">All</option><option value="face">Face recognition</option><option value="manual">Manual</option></select></Field>
          {f.student_id && <button className="btn btn-sm" onClick={() => setF({ ...f, student_id: '' })}>Clear student filter</button>}
        </div>
        {loading && !data ? <Spinner /> : error ? <div className="card-body"><Badge kind="bad">{errMsg(error)}</Badge></div> : !data.items.length ? <Empty title="No attendance records" text="Change the filters or run an attendance session." icon={History} /> : (
          <>
            <div className="table-wrap"><table>
              <thead><tr><th>Date</th><th>Time</th><th>Roll</th><th>Student</th><th>Class</th><th>Subject</th><th>Method</th><th className="num">Similarity</th><th>Note</th></tr></thead>
              <tbody>{data.items.map((r) => (
                <tr key={r.id}><td className="mono">{r.date}</td><td className="mono">{fmtTime(r.time)}</td><td className="mono">{r.roll_no}</td><td style={{ fontWeight: 550 }}>{r.name}</td><td>{r.class}</td><td>{r.subject}</td>
                  <td><Badge kind={r.method === 'face' ? 'info' : 'warn'}>{r.method === 'face' ? 'Face' : 'Manual'}</Badge></td>
                  <td className="num">{r.similarity != null ? r.similarity.toFixed(3) : '—'}</td><td className="muted small">{r.reason || (r.liveness ? `liveness ${r.liveness}` : '')}</td></tr>))}</tbody>
            </table></div>
            <Pager page={data.page} pageSize={data.page_size} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
    </>
  )
}
