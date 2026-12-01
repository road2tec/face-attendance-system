import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Camera, ClipboardCheck, Database, Eye, FileBarChart, Fingerprint, GraduationCap, KeyRound, Lock, ScanFace, ShieldAlert, ShieldCheck, UserCog, Users, UserRoundCheck } from 'lucide-react'
import { ThemeSwitcher } from '../theme'

/** Reveal-on-scroll: IntersectionObserver plus a scroll/hash fallback so fast scrolling or anchor jumps never leave content hidden. */
function useReveal() {
  useEffect(() => {
    const els = () => [...document.querySelectorAll('.reveal:not(.in)')]
    const sweep = () => els().forEach((el) => { if (el.getBoundingClientRect().top < window.innerHeight * 1.05) el.classList.add('in') })
    let io
    if ('IntersectionObserver' in window) {
      io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } }), { threshold: 0.08 })
      els().forEach((el) => io.observe(el))
    }
    sweep()
    window.addEventListener('scroll', sweep, { passive: true })
    window.addEventListener('hashchange', sweep)
    window.addEventListener('resize', sweep)
    const t = setTimeout(sweep, 400)
    return () => { io?.disconnect(); window.removeEventListener('scroll', sweep); window.removeEventListener('hashchange', sweep); window.removeEventListener('resize', sweep); clearTimeout(t) }
  }, [])
}

function HeroArt() {
  return (
    <svg className="hero-art" viewBox="0 0 440 400" role="img" aria-label="Illustration of a face being scanned and matched" fill="none">
      <defs>
        <linearGradient id="hg1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="rgb(255 255 255 / .22)" /><stop offset="1" stopColor="rgb(255 255 255 / .06)" /></linearGradient>
        <linearGradient id="hg2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopOpacity="0" style={{ stopColor: 'rgb(var(--accent-300))' }} /><stop offset=".5" stopOpacity=".85" style={{ stopColor: 'rgb(var(--accent-300))' }} /><stop offset="1" stopOpacity="0" style={{ stopColor: 'rgb(var(--accent-300))' }} /></linearGradient>
        <clipPath id="faceclip"><rect x="120" y="70" width="200" height="250" rx="28" /></clipPath>
      </defs>
      <rect x="60" y="40" width="320" height="320" rx="34" fill="url(#hg1)" stroke="rgb(255 255 255 / .28)" />
      <circle className="ring-dash" cx="220" cy="195" r="150" stroke="rgb(255 255 255 / .35)" strokeWidth="1.5" />
      <g clipPath="url(#faceclip)">
        <rect x="120" y="70" width="200" height="250" fill="rgb(255 255 255 / .07)" />
        <ellipse cx="220" cy="170" rx="58" ry="72" stroke="rgb(255 255 255 / .85)" strokeWidth="2.5" />
        <path d="M110 330c8-62 54-88 110-88s102 26 110 88" stroke="rgb(255 255 255 / .6)" strokeWidth="2.5" />
        <g style={{ fill: 'rgb(var(--accent-200))' }} >
          <circle cx="198" cy="156" r="4" /><circle cx="242" cy="156" r="4" /><circle cx="220" cy="184" r="3.5" /><circle cx="203" cy="210" r="3.5" /><circle cx="237" cy="210" r="3.5" />
        </g>
        <path d="M198 156L242 156L220 184L203 210L237 210L220 184" strokeWidth="1" style={{ stroke: 'rgb(var(--accent-200) / .7)' }} />
        <rect className="scan-line" x="120" y="82" width="200" height="34" fill="url(#hg2)" />
      </g>
      <g strokeWidth="3.2" strokeLinecap="round" style={{ stroke: 'rgb(var(--accent-200))' }}>
        <path d="M120 100V82a12 12 0 0 1 12-12h18" /><path d="M290 70h18a12 12 0 0 1 12 12v18" /><path d="M320 290v18a12 12 0 0 1-12 12h-18" /><path d="M150 320h-18a12 12 0 0 1-12-12v-18" />
      </g>
      <g className="pop-tag">
        <rect x="258" y="40" width="150" height="40" rx="20" fill="rgb(255 255 255 / .94)" />
        <circle cx="280" cy="60" r="9" fill="rgb(22 163 74)" /><path d="M275.5 60l3.2 3.2 6-6.4" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <text x="297" y="64.5" fontSize="12.5" fontWeight="650" fill="#13243b" fontFamily="Inter, sans-serif">Identity matched</text>
      </g>
      <g className="pop-tag" style={{ animationDelay: '-2.4s' }}>
        <rect x="32" y="300" width="170" height="40" rx="20" fill="rgb(255 255 255 / .94)" />
        <circle cx="54" cy="320" r="9" style={{ fill: 'rgb(var(--accent-600))' }} /><circle cx="54" cy="320" r="3.4" fill="#fff" />
        <text x="71" y="324.5" fontSize="12.5" fontWeight="650" fill="#13243b" fontFamily="Inter, sans-serif">Liveness challenge</text>
      </g>
    </svg>
  )
}

