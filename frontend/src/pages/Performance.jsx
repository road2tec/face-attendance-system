import { Banner, Badge, Empty, PageHeader, Spinner, Stat, fmtDateTime, useConfirm, useLoad, useToast } from '../ui'
import api, { errMsg } from '../api'
import { Gauge } from 'lucide-react'

export default function Performance() {
  const toast = useToast()
  const confirm = useConfirm()
  const { data: p, reload, loading } = useLoad(async () => (await api.get('/performance')).data)
  if (loading && !p) return <Spinner />
  const mark = async (name, status) => {
    const notes = await confirm({ title: `Record "${name}" as ${status}`, message: 'Describe what you tested (people, lighting, camera) so the result can be traced.', reason: true, confirmText: `Mark ${status}` })
    if (!notes) return
    try { await api.put('/performance/manual-tests', { name, status, notes }); reload() } catch (e) { toast.error(errMsg(e)) }
  }
  const r = p.runtime, sep = p.enrolment_separation
  const pending = p.manual_tests.filter((t) => t.status === 'pending').length
  return (
    <>
      <PageHeader title="Recognition Performance" subtitle="Measured values only — nothing on this page is estimated or fabricated" />
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Stat label="Processing FPS" value={r.processing_fps ?? '—'} sub={r.frames ? `${r.frames} frames since server start` : 'Run live recognition to measure'} icon={Gauge} />
        <Stat label="Avg frame time" value={r.avg_frame_ms != null ? `${r.avg_frame_ms} ms` : '—'} sub={r.avg_detect_ms != null ? `detect ${r.avg_detect_ms} · embed ${r.avg_embed_ms} ms` : ''} />
        <Stat label="Registered students" value={p.registered_students} sub={`${p.embeddings} embeddings · ${p.device.toUpperCase()}`} />
        <Stat label="Operating threshold" value={p.config.similarity_threshold} sub={`ambiguity margin ${p.config.ambiguity_margin}`} />
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><h2>Evaluation runs (separate enrolment / validation / test images)</h2><span className="muted small">scripts/evaluate.py</span></div>
        {p.evaluations.length ? <div className="table-wrap"><table>
          <thead><tr><th>Run</th><th>When</th><th className="num">Test (G / I)</th><th className="num">Threshold</th><th className="num">Accuracy</th><th className="num">Precision</th><th className="num">Recall</th><th className="num">F1</th><th className="num">FAR</th><th className="num">FRR</th><th className="num">ms/img</th></tr></thead>
          <tbody>{p.evaluations.map((e) => <tr key={e.id}><td style={{ fontWeight: 550, maxWidth: 260 }}>{e.name}<div className="muted small">{e.threshold_source}</div></td><td className="mono">{fmtDateTime(e.at)}</td>
            <td className="num">{e.test_genuine} / {e.test_impostor}</td><td className="num">{e.threshold}</td><td className="num">{(e.accuracy * 100).toFixed(2)}%</td><td className="num">{(e.precision * 100).toFixed(2)}%</td>
            <td className="num">{(e.recall * 100).toFixed(2)}%</td><td className="num">{(e.f1 * 100).toFixed(2)}%</td><td className="num">{(e.far * 100).toFixed(3)}%</td><td className="num">{(e.frr * 100).toFixed(2)}%</td><td className="num">{e.avg_ms_per_image ?? '—'}</td></tr>)}</tbody></table></div>
          : <Empty title="No evaluation has been run yet" text="Run scripts/evaluate.py on a labelled photo set (see README). Results will appear here." icon={Gauge} />}
      </div>

      <div className="grid g2">
        <div className="card">
          <div className="card-head"><h2>Registered-face separability</h2></div>
          <div className="card-body">
            {sep ? <>
              <dl className="kv" style={{ marginBottom: 12 }}><dt>Genuine pairs</dt><dd>{sep.genuine_pairs} · mean {sep.genuine_mean}, min {sep.genuine_min}</dd><dt>Impostor pairs</dt><dd>{sep.impostor_pairs} · mean {sep.impostor_mean}, max {sep.impostor_max}</dd></dl>
              <div className="table-wrap"><table><thead><tr><th>Threshold</th><th className="num">FAR</th><th className="num">FRR</th></tr></thead>
                <tbody>{sep.thresholds.filter((_, i) => i % 1 === 0).map((t) => <tr key={t.threshold} style={Math.abs(t.threshold - p.config.similarity_threshold) < 0.026 ? { background: 'var(--accent-50)' } : null}><td className="mono">{t.threshold}</td><td className="num">{(t.far * 100).toFixed(3)}%</td><td className="num">{(t.frr * 100).toFixed(2)}%</td></tr>)}</tbody></table></div>
              <p className="muted small" style={{ marginTop: 8 }}>{sep.note}</p></>
              : <Empty title="Not enough data" text="Register at least two students with faces to compute separation statistics." />}
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h2>Hardware tests with the webcam</h2><Badge kind={pending ? 'warn' : 'ok'}>{pending} pending</Badge></div>
          <div className="card-body" style={{ paddingTop: 6 }}>
            <Banner kind="info">These need a real person and camera. They remain <b>pending</b> until you perform them and record the outcome.</Banner>
            {p.manual_tests.map((t) => (
              <div className="list-item" key={t.name}>
                <div><div style={{ fontWeight: 550 }}>{t.name}</div>{t.notes && <div className="muted small">{t.notes}</div>}</div>
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  <Badge kind={t.status === 'passed' ? 'ok' : t.status === 'failed' ? 'bad' : 'warn'}>{t.status}</Badge>
                  <button className="btn btn-sm" onClick={() => mark(t.name, 'passed')}>Pass</button>
                  <button className="btn btn-sm" onClick={() => mark(t.name, 'failed')}>Fail</button>
                </div>
              </div>))}
          </div>
        </div>
      </div>
    </>
  )
}
