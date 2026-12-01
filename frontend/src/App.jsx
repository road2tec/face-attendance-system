import { useEffect, useState } from 'react'
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { Activity, BarChart3, Building2, Camera, CheckSquare, Gauge, History, LayoutDashboard, LogOut, Menu, ScanFace, Settings, ShieldCheck, UserCircle, UserCog, UserPlus, Users, BookOpen, ListChecks } from 'lucide-react'
import { AuthProvider, useAuth } from './auth'
import { ConfirmProvider, Spinner, ToastProvider } from './ui'
import { ThemeProvider, ThemeSwitcher } from './theme'
import api from './api'
import Landing from './pages/Landing'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import StudentRegistration from './pages/StudentRegistration'
import Students from './pages/Students'
import StudentProfile from './pages/StudentProfile'
import FaceRegistration from './pages/FaceRegistration'
import Verify from './pages/Verify'
import LiveAttendance from './pages/LiveAttendance'
import AttendanceHistory from './pages/AttendanceHistory'
import Organisation from './pages/Organisation'
import Subjects from './pages/Subjects'
import Reports from './pages/Reports'
import Performance from './pages/Performance'
import CameraSettings from './pages/CameraSettings'
import SystemSettings from './pages/SystemSettings'
import Profile from './pages/Profile'
import UsersPage from './pages/Users'
import StudentHome from './pages/student/StudentHome'
import MarkAttendance from './pages/student/MarkAttendance'
import MyAttendance from './pages/student/MyAttendance'

const STUDENTS = ['Students', [['/students/new', 'Student Registration', UserPlus], ['/students', 'Student Management', Users], ['/face-registration', 'Face Registration', ScanFace]]]
const ATTEND = ['Attendance', [['/attendance', 'Live Attendance', CheckSquare], ['/verify', 'Face Verification', ShieldCheck], ['/history', 'Attendance History', History], ['/reports', 'Reports', BarChart3]]]
const NAVS = {
  admin: [['Overview', [['/', 'Dashboard', LayoutDashboard]]], STUDENTS, ATTEND,
    ['Academics', [['/organisation', 'Departments & Classes', Building2], ['/subjects', 'Subjects', BookOpen]]],
    ['Administration', [['/users', 'User Management', UserCog], ['/performance', 'Recognition Performance', Gauge], ['/camera', 'Camera Settings', Camera], ['/settings', 'System Settings', Settings]]],
    ['Account', [['/profile', 'My Profile', UserCircle]]]],
  teacher: [['Overview', [['/', 'Dashboard', LayoutDashboard]]], STUDENTS, ATTEND,
    ['Academics', [['/subjects', 'Subjects', BookOpen]]],
    ['Tools', [['/camera', 'Camera Settings', Camera]]], ['Account', [['/profile', 'My Profile', UserCircle]]]],
  student: [['My attendance', [['/', 'Dashboard', LayoutDashboard], ['/mark', 'Mark Attendance', ScanFace], ['/records', 'My Records', ListChecks]]],
    ['Account', [['/profile', 'My Profile', UserCircle]]]],
}

function Shell() {
  const { user, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const [inst, setInst] = useState(null)
  const loc = useLocation()
  useEffect(() => setOpen(false), [loc.pathname])
  useEffect(() => { if (user.role !== 'student') api.get('/settings').then((r) => setInst(r.data.institution)).catch(() => {}) }, [user.role])
  const initials = (user?.name || '?').split(' ').map((s) => s[0]).slice(0, 2).join('').toUpperCase()
  return (
    <div className="app">
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-mark">{inst?.logo_text || 'FA'}</div>
          <div><div className="brand-name">{inst?.name || 'Attendance System'}</div><div className="brand-sub">{{ admin: 'Administrator panel', teacher: 'Teacher panel', student: 'Student panel' }[user.role]}</div></div>
        </div>
        <nav className="nav">
          {NAVS[user.role].map(([group, items]) => (
            <div key={group}>
              <div className="nav-group">{group}</div>
              {items.map(([to, label, Icon]) => (
                <NavLink key={to} to={to} end={to === '/' || to === '/students'} className={({ isActive }) => (isActive ? 'active' : '')}>
                  <Icon size={17} /> {label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="avatar">{initials}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ color: '#fff', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{user?.name}</div>
            <div style={{ textTransform: 'capitalize', color: 'rgb(255 255 255 / .55)' }}>{user?.role}</div>
          </div>
          <button className="icon-btn" style={{ color: 'rgb(255 255 255 / .7)' }} title="Sign out" aria-label="Sign out" onClick={logout}><LogOut size={17} /></button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setOpen(!open)} aria-label="Menu"><Menu size={20} /></button>
          <span className="role-chip">{user.role}</span>
          <div className="grow" />
          <span className="muted small row hide-sm"><Activity size={14} /> {new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span>
          <ThemeSwitcher />
        </header>
        <main className="content" key={loc.pathname}><Outlet /></main>
      </div>
    </div>
  )
}

function Routing() {
  const { user, ready } = useAuth()
  if (!ready) return <Spinner label="Loading…" />
  if (!user) {
    return (
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    )
  }
  if (user.role === 'student') {
    return (
      <Routes>
        <Route element={<Shell />}>
          <Route path="/" element={<StudentHome />} />
          <Route path="/mark" element={<MarkAttendance />} />
          <Route path="/records" element={<MyAttendance />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    )
  }
  const admin = user.role === 'admin'
  return (
    <Routes>
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route element={<Shell />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/students/new" element={<StudentRegistration />} />
        <Route path="/students" element={<Students />} />
        <Route path="/students/:id" element={<StudentProfile />} />
        <Route path="/face-registration" element={<FaceRegistration />} />
        <Route path="/face-registration/:id" element={<FaceRegistration />} />
        <Route path="/verify" element={<Verify />} />
        <Route path="/attendance" element={<LiveAttendance />} />
        <Route path="/history" element={<AttendanceHistory />} />
        <Route path="/subjects" element={<Subjects />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/camera" element={<CameraSettings />} />
        <Route path="/profile" element={<Profile />} />
        {admin && <>
          <Route path="/organisation" element={<Organisation />} />
          <Route path="/users" element={<UsersPage />} />
          <Route path="/performance" element={<Performance />} />
          <Route path="/settings" element={<SystemSettings />} />
        </>}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <ToastProvider>
          <ConfirmProvider>
            <AuthProvider>
              <Routing />
            </AuthProvider>
          </ConfirmProvider>
        </ToastProvider>
      </ThemeProvider>
    </BrowserRouter>
  )
}