const FEATURES = [
  [ScanFace, 'FaceNet recognition', 'MTCNN detection, landmark alignment and a pretrained InceptionResnetV1 (VGGFace2) produce 512-d embeddings matched by cosine similarity.'],
  [ShieldCheck, 'Open-set rejection', 'Unknown people stay unknown. Ambiguous or low-similarity faces are rejected instead of being forced onto a student.'],
  [Eye, 'Liveness challenges', 'Randomised blink and head-turn challenges with a 3D parallax check reduce photo and screen spoofing.'],
  [Camera, 'Any webcam', 'Detects built-in and USB cameras, handles disconnects and releases the camera when you leave a page.'],
  [FileBarChart, 'Reports that match records', 'Daily, weekly, monthly, class, subject and student reports exported to PDF, Excel and CSV straight from the database.'],
  [Lock, 'Private by design', 'Face embeddings are encrypted at rest, never exposed by the API and never sent to outside services.'],
]
const STEPS = [
  ['Register', 'A teacher captures guided face samples with the student’s consent.'],
  ['Open session', 'The teacher starts a class session and may open it for self-marking with a session code.'],
  ['Verify', 'Identity is matched, then a random liveness challenge is completed.'],
  ['Recorded', 'Attendance is stored once per student per session and appears in reports.'],
]
const PANELS = [
  [UserCog, 'Administrator', 'Manages users, departments, classes, subjects, thresholds and audits every sensitive action.'],
  [GraduationCap, 'Teacher', 'Registers student faces, runs live attendance, corrects records with a reason and exports reports.'],
  [UserRoundCheck, 'Student', 'Marks their own attendance with face verification and follows their attendance by subject.'],
]

