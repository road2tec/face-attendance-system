import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Info, X, XCircle, Inbox } from 'lucide-react'

/* ---------- toasts ---------- */
const ToastCtx = createContext(null)
export const useToast = () => useContext(ToastCtx)

export function ToastProvider({ children }) {
  const [items, setItems] = useState([])
  const push = useCallback((kind, text) => {
    const id = Math.random().toString(36).slice(2)
    setItems((s) => [...s, { id, kind, text }])
    setTimeout(() => setItems((s) => s.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 4000)
  }, [])
  const api = useRef({}).current
  api.success = (t) => push('success', t)
  api.error = (t) => push('error', t)
  api.info = (t) => push('info', t)
  const icons = { success: CheckCircle2, error: XCircle, info: Info }
  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => {
          const I = icons[t.kind]
          return (
            <div key={t.id} className={`toast toast-${t.kind}`}>
              <I size={18} /> <span>{t.text}</span>
              <button className="icon-btn" onClick={() => setItems((s) => s.filter((x) => x.id !== t.id))} aria-label="Dismiss"><X size={14} /></button>
            </div>
          )
        })}
      </div>
    </ToastCtx.Provider>
  )
}

/* ---------- confirm dialog ---------- */
const ConfirmCtx = createContext(null)
export const useConfirm = () => useContext(ConfirmCtx)

export function ConfirmProvider({ children }) {
  const [st, setSt] = useState(null)
  const [text, setText] = useState('')
  const confirm = useCallback((opts) => new Promise((resolve) => { setText(''); setSt({ ...opts, resolve }) }), [])
  const close = (v) => { st.resolve(v); setSt(null) }
  const needReason = st?.reason && text.trim().length < 5
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      {st && (
        <div className="modal-back" onMouseDown={() => close(null)}>
          <div className="modal modal-sm" onMouseDown={(e) => e.stopPropagation()} role="alertdialog" aria-modal="true">
            <div className="modal-head">
              <h3>{st.title}</h3>
            </div>
            <div className="modal-body">
              <p className="muted">{st.message}</p>
              {st.reason && (
                <div className="field" style={{ marginTop: 12 }}>
                  <label>Reason (required, recorded in the audit log)</label>
                  <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
                </div>
              )}
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => close(null)}>Cancel</button>
              <button className={`btn ${st.danger ? 'btn-danger' : 'btn-primary'}`} disabled={needReason} onClick={() => close(st.reason ? text.trim() : true)}>
                {st.confirmText || 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmCtx.Provider>
  )
}

/* ---------- small components ---------- */
export function Modal({ title, onClose, children, footer, wide }) {
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  return (
    <div className="modal-back" onMouseDown={onClose}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-head"><h3>{title}</h3><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

export const Spinner = ({ label }) => <div className="spinner-wrap"><span className="spinner" />{label && <span>{label}</span>}</div>

export const Empty = ({ title, text, icon: I = Inbox, children }) => (
  <div className="empty"><I size={34} strokeWidth={1.4} /><div className="empty-title">{title}</div>{text && <div className="muted">{text}</div>}{children}</div>
)

export const PageHeader = ({ title, subtitle, children }) => (
  <div className="page-head"><div><h1>{title}</h1>{subtitle && <p className="muted">{subtitle}</p>}</div><div className="page-actions">{children}</div></div>
)

export const Badge = ({ kind = 'neutral', children }) => <span className={`badge badge-${kind}`}>{children}</span>

export const Stat = ({ label, value, sub, icon: I, tone }) => (
  <div className={`stat ${tone ? `stat-${tone}` : ''}`}>
    <div className="stat-top"><span className="stat-label">{label}</span>{I && <I size={18} />}</div>
    <div className="stat-value">{value}</div>
    {sub && <div className="stat-sub">{sub}</div>}
  </div>
)

export const Field = ({ label, hint, error, children }) => (
  <div className="field"><label>{label}</label>{children}{hint && <div className="hint">{hint}</div>}{error && <div className="field-error">{error}</div>}</div>
)

export function Banner({ kind = 'info', children }) {
  const I = kind === 'error' ? XCircle : kind === 'warn' ? AlertTriangle : kind === 'success' ? CheckCircle2 : Info
  return <div className={`banner banner-${kind}`}><I size={18} /><div>{children}</div></div>
}

export function Pager({ page, pageSize, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  return (
    <div className="pager">
      <span className="muted">{total ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}` : '0 records'}</span>
      <div>
        <button className="btn btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        <span className="pager-n">{page} / {pages}</span>
        <button className="btn btn-sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </div>
  )
}

export const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—')
export const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString([], { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
export const daysAgo = (n) => { const d = new Date(Date.now() - n * 864e5); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }

/** Load data on mount / when deps change with loading + error state. */
export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ data: null, loading: true, error: null })
  const run = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }))
    try { setState({ data: await fn(), loading: false, error: null }) } catch (e) { setState({ data: null, loading: false, error: e }) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => { run() }, [run])
  return { ...state, reload: run }
}

export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}
