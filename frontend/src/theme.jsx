import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Palette } from 'lucide-react'
import THEME_LIST from './themeList.json'

export const THEMES = THEME_LIST
export const DEFAULT_THEME = 'navy'
export const STORAGE_KEY = 'fa.theme'

const isValid = (v) => THEMES.some((t) => t.id === v)

/** Stored value is untrusted: only a known theme id is accepted, anything else falls back to the default. */
export function readStoredTheme() {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return isValid(v) ? v : DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
  }
}

export function applyTheme(id) {
  document.documentElement.setAttribute('data-theme', id) // synchronous: no flash while React re-renders
}

const ThemeCtx = createContext({ theme: DEFAULT_THEME, setTheme: () => {}, isDark: false })
export const useTheme = () => useContext(ThemeCtx)

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(() => {
    const t = readStoredTheme()
    applyTheme(t)
    return t
  })
  const setTheme = useCallback((id) => {
    if (!isValid(id)) return
    applyTheme(id)
    setThemeState(id)
    try { localStorage.setItem(STORAGE_KEY, id) } catch { /* private mode / blocked storage: theme still applies for this session */ }
  }, [])
  const value = useMemo(() => ({ theme, setTheme, isDark: !!THEMES.find((t) => t.id === theme)?.dark }), [theme, setTheme])
  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>
}

/** Palette button + popover. Keyboard: Enter/Space opens, arrows move, Escape closes and returns focus. */
export function ThemeSwitcher({ variant = 'app' }) {
  const { theme, setTheme } = useTheme()
  const [open, setOpen] = useState(false)
  const wrap = useRef(null)
  const btn = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => { if (wrap.current && !wrap.current.contains(e.target)) setOpen(false) }
    const onKey = (e) => {
      if (e.key === 'Escape') { setOpen(false); btn.current?.focus() }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = [...wrap.current.querySelectorAll('[role=menuitemradio]')]
        const i = items.indexOf(document.activeElement)
        const n = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length
        items[n]?.focus()
        e.preventDefault()
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    wrap.current.querySelector('[aria-checked=true]')?.focus()
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  return (
    <div className="theme-wrap" ref={wrap}>
      <button ref={btn} type="button" className={variant === 'public' ? 'btn btn-sm pub-btn' : 'btn btn-sm'} aria-haspopup="menu" aria-expanded={open}
        aria-label="Change colour theme" title="Change colour theme" onClick={() => setOpen((o) => !o)}>
        <Palette size={15} /> <span className="hide-sm">Theme</span>
      </button>
      {open && (
        <div className="theme-pop" role="menu" aria-label="Colour themes">
          <div className="theme-pop-title">Colour theme</div>
          {THEMES.map((t) => (
            <button key={t.id} type="button" role="menuitemradio" aria-checked={t.id === theme} className="theme-opt" onClick={() => { setTheme(t.id); setOpen(false); btn.current?.focus() }}>
              <span className="swatches" aria-hidden="true">{t.swatches.map((c, i) => <span key={i} className="swatch" style={{ background: c }} />)}</span>
              <span className="grow">{t.label}{t.dark ? ' (dark)' : ''}</span>
              {t.id === theme && <Check size={16} />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const triplet = (cs, name) => `rgb(${cs.getPropertyValue(name).trim().replace(/\s+/g, ' ')})`

/** SVG attributes cannot resolve CSS variables reliably, so charts get concrete colours for the active theme. */
export function useChartColors() {
  const { theme } = useTheme()
  const [colors, setColors] = useState(null)
  useEffect(() => {
    const cs = getComputedStyle(document.documentElement)
    setColors({
      grid: triplet(cs, '--border'), tick: triplet(cs, '--text-muted'), line: triplet(cs, '--accent-500'), bar: triplet(cs, '--brand-500'),
      text: triplet(cs, '--text'), tipBg: triplet(cs, '--surface'), tipBorder: triplet(cs, '--border-strong'),
    })
  }, [theme])
  return colors || { grid: '#ddd', tick: '#666', line: '#1f9dbd', bar: '#2a69b2', text: '#111', tipBg: '#fff', tipBorder: '#ccc' }
}
