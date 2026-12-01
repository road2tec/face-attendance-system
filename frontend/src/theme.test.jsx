import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_THEME, STORAGE_KEY, THEMES, ThemeProvider, ThemeSwitcher, readStoredTheme, useTheme } from './theme'

const wrap = () => render(<ThemeProvider><ThemeSwitcher /><Probe /></ThemeProvider>)
function Probe() { const { theme } = useTheme(); return <span data-testid="current">{theme}</span> }

describe('theme provider', () => {
  it('ships exactly five themes, one of them dark', () => {
    expect(THEMES.map((t) => t.id)).toEqual(['navy', 'emerald', 'indigo', 'crimson', 'midnight'])
    expect(THEMES.filter((t) => t.dark)).toHaveLength(1)
  })

  it('applies the default theme to <html> on mount', () => {
    wrap()
    expect(document.documentElement.getAttribute('data-theme')).toBe(DEFAULT_THEME)
  })

  it('applies data-theme synchronously and persists the choice', async () => {
    wrap()
    await userEvent.click(screen.getByRole('button', { name: /change colour theme/i }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: /midnight/i }))
    expect(document.documentElement.getAttribute('data-theme')).toBe('midnight')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('midnight')
    expect(screen.getByTestId('current')).toHaveTextContent('midnight')
  })

  it('restores a valid stored theme', () => {
    localStorage.setItem(STORAGE_KEY, 'crimson')
    wrap()
    expect(document.documentElement.getAttribute('data-theme')).toBe('crimson')
  })

  it('rejects an unknown stored value and falls back to the default', () => {
    localStorage.setItem(STORAGE_KEY, '"><script>alert(1)</script>')
    expect(readStoredTheme()).toBe(DEFAULT_THEME)
    wrap()
    expect(document.documentElement.getAttribute('data-theme')).toBe(DEFAULT_THEME)
  })

  it('still works when localStorage throws', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    wrap()
    await userEvent.click(screen.getByRole('button', { name: /change colour theme/i }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: /emerald/i }))
    expect(document.documentElement.getAttribute('data-theme')).toBe('emerald')
    get.mockRestore(); set.mockRestore()
  })
})

describe('theme switcher', () => {
  it('lists five options, marks the active one and closes on Escape', async () => {
    wrap()
    await userEvent.click(screen.getByRole('button', { name: /change colour theme/i }))
    const items = screen.getAllByRole('menuitemradio')
    expect(items).toHaveLength(5)
    expect(items.filter((i) => i.getAttribute('aria-checked') === 'true')).toHaveLength(1)
    expect(screen.getByRole('menuitemradio', { name: /institutional navy/i })).toHaveAttribute('aria-checked', 'true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('closes on outside click', async () => {
    wrap()
    await userEvent.click(screen.getByRole('button', { name: /change colour theme/i }))
    expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })
})
