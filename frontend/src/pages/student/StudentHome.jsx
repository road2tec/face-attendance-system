import { Link } from 'react-router-dom'
import { CheckCircle2, ScanFace, UserCheck, UserX, BookOpen, Percent } from 'lucide-react'
import api, { errMsg } from '../../api'
import { Badge, Banner, Empty, PageHeader, Spinner, Stat, useLoad } from '../../ui'

export default function StudentHome() {
  const { data: d, loading, error } = useLoad(async () => (await api.get('/student/overview')).data)
  if (loading && !d) return <Spinner label="Loading your attendance…" />
  if (error) return <Banner kind="error">{errMsg(error)}</Banner>
  const { student: s, attendance: a } = d
  const low = a.percentage != null && a.percentage < a.low_threshold
  return (
    <>
      <PageHeader title={`Hello, ${s.name.split(' ')[0]}`} subtitle={`${s.roll_no} · PRN ${s.prn} · ${s.class}`}>
        <Link to="/mark" className="btn btn-primary"><ScanFace size={16} /> Mark attendance</Link>
      </PageHeader>
      <div className="stack">
        {!s.consent && <Banner kind="warn">Biometric consent is not recorded, so face attendance is unavailable. Ask your teacher to mark you manually or record consent.</Banner>}
        {s.consent && !s.face_enrolled && <Banner kind="warn">Your face is not registered yet. Ask your teacher to register it before you can mark attendance yourself.</Banner>}
        {low && <Banner kind="error">Your attendance is below the required {a.low_threshold}%.</Banner>}
        <div className="grid g4">
          <Stat label="Attendance" value={a.percentage != null ? `${a.percentage}%` : '—'} sub={a.sessions ? `${a.present} of ${a.sessions} sessions` : 'No sessions held yet'} icon={Percent} tone={low ? 'bad' : undefined} />
          <Stat label="Present" value={a.present} icon={UserCheck} tone="ok" />
          <Stat label="Absent / not marked" value={a.absent} icon={UserX} tone={a.absent ? 'bad' : undefined} />
          <Stat label="Face profile" value={s.face_enrolled ? 'Registered' : 'Pending'} sub={s.consent ? 'Consent recorded' : 'No consent'} icon={ScanFace} />
        </div>
        <div className="grid g-main">
          <div className="card">
            <div className="card-head"><h2>Subject-wise attendance</h2></div>
            {d.subjects.length ? (
              <div className="card-body stack" style={{ gap: 14 }}>
                {d.subjects.map((x) => (
                  <div key={x.subject}>
                    <div className="row-between small" style={{ marginBottom: 5 }}><span style={{ fontWeight: 600 }}>{x.subject} <span className="muted">{x.code}</span></span><span className="mono">{x.present}/{x.sessions} · {x.percentage ?? '—'}%</span></div>
                    <div className="progress"><div style={{ width: `${x.percentage || 0}%` }} /></div>
                  </div>
                ))}
              </div>
            ) : <Empty title="No sessions yet" text="Your subject-wise attendance appears after the first class session." icon={BookOpen} />}
          </div>
          <div className="card">
            <div className="card-head"><h2>Sessions open now</h2></div>
            <div className="card-body" style={{ paddingTop: 6, paddingBottom: 6 }}>
              {d.active_sessions.length ? d.active_sessions.map((x) => (
                <div className="list-item" key={x.id}>
                  <div><div style={{ fontWeight: 600 }}>{x.subject}</div><div className="muted small">{x.title} · {x.teacher}</div></div>
                  {x.already_marked ? <Badge kind="ok"><CheckCircle2 size={12} /> Marked</Badge> : x.self_mark ? <Link className="btn btn-sm btn-primary" to="/mark">Mark</Link> : <Badge>Teacher marks</Badge>}
                </div>
              )) : <Empty title="No session is open" text="You can mark attendance when your teacher opens a session." icon={ScanFace} />}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
