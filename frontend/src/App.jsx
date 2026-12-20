import { Navigate, Route, Routes } from 'react-router-dom'
import { AppShell, GuestLayout, ProtectedRoute } from './components/Shell.jsx'
import { AuthProvider } from './context/AuthContext.jsx'
import Auth from './pages/Auth.jsx'
import Dashboard from './pages/Dashboard.jsx'
import ExchangeOverview from './pages/ExchangeOverview.jsx'
import { CreateExchange, JoinExchange } from './pages/ExchangeForms.jsx'
import Home from './pages/Home.jsx'
import Notifications from './pages/Notifications.jsx'
import Profile from './pages/Profile.jsx'
import Reminders from './pages/Reminders.jsx'

export default function App() {
  return <AuthProvider><Routes>
    <Route path="/" element={<Home />} />
    <Route element={<GuestLayout />}>
      <Route path="/signup" element={<Auth mode="signup" />} />
      <Route path="/login" element={<Auth />} />
    </Route>
    <Route element={<ProtectedRoute />}><Route element={<AppShell />}>
      <Route path="/dashboard" element={<Dashboard />} />
      <Route path="/notifications" element={<Notifications />} />
      <Route path="/profile" element={<Profile />} />
      <Route path="/reminders" element={<Reminders />} />
      <Route path="/exchange/create" element={<CreateExchange />} />
      <Route path="/exchange/join" element={<JoinExchange />} />
      <Route path="/exchange/:id" element={<ExchangeOverview />} />
    </Route></Route>
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes></AuthProvider>
}
