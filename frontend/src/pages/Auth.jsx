import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button, Field, Notice } from '../components/UI.jsx'
import { useAuth } from '../context/useAuth.js'
import { postLoginPath } from '../utils/authNavigation.js'

export default function Auth({ mode = 'login' }) {
  const isSignup = mode === 'signup'
  const { signup, login, authError, clearAuthError } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const visibleError = error || authError
  async function submit(event) {
    event.preventDefault(); setError(''); clearAuthError()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') || '')
    const email = String(form.get('email') || '')
    const password = String(form.get('password') || '')
    const confirm = String(form.get('confirm') || '')
    if (isSignup && (Array.from(password).length < 12 || Array.from(password).length > 128)) {
      return setError('Choose a password between 12 and 128 characters.')
    }
    if (isSignup && (Array.from(name.trim()).length < 2 || Array.from(name.trim()).length > 80)) {
      return setError('Your name must be between 2 and 80 characters.')
    }
    if (isSignup && password !== confirm) return setError('Those passwords do not match. Give it another try.')
    try {
      await (isSignup ? signup : login)({ name, email, password })
      navigate(postLoginPath(), { replace: true, state: null })
    }
    catch (err) { setError(err.message) }
  }
  return <section className="auth-card"><div className="auth-emblem">✳</div><span className="eyebrow">{isSignup ? 'YOUR SEASON STARTS HERE' : 'WELCOME BACK'}</span><h1>{isSignup ? 'Let’s make it merry.' : 'Lovely to have you back.'}</h1><p className="auth-subtitle">{isSignup ? 'Create your account to start a little giving tradition.' : 'Sign in to pick up where the holiday magic left off.'}</p>
    <form onSubmit={submit} className="form-stack">{isSignup && <Field label="Full name" name="name" autoComplete="name" placeholder="e.g. Riley Morgan" required minLength={2} maxLength={160}/>}<Field label="Email address" type="email" name="email" autoComplete="email" placeholder="you@example.com" required/>
      <label className="field"><span>Password</span><div className="password-wrap"><input name="password" type={showPassword ? 'text' : 'password'} autoComplete={isSignup ? 'new-password' : 'current-password'} placeholder={isSignup ? '12–128 characters' : 'Your password'} minLength={isSignup ? 12 : 1} maxLength={isSignup ? 256 : undefined} required/><button type="button" className="show-password" onClick={() => setShowPassword(!showPassword)}>{showPassword ? 'Hide' : 'Show'}</button></div>{isSignup && <small>Choose 12–128 characters.</small>}</label>
      {isSignup && <label className="field"><span>Confirm password</span><div className="password-wrap"><input name="confirm" type={showConfirm ? 'text' : 'password'} autoComplete="new-password" placeholder="Type it again" required/><button type="button" className="show-password" onClick={() => setShowConfirm(!showConfirm)}>{showConfirm ? 'Hide' : 'Show'}</button></div></label>}
      {visibleError && <Notice>{visibleError}</Notice>}<Button type="submit" className="button-wide">{isSignup ? 'Create my account' : 'Log in'} <span>↗</span></Button></form>
    <p className="auth-switch">{isSignup ? 'Already have an account?' : 'New to Secret Santa, Sorted?'} <Link to={isSignup ? '/login' : '/signup'}>{isSignup ? 'Log in' : 'Create an account'}</Link></p></section>
}