export default function Landing() {
  useReveal()
  return (
    <div className="pub">
      <header className="pub-nav">
        <div className="brand" style={{ padding: 0, border: 0 }}><div className="brand-mark">FA</div><div><div className="brand-name">Face Recognition Attendance</div></div></div>
        <nav className="links" aria-label="Sections"><a href="#features">Features</a><a href="#how">How it works</a><a href="#roles">Panels</a><a href="#security">Security</a></nav>
        <ThemeSwitcher variant="public" />
        <Link to="/login" className="btn btn-sm btn-light">Sign in</Link>
      </header>

      <section className="hero">
        <div className="blob b1" /><div className="blob b2" /><div className="blob b3" />
        <div className="hero-grid">
          <div>
            <span className="glass-badge fade-up"><Fingerprint size={15} /> Webcam attendance with liveness checks</span>
            <h1 className="fade-up d1">Attendance that <span>recognises students</span>, not their clothes.</h1>
            <p className="lead fade-up d2">Register a face once. Attendance is verified from facial features only, so a new outfit, hairstyle or background never needs re-registration, and unknown faces are never forced onto a student.</p>
            <div className="cta-row fade-up d3">
              <Link to="/login" className="btn btn-lg btn-light">Sign in <ArrowRight size={17} /></Link>
              <a href="#how" className="btn btn-lg btn-glass">See how it works</a>
            </div>
          </div>
          <div className="fade-up d2"><HeroArt /></div>
        </div>
      </section>

      <section className="section" id="features">
        <div className="section-head reveal"><span className="eyebrow">Features</span><h2>Built around accuracy and honesty</h2><p className="muted">Recognition quality comes first: the system measures itself and refuses to guess.</p></div>
        <div className="grid g3">
          {FEATURES.map(([I, t, d], i) => (
            <div key={t} className={`feature-card reveal d${i % 3}`}><div className="tile"><I size={21} /></div><h3>{t}</h3><p>{d}</p></div>
          ))}
        </div>
      </section>

      <section className="section alt" id="how">
        <div className="section-head reveal"><span className="eyebrow">How it works</span><h2>From registration to report in four steps</h2></div>
        <div className="timeline">
          {STEPS.map(([t, d], i) => (<div key={t} className={`t-step reveal d${i % 3}`}><div className="t-num">{i + 1}</div><h3>{t}</h3><p>{d}</p></div>))}
        </div>
      </section>

      <section className="section" id="roles">
        <div className="section-head reveal"><span className="eyebrow">Three panels</span><h2>One system, a panel for every role</h2></div>
        <div className="grid g3">
          {PANELS.map(([I, t, d], i) => (<div key={t} className={`benefit reveal d${i}`}><div className="tile"><I size={20} /></div><div><h3>{t}</h3><p>{d}</p></div></div>))}
        </div>
        <div className="grid g3" style={{ marginTop: 16 }}>
          <div className="benefit reveal"><div className="tile"><ClipboardCheck size={20} /></div><div><h3>No duplicate attendance</h3><p>A unique database index allows one record per student per session.</p></div></div>
          <div className="benefit reveal d1"><div className="tile"><Database size={20} /></div><div><h3>Permanent records</h3><p>Face profiles and attendance live in MongoDB and survive restarts.</p></div></div>
          <div className="benefit reveal d2"><div className="tile"><Users size={20} /></div><div><h3>Manual alternative</h3><p>Students without consent or camera access are marked manually with an audited reason.</p></div></div>
        </div>
      </section>

      <section className="section alt" id="security">
        <div className="section-head reveal"><span className="eyebrow">Security &amp; limitations</span><h2>What it protects, and what it can’t</h2></div>
        <div className="grid g2">
          <div className="benefit reveal"><div className="tile"><KeyRound size={20} /></div><div><h3>Protected by default</h3><p>Hashed passwords, role-based access, audit log, consent management, encrypted embeddings and secure profile deletion.</p></div></div>
          <div className="warn-box reveal d1"><ShieldAlert size={22} style={{ flex: 'none' }} /><div><h3 style={{ color: 'inherit' }}>Webcam liveness is a deterrent</h3><p>A high-quality replayed video, a 3D mask or a deepfake can still defeat any webcam-only check. Self-marking therefore needs a session code from the teacher, and failures go to manual review, never to automatic absence.</p></div></div>
        </div>
      </section>

      <div className="cta-banner reveal" style={{ marginTop: 56 }}>
        <h2>Ready to take attendance?</h2><p>Sign in with the account issued by your institution’s administrator.</p>
        <Link to="/login" className="btn btn-lg btn-light">Sign in <ArrowRight size={17} /></Link>
      </div>

      <footer className="pub-foot">
        <div className="foot-grid">
          <div><div className="brand" style={{ padding: 0, border: 0, marginBottom: 10 }}><div className="brand-mark">FA</div><div className="brand-name">Face Recognition Attendance</div></div>
            <p style={{ lineHeight: 1.6, maxWidth: 320 }}>A final-year engineering project. Runs entirely on the institution’s own computer; no face data leaves it.</p></div>
          <div><h4>Product</h4><a href="#features">Features</a><a href="#how">How it works</a><a href="#roles">Panels</a></div>
          <div><h4>Trust</h4><a href="#security">Security</a><a href="#security">Limitations</a></div>
          <div><h4>Stack</h4><span style={{ display: 'block', padding: '3px 0' }}>React · FastAPI</span><span style={{ display: 'block', padding: '3px 0' }}>MongoDB · OpenCV</span><span style={{ display: 'block', padding: '3px 0' }}>MTCNN · FaceNet</span></div>
        </div>
        <div className="foot-bottom"><span>© Automated Face Recognition Attendance System</span><span>Face recognition runs locally on CPU</span></div>
      </footer>
    </div>
  )
}
