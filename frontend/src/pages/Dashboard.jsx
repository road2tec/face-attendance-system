import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Building2, CheckSquare, GraduationCap, Layers, ScanFace, ShieldCheck, UserCheck, UserX, Users, BarChart3, Percent } from 'lucide-react'
import api, { errMsg } from '../api'
import { Badge, Banner, Empty, PageHeader, Spinner, Stat, fmtTime, useLoad } from '../ui'
import { useEffect } from 'react'
import { useChartColors } from '../theme'

export default function Dashboard() {
  const { data: d, loading, error, reload } = useLoad(async () => (await api.get('/dashboard')).data)
  const cc = useChartColors()
  const tip = { contentStyle: { background: cc.tipBg, border: `1px solid ${cc.tipBorder}`, borderRadius: 8, color: cc.text, fontSize: 12 }, labelStyle: { color: cc.text }, itemStyle: { color: cc.text } }
  useEffect(() => { const t = setInterval(reload, 15000); return () => clearInterval(t) }, [reload])
  if (loading && !d) return <Spinner label="Loading dashboard…" />
  if (error) return <Banner kind="error">{errMsg(error)}</Banner>
  const { totals: t, today: td, system: sys } = d
  const trend = d.trend.map((x) => ({ ...x, label: x.date.slice(5) }))
  const hasTrend = d.trend.some((x) => x.sessions > 0)
  return (
    <>
      <PageHeader title="Dashboard" subtitle="Live figures from the attendance database">
        <Link to="/attendance" className="btn btn-primary"><CheckSquare size={16} /> Start attendance</Link>
        <Link to="/students/new" className="btn"><GraduationCap size={16} /> Register student</Link>
        <Link to="/verify" className="btn"><ShieldCheck size={16} /> Test recognition</Link>
        <Link to="/reports" className="btn"><BarChart3 size={16} /> Reports</Link>
      </PageHeader>

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Stat label="Registered students" value={t.students} sub={`${t.enrolled} with a face profile`} icon={Users} />
        <Stat label="Departments / Classes" value={`${t.departments} / ${t.classes}`} sub={`${t.subjects} subjects`} icon={Building2} />
        <Stat label="Present today" value={td.present} sub={`${td.sessions} session(s) today`} icon={UserCheck} tone="ok" />
        <Stat label="Absent / not marked" value={td.absent} sub={td.percentage != null ? `${td.percentage}% attendance today` : 'No sessions held today'} icon={UserX} tone={td.absent ? 'bad' : undefined} />
      </div>

      <div className="grid g-main">
        <div className="stack">
          <div className="card">
            <div className="card-head"><h2>Attendance trend — last 14 days</h2><span className="muted small">% of expected students marked present</span></div>
            <div className="card-body" style={{ height: 270 }}>
              {hasTrend ? (
                <ResponsiveContainer>
                  <LineChart data={trend} margin={{ left: -18, right: 8, top: 6 }}>
                    <CartesianGrid stroke={cc.grid} vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: cc.tick }} tickLine={false} axisLine={false} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: cc.tick }} tickLine={false} axisLine={false} unit="%" />
                    <Tooltip {...tip} cursor={{ fill: cc.grid, opacity: .35 }} formatter={(v, n, p) => [v == null ? 'No session' : `${v}% (${p.payload.present}/${p.payload.expected})`, 'Attendance']} />
                    <Line type="monotone" dataKey="percentage" stroke={cc.line} strokeWidth={2.2} dot={{ r: 3 }} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              ) : <Empty title="No attendance sessions in the last 14 days" text="Run an attendance session to see the trend." icon={Percent} />}
            </div>
          </div>
          <div className="card">
            <div className="card-head"><h2>Class-wise attendance — last 30 days</h2></div>
            <div className="card-body" style={{ height: 260 }}>
              {d.classwise.length ? (
                <ResponsiveContainer>
                  <BarChart data={d.classwise} margin={{ left: -18, right: 8, top: 6 }}>
                    <CartesianGrid stroke={cc.grid} vertical={false} />
                    <XAxis dataKey="class" tick={{ fontSize: 11, fill: cc.tick }} tickLine={false} axisLine={false} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: cc.tick }} tickLine={false} axisLine={false} unit="%" />
                    <Tooltip {...tip} cursor={{ fill: cc.grid, opacity: .35 }} formatter={(v, n, p) => [`${v}% over ${p.payload.sessions} session(s), ${p.payload.students} students`, 'Attendance']} />
                    <Bar dataKey="percentage" fill={cc.bar} radius={[3, 3, 0, 0]} maxBarSize={44} />
                  </BarChart>
                </ResponsiveContainer>
              ) : <Empty title="No class data yet" text="Class-wise figures appear after attendance sessions are held." icon={Layers} />}
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-head"><h2>Active attendance session</h2></div>
            <div className="card-body">
              {d.active_session ? (
                <>
                  <div style={{ fontWeight: 600 }}>{d.active_session.subject}</div>
                  <div className="muted">{d.active_session.class} · {d.active_session.title}</div>
                  <div className="row-between" style={{ margin: '12px 0 6px' }}><span>{d.active_session.present} of {d.active_session.roster} present</span><Badge kind="ok">Active</Badge></div>
                  <div className="progress"><div style={{ width: `${d.active_session.roster ? (100 * d.active_session.present) / d.active_session.roster : 0}%` }} /></div>
                  <Link to="/attendance" className="btn btn-sm" style={{ marginTop: 12 }}>Open session</Link>
                </>
              ) : <Empty title="No active session" text="Start attendance from the Live Attendance page." icon={CheckSquare} />}
            </div>
          </div>
          <div className="card">
            <div className="card-head"><h2>System status</h2></div>
            <div className="card-body">
              <dl className="kv">
                <dt>Database</dt><dd><span className="dot dot-ok" /> {sys.mongo}</dd>
                <dt>Recognition</dt><dd><span className="dot dot-ok" /> Model loaded</dd>
                <dt>Face profiles</dt><dd>{sys.embeddings} embeddings · {t.enrolled} students</dd>
                <dt>Camera</dt><dd><span className={`dot ${sys.camera_streaming ? 'dot-ok' : ''}`} /> {sys.camera_streaming ? 'Streaming' : 'Idle'}</dd>
              </dl>
              {t.students > t.enrolled && <Banner kind="warn"><span>{t.students - t.enrolled} student(s) have no face profile yet. <Link to="/students?face=pending">View</Link></span></Banner>}
            </div>
          </div>
          <div className="card">
            <div className="card-head"><h2>Recent attendance activity</h2></div>
            <div className="card-body" style={{ paddingTop: 6, paddingBottom: 6 }}>
              {d.recent.length ? d.recent.map((r, i) => (
                <div className="list-item" key={i}>
                  <div><div style={{ fontWeight: 550 }}>{r.name}</div><div className="muted small">{r.roll_no}</div></div>
                  <div style={{ textAlign: 'right' }}><div className="small">{fmtTime(r.time)}</div><Badge kind={r.method === 'face' ? 'info' : 'warn'}>{r.method === 'face' ? <><ScanFace size={11} /> Face</> : 'Manual'}</Badge></div>
                </div>
              )) : <Empty title="No attendance recorded yet" icon={UserCheck} />}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
