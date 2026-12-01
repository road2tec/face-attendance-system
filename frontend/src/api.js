import axios from 'axios'

const api = axios.create({ baseURL: '/api', timeout: 30000 })

export const getToken = () => sessionStorage.getItem('token')
export const setToken = (t) => (t ? sessionStorage.setItem('token', t) : sessionStorage.removeItem('token'))

api.interceptors.request.use((cfg) => {
  const t = getToken()
  if (t) cfg.headers.Authorization = `Bearer ${t}`
  return cfg
})

api.interceptors.response.use(
  (r) => r,
  (err) => {
    if (err.response?.status === 401 && !err.config.url.includes('/auth/login')) {
      setToken(null)
      window.dispatchEvent(new Event('session-expired'))
    }
    return Promise.reject(err)
  },
)

/** Human readable message from an axios error (FastAPI detail string / validation list / object). */
export function errMsg(e, fallback = 'Something went wrong') {
  const d = e?.response?.data?.detail
  if (!e?.response) return e?.code === 'ECONNABORTED' ? 'Request timed out' : 'Cannot reach the server. Is the backend running?'
  if (typeof d === 'string') return d
  if (Array.isArray(d)) return d.map((x) => `${(x.loc || []).slice(1).join('.')}: ${x.msg}`).join('; ')
  if (d?.message) return d.message
  return fallback
}

/** Download a binary export with the auth header. */
export async function download(url, params) {
  const r = await api.get(url, { params, responseType: 'blob' })
  const cd = r.headers['content-disposition'] || ''
  const name = (/filename="?([^";]+)"?/.exec(cd) || [])[1] || 'report'
  const a = document.createElement('a')
  a.href = URL.createObjectURL(r.data)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

export default api
