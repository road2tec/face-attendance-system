# Themes, panels and UI system

## Three panels (role based)
| Panel | Who | Main screens |
|---|---|---|
| Administrator | `admin` | everything: users, departments/classes, subjects, thresholds & liveness, recognition performance, audit |
| Teacher | `teacher` | register students and **their faces**, live classroom attendance, self-marking code, manual correction, verification, history, reports |
| Student | `student` | own dashboard (overall + subject-wise %), **Mark Attendance** (self, face + liveness), own records, profile/password |

Flow: teacher registers student + face (consent first) → a student login is created (temporary password shown once; reset from the student profile) →
teacher starts a session and turns on **Student self-marking** (6-digit code shown on the teacher screen) → student signs in, enters the code, and is verified
1:1 against their own face with a liveness challenge → record saved once per session (unique index).
Student safeguards: code required (limits remote proxy marking), 5 wrong codes → 2-minute lock, a student's camera never shows other people's names,
students get HTTP 403 on every staff endpoint, a student cannot use a teacher's recognition session and vice versa.

## Theme engine
* `frontend/scripts/gen_themes.py` generates `src/themes.css` and `src/themeList.json` (swatches). Run `python scripts/gen_themes.py` after editing.
* Each `:root[data-theme="id"]` block holds RGB triplets: `--brand-50…950`, `--accent-50…950`, `--bg`, `--surface`, `--surface-2`, `--border-soft/--border/--border-strong`,
  `--text/--text-soft/--text-muted`, `--glow`, semantic `--ok-rgb/--warn-rgb/--bad-rgb/--info-rgb` (+`-bg-rgb`), `--primary`, `--heading`, sidebar gradient stops.
* `src/styles.css` only uses `rgb(var(--token) / alpha)` or the `--c-*` aliases, so adding a theme needs no component changes.
* `src/theme.jsx`: `ThemeProvider` (validates the stored id, sets `data-theme` synchronously, persists in `localStorage` inside try/catch),
  `ThemeSwitcher` (palette button + accessible popover, Escape / outside click / arrow keys, check on the active theme) and `useChartColors()` (concrete colours for SVG charts).
* `index.html` has a tiny inline script that applies the saved theme before first paint (no flash). Its allow-list must contain every theme id.

| id | Name | Brand | Accent | Mode |
|---|---|---|---|---|
| navy | Institutional Navy (default) | blue | cyan | light |
| emerald | Emerald Campus | green-teal | amber | light |
| indigo | Royal Indigo | indigo | magenta | light |
| crimson | Crimson Scholar | maroon | gold | light |
| midnight | Midnight | bright blue | teal | **dark** |

### Add a theme
1. Append a tuple to `THEMES` in `scripts/gen_themes.py` (id, label, brand hue/sat, accent hue/sat, neutral hue, dark?, glow rgb).
2. `python scripts/gen_themes.py`
3. Add the id to the allow-list in `index.html`.
4. `npm run build && npm test`.

## Motion
Fade-up hero, floating blobs, scan-line illustration, page fade between routes, scroll-reveal (IntersectionObserver **plus** scroll/hash/resize fallback), button press feedback.
All of it is disabled by `prefers-reduced-motion`.

## Verification scripts
* `npm test` — Vitest: theme provider/switcher (8 tests).
* `node scripts/shots.mjs <url> <outDir>` — Playwright + installed Chrome: 5 themes × 6 viewports (1920×1080, 1366×768, 1280×720, 768×1024, 390×844, 360×800),
  scrolls to fire reveals, flags horizontal overflow, hidden reveal elements, console errors, wrong `data-theme`; also checks persistence after reload and Escape-to-close.
* `backend/scripts/seed_demo.py` — fills a separate demo database for screenshots (run a second server with `MONGO_DB=face_attendance_demo`).
