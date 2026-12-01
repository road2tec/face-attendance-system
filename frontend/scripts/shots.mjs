// Visual + sanity check: screenshots in every theme and viewport, overflow and console-error detection.
// Usage: node scripts/shots.mjs <baseUrl> <outDir>   (env: ADMIN_EMAIL, ADMIN_PASSWORD; server must have demo data)
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'

const base = process.argv[2] || 'http://localhost:8011'
const out = process.argv[3] || 'shots'
fs.mkdirSync(out, { recursive: true })
const THEMES = ['navy', 'emerald', 'indigo', 'crimson', 'midnight']
const VIEWPORTS = [[1920, 1080], [1366, 768], [1280, 720], [768, 1024], [390, 844], [360, 800]]
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p))

const api = async (p, opts = {}) => (await fetch(`${base}/api${p}`, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } })).json()
const admin = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }) })
const H = { Authorization: `Bearer ${admin.token}` }
await api('/users', { method: 'POST', headers: H, body: JSON.stringify({ name: 'Demo Teacher', email: 'teacher@example.edu', role: 'teacher', password: 'Teacher@12345' }) })
const teacher = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email: 'teacher@example.edu', password: 'Teacher@12345' }) })
const students = (await api('/students?page_size=5', { headers: H })).items
const cred = await api(`/students/${students[0].id}/login`, { method: 'POST', headers: H })
const student = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email: cred.email, password: cred.password }) })

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const problems = []
let count = 0

async function shoot(theme, [w, h], name, route, token) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 })
  await ctx.addInitScript(([t, tok]) => { try { localStorage.setItem('fa.theme', t); if (tok) sessionStorage.setItem('token', tok) } catch (e) {} }, [theme, token])
  const page = await ctx.newPage()
  const errors = []
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|Failed to load resource.*(401|403)/.test(m.text() + m.location().url)) errors.push(m.text().slice(0, 160)) })
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message.slice(0, 160)))
  await page.goto(base + route, { waitUntil: 'networkidle' })
  await page.waitForTimeout(500)
  // scroll through the page so reveal animations fire, then back to top
  const total = await page.evaluate(() => document.documentElement.scrollHeight)
  for (let y = 0; y < total; y += Math.max(300, h * 0.6)) { await page.evaluate((yy) => window.scrollTo(0, yy), y); await page.waitForTimeout(60) }
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(250)
  const dataTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
  const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
  const hidden = await page.evaluate(() => document.querySelectorAll('.reveal:not(.in)').length)
  if (dataTheme !== theme) problems.push(`${name} ${theme} ${w}: data-theme=${dataTheme}`)
  if (overflow.sw > overflow.cw + 1) problems.push(`${name} ${theme} ${w}x${h}: horizontal overflow ${overflow.sw}>${overflow.cw}`)
  if (hidden) problems.push(`${name} ${theme} ${w}x${h}: ${hidden} reveal elements still hidden`)
  if (errors.length) problems.push(`${name} ${theme} ${w}x${h}: console errors ${JSON.stringify(errors)}`)
  await page.screenshot({ path: path.join(out, `${name}_${theme}_${w}x${h}.png`), fullPage: true })
  count++
  await ctx.close()
}

for (const theme of THEMES) {
  for (const vp of VIEWPORTS) {
    await shoot(theme, vp, 'landing', '/', null)
    await shoot(theme, vp, 'login', '/login', null)
    await shoot(theme, vp, 'dashboard', '/', admin.token)
    await shoot(theme, vp, 'students', '/students', admin.token)
  }
  await shoot(theme, [1366, 768], 'reports', '/reports', admin.token)
  await shoot(theme, [1366, 768], 'settings', '/settings', admin.token)
  await shoot(theme, [1366, 768], 'teacher', '/', teacher.token)
  await shoot(theme, [1366, 768], 'student', '/', student.token)
  await shoot(theme, [390, 844], 'student', '/', student.token)
  await shoot(theme, [1366, 768], 'markatt', '/mark', student.token)
}

// persistence after reload + switcher interaction
{
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } })
  const page = await ctx.newPage()
  await page.goto(base + '/', { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: /change colour theme/i }).click()
  await page.getByRole('menuitemradio', { name: /crimson/i }).click()
  const a = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
  await page.reload({ waitUntil: 'networkidle' })
  const b = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
  console.log('switcher click ->', a, '| after reload ->', b)
  if (a !== 'crimson' || b !== 'crimson') problems.push('theme did not persist across reload')
  await page.getByRole('button', { name: /change colour theme/i }).click()
  await page.keyboard.press('Escape')
  console.log('menu closed by Escape:', (await page.getByRole('menu').count()) === 0)
  await ctx.close()
}
await browser.close()
console.log(`${count} screenshots written to ${out}`)
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'No overflow / console / theme problems detected')
