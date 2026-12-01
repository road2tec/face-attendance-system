import { useState } from 'react'
import { ListChecks } from 'lucide-react'
import api, { errMsg } from '../../api'
import { Badge, Banner, Empty, PageHeader, Pager, Spinner, fmtTime, useLoad } from '../../ui'

export default function MyAttendance() {
  const [page, setPage] = useState(1)
  const { data, loading, error } = useLoad(async () => (await api.get('/student/records', { params: { page, page_size: 25 } })).data, [page])
  return (
    <>
      <PageHeader title="My Records" subtitle="Sessions where you were marked present" />
      <div className="card">
        {loading && !data ? <Spinner /> : error ? <div className="card-body"><Banner kind="error">{errMsg(error)}</Banner></div> : !data.items.length ? <Empty title="No attendance records yet" icon={ListChecks} /> : (
          <>
            <div className="table-wrap"><table><thead><tr><th>Date</th><th>Time</th><th>Subject</th><th>How</th></tr></thead>
              <tbody>{data.items.map((r) => <tr key={r.id}><td className="mono">{r.date}</td><td className="mono">{fmtTime(r.time)}</td><td style={{ fontWeight: 550 }}>{r.subject}</td>
                <td><Badge kind={r.method === 'face' ? 'info' : 'warn'}>{r.method === 'manual' ? 'Marked by teacher' : r.source === 'student' ? 'Self (face)' : 'Classroom camera'}</Badge></td></tr>)}</tbody></table></div>
            <Pager page={data.page} pageSize={data.page_size} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
    </>
  )
}
