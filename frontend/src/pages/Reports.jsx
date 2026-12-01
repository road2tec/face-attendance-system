import { useState } from 'react'
import { Download, FileSpreadsheet, FileText, FileType2, BarChart3 } from 'lucide-react'
import api, { download, errMsg } from '../api'
import { Badge, Banner, Empty, Field, PageHeader, Spinner, Stat, daysAgo, today, useLoad, useToast } from '../ui'

const KINDS = [['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['custom', 'Custom date range'], ['class', 'Class-wise'], ['subject', 'Subject-wise'], ['student', 'Student-wise'], ['low', 'Low attendance']]

export default function Reports() {
  const toast = useToast()
  const [kind, setKind] = useState('daily')
  const [date, setDate] = useState(today())
  const [from, setFrom] = useState(daysAgo(30))
  const [to, setTo] = useState(today())
  const [cls, setCls] = useState('')
  const [sub, setSub] = useState('')
  const [stu, setStu] = useState('')
  const [view, setView] = useState('summary')
  const [busy, setBusy] = useState('')
  const { data: classes } = useLoad(async () => (await api.get('/classes')).data)
  const { data: subjects } = useLoad(async () => (await api.get('/subjects', { params: cls ? { class_id: cls } : {} })).data, [cls])
  const { data: students } = useLoad(async () => (await api.get('/students', { params: { class_id: cls || undefined, page_size: 200 } })).data.items, [cls])

  const ranged = !['daily', 'weekly', 'monthly'].includes(kind)
  const params = {
    kind: ranged ? 'custom' : kind, date: ranged ? undefined : date, date_from: ranged ? from : undefined, date_to: ranged ? to : undefined,
    class_id: cls || undefined, subject_id: sub || undefined, student_id: kind === 'student' ? stu || undefined : undefined, low_only: kind === 'low' || undefined,
  }
  const needs = (kind === 'class' && !cls) || (kind === 'subject' && !sub) || (kind === 'student' && !stu)
  const { data: rep, loading, error } = useLoad(async () => (needs ? null : (await api.get('/reports', { params })).data), [JSON.stringify(params), needs])

  const exp = async (format) => {
    setBusy(format)
    try { await download('/reports/export', { ...params, format, view }); toast.success(`${format.toUpperCase()} report downloaded`) } catch (e) { toast.error(errMsg(e)) } finally { setBusy('') }
  }
  return (
    <>
      <PageHeader title="Attendance Reports" subtitle="Generated from recorded attendance sessions">
        <button className="btn" disabled={!rep || !!busy} onClick={() => exp('pdf')}><FileText size={16} /> PDF</button>
        <button className="btn" disabled={!rep || !!busy} onClick={() => exp('xlsx')}><FileSpreadsheet size={16} /> Excel</button>
        <button className="btn" disabled={!rep || !!busy} onClick={() => exp('csv')}><FileType2 size={16} /> CSV</button>
      </PageHeader>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="toolbar">
          <Field label="Report type"><select value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          {!ranged ? <Field label={kind === 'daily' ? 'Date' : kind === 'weekly' ? 'Any date in the week' : 'Any date in the month'}><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            : <><Field label="From"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field></>}
          <Field label="Class"><select value={cls} onChange={(e) => { setCls(e.target.value); setSub(''); setStu('') }}><option value="">All classes</option>{(classes || []).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
          <Field label="Subject"><select value={sub} onChange={(e) => setSub(e.target.value)}><option value="">All subjects</option>{(subjects || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          {kind === 'student' && <Field label="Student"><select value={stu} onChange={(e) => setStu(e.target.value)}><option value="">Select…</option>{(students || []).map((s) => <option key={s.id} value={s.id}>{s.roll_no} — {s.name}</option>)}</select></Field>}
          <Field label="CSV content"><select value={view} onChange={(e) => setView(e.target.value)}><option value="summary">Student summary</option><option value="detail">Every record</option></select></Field>
        </div>
      </div>
      {needs ? <Banner kind="info">Select a {kind === 'class' ? 'class' : kind === 'subject' ? 'subject' : 'student'} to generate this report.</Banner>
        : loading && !rep ? <Spinner label="Building report…" /> : error ? <Banner kind="error">{errMsg(error)}</Banner> : rep && (
          <>
            <div className="grid g4" style={{ marginBottom: 16 }}>
              <Stat label="Sessions" value={rep.summary.sessions} sub={`${rep.meta.date_from} → ${rep.meta.date_to}`} />
              <Stat label="Students" value={rep.summary.students} sub={rep.meta.class} />
              <Stat label="Overall attendance" value={rep.summary.overall_percentage != null ? `${rep.summary.overall_percentage}%` : 'n/a'} sub={`${rep.summary.present_marks} of ${rep.summary.possible_marks} marks`} />
              <Stat label={`Below ${rep.meta.low_threshold}%`} value={rep.summary.low_attendance} tone={rep.summary.low_attendance ? 'bad' : undefined} sub="students with low attendance" />
            </div>
            <div className="card">
              <div className="card-head"><h2>Student-wise attendance</h2><span className="muted small">{rep.meta.subject}</span></div>
              {rep.students.length ? <div className="table-wrap"><table>
                <thead><tr><th>Roll</th><th>PRN</th><th>Name</th><th>Class</th><th className="num">Sessions</th><th className="num">Present</th><th className="num">Absent</th><th className="num">%</th><th /></tr></thead>
                <tbody>{rep.students.map((r) => <tr key={r.student_id}><td className="mono">{r.roll_no}</td><td className="mono">{r.prn}</td><td style={{ fontWeight: 550 }}>{r.name}</td><td>{r.class}</td>
                  <td className="num">{r.sessions}</td><td className="num">{r.present}</td><td className="num">{r.absent}</td><td className="num" style={{ fontWeight: 600, color: r.low ? 'var(--bad)' : undefined }}>{r.percentage ?? '—'}</td>
                  <td>{r.low && <Badge kind="bad">Low</Badge>}</td></tr>)}</tbody></table></div>
                : <Empty title="No attendance data for this selection" text="No sessions were held in this period, or the filters match no students." icon={BarChart3} />}
            </div>
            {rep.detail.length > 0 && (
              <div className="card" style={{ marginTop: 16 }}>
                <div className="card-head"><h2>Present &amp; absent records</h2><span className="muted small">{rep.detail.length >= 500 ? 'First 500 shown — export for the full list' : `${rep.detail.length} records`}</span></div>
                <div className="table-wrap" style={{ maxHeight: 380 }}><table>
                  <thead><tr><th>Date</th><th>Subject</th><th>Roll</th><th>Name</th><th>Status</th><th>Time</th></tr></thead>
                  <tbody>{rep.detail.map((d, i) => <tr key={i}><td className="mono">{d.date}</td><td>{d.subject}</td><td className="mono">{d.roll_no}</td><td>{d.name}</td>
                    <td><Badge kind={d.status === 'Present' ? 'ok' : 'neutral'}>{d.status}</Badge></td><td className="mono">{d.time || '—'}</td></tr>)}</tbody></table></div>
              </div>)}
            <p className="muted small" style={{ marginTop: 10 }}><Download size={12} /> "Absent / not marked" means no verified attendance record exists; a failed biometric check alone is not proof of absence.</p>
          </>)}
    </>
  )
}
